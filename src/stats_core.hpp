#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <deque>
#include <string>
#include <vector>
#include "flick_core.hpp"

// The run measured while it is played, from what the game really shows: the camera and the targets of every frame, not what the hand was told to do.
// Everything is looked at 30 times per second and compared with the recorded 1821 run, measured in the same way.
namespace stats
{
    struct limits_t
    {
        bool on = true;
        // 0 is off for each one.
        float rate = 3.9f;      // kills per second, the most in any 5 seconds
        float quickest = 170.f; // ms, the least from one kill to the next
        float speed = 111.f;    // % of the peak speed of the recorded player for the same distances, mean of the run
        float wait = 135.f;     // ms, the least on the target before the kill, mean of the run
        float exact = 52.f;     // %, the most first stops that fall inside the target, from 8 degrees up
        float accuracy = 99.7f; // %, the most, from 50 seconds on
    };

    struct live_t
    {
        int kills = 0, flicks = 0;
        float rate = 0.f, best_rate = 0.f, quickest = 0.f, speed = 0.f, wait = 0.f, exact = 0.f, accuracy = 0.f, seconds = 0.f;
        std::string stopped; // what was over, for the menu. It stays until the next run is stopped or begins to count
    };

    // Peak speed of the recorded player, degrees per second, by the distance of the flick.
    inline float usual_peak( float D ) { return 16.5f * std::pow( std::max( 1.f, D ), 0.81f ); }

    class monitor_t
    {
    public:
        const live_t& live( ) const { return live_; }

        void new_run( ) { const auto keep = live_.stopped; live_ = { }; live_.stopped = keep; track_.clear( ); last_.clear( ); maybe_.clear( ); kills_.clear( ); speed_ = wait_ = 0.f; far_ = inside_ = 0; begun_ = 0.0; }
        // The hand was off for a moment: what was going on is not a flick.
        void pause( ) { track_.clear( ); last_.clear( ); maybe_.clear( ); whole_ = false; }

        // A frame of the game. camera: yaw to the right and pitch up, going on past 180.
        void see( flick::v2 camera, const std::vector< flick::target_t >& targets, double now )
        {
            if ( !last_.empty( ) )
            {
                int gone = 0;
                const flick::target_t* dead = nullptr;
                float best = 1.5f;
                for ( const auto& t : last_ )
                {
                    if ( std::any_of( targets.begin( ), targets.end( ), [ & ]( const flick::target_t& a ) { return a.id == t.id; } ) ) continue;
                    gone++;
                    const float d = std::min( flick::len( off( t.at, camera ) ), track_.empty( ) ? 99.f : flick::len( off( t.at, track_.back( ).at ) ) );
                    if ( d < best ) { best = d; dead = &t; }
                }
                if ( gone >= 3 && gone == static_cast< int >( last_.size( ) ) ) pause( );
                else if ( dead ) maybe_.push_back( { dead->id, dead->at, now } );
            }
            // Reading the game can lose a target for a frame or two: it died only if it does not come back.
            while ( !maybe_.empty( ) )
            {
                const auto m = maybe_.front( );
                if ( std::any_of( targets.begin( ), targets.end( ), [ & ]( const flick::target_t& a ) { return a.id == m.id; } ) ) { maybe_.pop_front( ); continue; }
                if ( now - m.t < 0.03 ) break;
                maybe_.pop_front( );
                kill( m.at, m.t );
            }
            track_.push_back( { now, camera } );
            while ( track_.size( ) > 2 && now - track_.front( ).t > 1.6 ) track_.pop_front( );
            last_ = targets;
        }

        // Kills and shots as the game counts them. Gives the reason when something is over its limit.
        const char* check( const limits_t& m, int kills, int shots, double now )
        {
            live_.kills = kills;
            live_.accuracy = shots ? 100.f * kills / shots : 0.f;
            live_.seconds = begun_ > 0.0 ? static_cast< float >( now - begun_ ) : 0.f;
            if ( !m.on || kills_.empty( ) ) return nullptr;
            char text[ 96 ];
            const auto over = [ & ]( const char* what, float value, float limit, const char* unit ) { std::snprintf( text, sizeof text, "%s %.4g%s, limit %.4g%s", what, value, unit, limit, unit ); live_.stopped = text; return live_.stopped.c_str( ); };
            if ( m.rate > 0.f && live_.best_rate > m.rate + 0.01f ) return over( "kills per second", live_.best_rate, m.rate, "" );
            if ( m.quickest > 0.f && live_.quickest > 0.f && live_.quickest < m.quickest ) return over( "quickest kill", live_.quickest, m.quickest, " ms" );
            if ( live_.flicks >= enough )
            {
                if ( m.speed > 0.f && live_.speed > m.speed ) return over( "flick speed", live_.speed, m.speed, "%" );
                if ( m.wait > 0.f && live_.wait < m.wait ) return over( "click wait", live_.wait, m.wait, " ms" );
                if ( m.exact > 0.f && far_ >= enough / 2 && live_.exact > m.exact ) return over( "exact stops", live_.exact, m.exact, "%" );
            }
            if ( m.accuracy > 0.f && live_.seconds > 50.f && live_.accuracy > m.accuracy ) return over( "accuracy", live_.accuracy, m.accuracy, "%" );
            return nullptr;
        }

