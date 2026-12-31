#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <random>
#include <vector>

// Auto replay: when a challenge ends it leaves the results on screen for a moment, goes to the REPLAY button and presses it.
// Here is only what to do and when; the mouse and the picture of the screen are Windows' part, in main.cpp.
namespace replay
{
    // Place of the button from the centre of the game window, and its size, for a window 1080 high. The results grow with the height.
    inline constexpr float place_x = 643.f, place_y = 391.f, button_width = 200.f, button_height = 36.f;

    struct options_t
    {
        bool on = false;
        float delay = 4.f; // seconds the results stay on screen
        float runs = 0.f;  // how many runs in a row, 0 is without end
    };

    struct spot_t { bool found = false; float x = 0.f, y = 0.f, width = 0.f, height = 0.f; };

    // It is dark green (59, 93, 68) for about a second and then (78, 169, 94): only then can it be pressed.
    inline bool green( const std::uint8_t* p ) { const int b = p[ 0 ], g = p[ 1 ], r = p[ 2 ]; return g > 125 && g - r > 45 && g - b > 35; }

    // Looks for the button in a picture, 4 bytes per pixel with the blue first. k: height of the window / 1080.
    inline spot_t find( const std::uint8_t* pixels, int width, int height, float k )
    {
        const float w = button_width * k, h = button_height * k;
        spot_t s;
        int from = -1, best_from = -1, best_to = -1;
        for ( int y = 0; y <= height; y++ )
        {
            int n = 0;
            if ( y < height ) for ( int x = 0; x < width; x++ ) n += green( pixels + 4 * ( static_cast< std::size_t >( y ) * width + x ) );
            const bool row = n > 0.3f * w;
            if ( row && from < 0 ) from = y;
            if ( !row && from >= 0 ) { if ( y - from > best_to - best_from ) { best_from = from; best_to = y; } from = -1; }
        }
        const int rows = best_to - best_from;
        if ( rows < 0.55f * h || rows > 1.6f * h ) return s;
        int left = -1, right = -1;
        for ( int x = 0; x < width; x++ )
        {
            int n = 0;
            for ( int y = best_from; y < best_to; y++ ) n += green( pixels + 4 * ( static_cast< std::size_t >( y ) * width + x ) );
            if ( n > 0.5f * rows ) { if ( left < 0 ) left = x; right = x + 1; }
        }
        if ( right - left < 0.6f * w || right - left > 1.5f * w ) return s;
        return { true, 0.5f * ( left + right ), 0.5f * ( best_from + best_to ), static_cast< float >( right - left ), static_cast< float >( rows ) };
    }

    enum class state_t { off, wait, look, move, press, begin };

    // What the program sees now.
    struct seen_t { bool front = false, pointer = false, menu = false; float x = 0.f, y = 0.f; };

    struct order_t
    {
        bool look = false;              // take a picture and call saw( )
        bool move = false; float x = 0.f, y = 0.f; // put the pointer there
        bool down = false, up = false;  // the left button
        bool key = false;               // press the reset key of the game
        bool resume = false;            // the flicking may go on as soon as there are targets
        const char* message = nullptr;  // it ended here, and why
    };

    class loop_t
    {
    public:
        state_t state( ) const { return state_; }
        bool busy( ) const { return state_ != state_t::off; }
        int done( ) const { return done_; }

        // The player takes over: nothing is pressed until he starts it again with the key.
        void cancel( ) { state_ = state_t::off; done_ = stopped_ = 0; }

        // A run the program was playing has ended and its results come now.
        // false: this was the last one.
        bool ended( const options_t& o, double now )
        {
            if ( !o.on ) { cancel( ); return false; }
            done_++; stopped_ = 0;
            if ( o.runs >= 1.f && done_ >= static_cast< int >( o.runs + 0.5f ) ) { cancel( ); return false; }
            state_ = state_t::wait; tries_ = 0; placed_ = false;
            // Never the same time twice.
            until_ = now + std::max( 1.5, static_cast< double >( o.delay ) ) * ( 0.85 + 0.4 * uni_( rng_ ) );
            wait_ = until_ - now;
            return true;
        }
        // A run was stopped by one of the limits: the game starts it again by itself, there is no button to press.
        // false: too many in a row, something is not well set.
        bool stopped( const options_t& o, double now )
        {
            if ( !o.on ) { cancel( ); return false; }
            if ( ++stopped_ > most_stopped ) { cancel( ); return false; }
            state_ = state_t::begin; tries_ = 0; by_key_ = true; until_ = now + 6.0;
            return true;
        }
        // The run has begun.
        void began( ) { if ( state_ == state_t::begin || state_ == state_t::press ) state_ = state_t::off; by_key_ = false; }

        // The picture that was asked for: the button, in pixels of the screen.
        void saw( const spot_t& s, double now )
        {
            if ( state_ != state_t::look ) return;
            if ( !s.found )
            {
                if ( now < give_up_ ) { until_ = now + 0.25; return; }
                missing_ = true;
                return;
            }
            // Not the exact centre, and a different point every time.
            goal_x_ = s.x + ( uni_( rng_ ) - 0.5f ) * 0.5f * s.width;
            goal_y_ = s.y + ( uni_( rng_ ) - 0.5f ) * 0.4f * s.height;
            from_x_ = at_x_; from_y_ = at_y_;
            const float away = std::hypot( goal_x_ - from_x_, goal_y_ - from_y_ );
            began_ = now;
            long_ = 0.28 + 0.09 * std::log2( away / std::max( 10.f, s.height ) + 1.f ) * ( 0.85 + 0.3 * uni_( rng_ ) );
            bend_ = ( uni_( rng_ ) - 0.5f ) * 0.16f * away;
            state_ = state_t::move;
        }

        order_t tick( const seen_t& s, double now )
        {
            order_t o;
            at_x_ = s.x; at_y_ = s.y;
            if ( state_ == state_t::off ) return o;
            // With the menu open, or another window in front, it waits.
            const bool can = s.front && !s.menu;
            switch ( state_ )
            {
            case state_t::wait:
            {
                // He moves the mouse on the results: the time counts again.
                if ( placed_ && std::hypot( s.x - last_x_, s.y - last_y_ ) > 30.f ) until_ = std::max( until_, now + wait_ );
                last_x_ = s.x; last_y_ = s.y; placed_ = true;
                if ( !can || !s.pointer ) { until_ = std::max( until_, now + 1.0 ); break; }
                if ( now >= until_ ) { state_ = state_t::look; until_ = now; give_up_ = now + 6.0; missing_ = false; }
                break;
            }
            case state_t::look:
                if ( !can ) { state_ = state_t::wait; placed_ = false; until_ = now + 1.0; break; }
                if ( missing_ )
                {
                    // No button in sight. The reset key of the game also starts the run again; if that does nothing either, it ends here.
                    missing_ = false;
                    if ( by_key_ ) { o.message = "auto replay: the replay button was not found"; cancel( ); by_key_ = false; break; }
                    by_key_ = true; o.key = o.resume = true; state_ = state_t::begin; until_ = now + 5.0;
                    break;
                }
                if ( now >= until_ ) { o.look = true; until_ = now + 0.25; }
                break;
            case state_t::move:
            {
                if ( !can ) { state_ = state_t::wait; placed_ = false; until_ = now + 1.0; break; }
                const float u = static_cast< float >( std::clamp( ( now - began_ ) / long_, 0.0, 1.0 ) );
                const float e = u * u * u * ( 10.f - 15.f * u + 6.f * u * u ), side = bend_ * std::sin( 3.1415927f * e );
                const float dx = goal_x_ - from_x_, dy = goal_y_ - from_y_, l = std::max( 1.f, std::hypot( dx, dy ) );
                o.move = true; o.x = from_x_ + dx * e - dy / l * side; o.y = from_y_ + dy * e + dx / l * side;
                if ( u >= 1.f ) { state_ = state_t::press; until_ = now + 0.09 + 0.09 * uni_( rng_ ); pressed_ = false; }
                break;
            }
            case state_t::press:
                if ( !pressed_ && !can ) { state_ = state_t::wait; placed_ = false; until_ = now + 1.0; break; }
                if ( now < until_ ) break;
                if ( !pressed_ ) { pressed_ = true; o.down = true; until_ = now + 0.06 + 0.05 * uni_( rng_ ); }
                else { o.up = o.resume = true; state_ = state_t::begin; by_key_ = false; until_ = now + 4.0; }
                break;
            case state_t::begin:
                // The pointer is gone: the game took it.
                if ( !s.pointer && s.front ) { if ( hidden_ < 0.0 ) hidden_ = now; else if ( now - hidden_ > 1.0 && !by_key_ ) state_ = state_t::off; }
                else hidden_ = -1.0;
                if ( state_ == state_t::begin && now >= until_ )
                {
                    if ( !s.pointer ) { state_ = state_t::off; break; }
                    if ( ++tries_ > 2 ) { o.message = "auto replay: the run did not start"; cancel( ); break; }
                    state_ = state_t::look; until_ = now; give_up_ = now + 4.0; missing_ = false;
                }
                break;
            default: break;
            }
            return o;
        }

        static constexpr int most_stopped = 8;

    private:
        std::mt19937 rng_{ std::random_device{ }( ) };
        std::uniform_real_distribution< float > uni_{ 0.f, 1.f };
        state_t state_ = state_t::off;
        double until_ = 0.0, wait_ = 4.0, give_up_ = 0.0, began_ = 0.0, long_ = 0.5, hidden_ = -1.0;
        float at_x_ = 0.f, at_y_ = 0.f, last_x_ = 0.f, last_y_ = 0.f, from_x_ = 0.f, from_y_ = 0.f, goal_x_ = 0.f, goal_y_ = 0.f, bend_ = 0.f;
        int tries_ = 0, done_ = 0, stopped_ = 0;
        bool placed_ = false, missing_ = false, by_key_ = false, pressed_ = false;
    };
}