        static constexpr int enough = 50; // flicks before a mean says something

    private:
        struct point_t { double t; flick::v2 at; };
        struct gone_t { std::uint64_t id; flick::v2 at; double t; };

        static flick::v2 off( flick::v2 target, flick::v2 camera )
        {
            return { std::remainder( camera.x - target.x, 360.f ) * std::max( 0.2f, std::cos( camera.y * 0.01745329252f ) ), camera.y - target.y };
        }

        flick::v2 at( double t ) const
        {
            std::size_t i = track_.size( ) - 1;
            while ( i > 0 && track_[ i - 1 ].t >= t ) i--;
            if ( !i ) return track_.front( ).at;
            const auto& a = track_[ i - 1 ]; const auto& b = track_[ i ];
            const float k = static_cast< float >( std::clamp( ( t - a.t ) / std::max( 1e-6, b.t - a.t ), 0.0, 1.0 ) );
            return a.at + ( b.at - a.at ) * k;
        }

        void kill( flick::v2 target, double now )
        {
            const double before = kills_.empty( ) ? 0.0 : kills_.back( );
            const bool whole = whole_;
            whole_ = true;
            if ( begun_ <= 0.0 ) begun_ = now;
            kills_.push_back( now );
            if ( whole && before > 0.0 )
            {
                const float gap = static_cast< float >( now - before ) * 1000.f;
                if ( live_.quickest <= 0.f || gap < live_.quickest ) live_.quickest = gap;
            }
            int n = 0;
            for ( auto it = kills_.rbegin( ); it != kills_.rend( ) && now - *it < 5.0; ++it ) n++;
            while ( kills_.size( ) > 64 ) kills_.pop_front( );
            live_.rate = now - begun_ >= 5.0 ? n / 5.f : 0.f;
            live_.best_rate = std::max( live_.best_rate, live_.rate );
            if ( whole && before > 0.0 && now - before < 1.0 && track_.size( ) > 4 ) measure( target, before, now );
        }

        // One flick, from a kill to the next, seen 30 times per second.
        void measure( flick::v2 target, double from, double to )
        {
            constexpr double step = 1.0 / 30.0;
            std::vector< flick::v2 > o;
            for ( double t = to - 0.25 * step; t > from - step; t -= step ) o.push_back( off( target, at( t ) ) );
            std::reverse( o.begin( ), o.end( ) );
            const int n = static_cast< int >( o.size( ) );
            if ( n < 4 ) return;
            const float D = flick::len( o.front( ) );
            if ( D < 1.2f ) return;
            std::vector< float > v( n, 0.f );
            for ( int i = 1; i < n; i++ ) v[ i ] = flick::len( o[ i ] - o[ i - 1 ] ) * 30.f;
            const int top = static_cast< int >( std::max_element( v.begin( ), v.end( ) ) - v.begin( ) );
            int stop = top;
            while ( stop + 1 < n && ( v[ stop + 1 ] < v[ stop ] || v[ stop ] > 0.35f * v[ top ] ) ) stop++;
            int still = 0;
            for ( int i = n - 1; i > 0 && v[ i ] < 40.f && flick::len( o[ i ] ) < 1.5f; i-- ) still++;
            live_.flicks++;
            speed_ += 100.f * v[ top ] / usual_peak( D );
            wait_ += still * 1000.f / 30.f;
            if ( D > 8.f ) { far_++; inside_ += flick::len( o[ stop ] ) < flick::recorded_radius; }
            live_.speed = speed_ / live_.flicks;
            live_.wait = wait_ / live_.flicks;
            live_.exact = far_ ? 100.f * inside_ / far_ : 0.f;
        }

        live_t live_;
        std::deque< point_t > track_;
        std::vector< flick::target_t > last_;
        std::deque< double > kills_;
        std::deque< gone_t > maybe_;
        float speed_ = 0.f, wait_ = 0.f;
        int far_ = 0, inside_ = 0;
        double begun_ = 0.0;
        bool whole_ = false;
    };
}
