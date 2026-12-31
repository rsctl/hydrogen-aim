#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <deque>
#include <random>
#include <vector>
#include "flick_library.hpp"

// Trained AI Flicking: replays the flicks of a recorded human run, fitted to the target in front of you.
// Angles in degrees: x to the right, y up. It is ticked every millisecond, apart from the frames of the game.
namespace flick
{
    struct v2 { float x = 0.f, y = 0.f; };
    inline v2 operator+( v2 a, v2 b ) { return { a.x + b.x, a.y + b.y }; }
    inline v2 operator-( v2 a, v2 b ) { return { a.x - b.x, a.y - b.y }; }
    inline v2 operator*( v2 a, float k ) { return { a.x * k, a.y * k }; }
    inline float len( v2 a ) { return std::hypot( a.x, a.y ); }
    inline v2 turn( v2 a, float c, float s ) { return { a.x * c - a.y * s, a.x * s + a.y * c }; }

    inline constexpr float recorded_radius = 0.43f;

    // Four ways of playing the same scenario, each measured in its own recordings.
    // classic, 1800 points: the first stroke reaches the target or passes it, the hand comes back and stops before the shot.
    // glide, 1900 points: the first stroke stops 0.6 to 1 degrees short, waits a moment, slides in the same way and shoots while still moving. No way back, so the same speed gives more.
    // careful, 1880 points: a faster first stroke than both, that ends on the target; the hand stops on it before the shot. Only 3 misses in 194 shots.
    // steady, 1821 points and as many shots as a run of 1880 with two misses less: the slowest hand of all. It leaves with the click, in a straight line, stops short,
    // puts it right and then shoots. The time it does not lose anywhere else is what pays for it.
    struct style_t
    {
        float goal, misses;                                             // score of the recordings, % of shots missed
        float base, slope, far_away, upright;                           // time law, in seconds. upright: what a flick straight up or down takes more
        float shot;                                                     // seconds per shot of a run
        float near_turn, far_turn, vertical, side, two, fresh, touch;   // what he looks at to choose the next target, in degrees of distance
        float doubt;
        float slant_mid, slant_early, arc_in, arc_out;                  // shape of the way
        float arm;                                                      // up and down the arm moves, not the wrist: how much slower the first stroke is there
        float early;                                                    // the first stroke ends a little sooner than the smoothed recording says
        float retry;                                                    // share of the misses he goes back to at once
        int first, last;                                                // his part of the library
        float pause;                                                    // share of the flicks where a pause is added after the kill
        float uneven;                                                   // time noise added to every flick: most of his own unevenness is already in his recordings
        float miss_near, miss_far;                                      // where a miss lands, in radius of the target
        float quickest;                                                 // seconds: no flick is shorter
    };
    inline constexpr style_t styles[] = {
        { 1800.85f, 2.2f, 0.1053f, 0.0762f, 0.0017f, 0.0032f, 0.3191f, 3.0f, 0.11f, 2.7f, 0.06f, 0.14f, 4.4f, 8.0f, 2.5f, 0.0127f, 0.0468f, 0.023f, 0.021f, 0.12f, 0.006f, 0.25f, 0, library_1900, 0.01f, 0.07f, 1.2f, 2.3f, 0.17f },
        { 1901.6f, 2.0f, 0.1192f, 0.0630f, 0.0052f, 0.0104f, 0.2985f, 1.5f, 0.17f, 1.9f, 0.05f, 0.06f, 4.5f, 7.5f, 2.0f, 0.0230f, 0.0095f, 0.f, 0.007f, 0.08f, 0.004f, 0.55f, library_1900, library_1880, 0.01f, 0.07f, 1.2f, 2.3f, 0.19f },
        { 1880.46f, 1.7f, 0.0984f, 0.0739f, 0.0060f, 0.0116f, 0.3093f, 2.3f, 0.09f, 2.5f, 0.03f, 0.08f, 3.6f, 8.9f, 1.7f, 0.018f, 0.028f, 0.012f, 0.014f, 0.13f, 0.012f, 0.4f, library_1880, library_1821, 0.01f, 0.07f, 1.2f, 2.3f, 0.18f },
        { 1821.3f, 2.0f, 0.1301f, 0.0630f, 0.0015f, 0.0125f, 0.3125f, 0.64f, 0.18f, 3.3f, 0.06f, 0.08f, 3.9f, 6.5f, 2.0f, 0.009f, 0.014f, 0.006f, 0.007f, 0.09f, 0.018f, 0.8f, library_1821, library_size, 0.01f, 0.07f, 1.12f, 1.8f, 0.2f },
    };

    struct params_t
    {
        bool auto_click = true;
        float goal = 1878.f;        // score of a 60 second run
        float spread = 7.f;         // points: how much the goal changes from one run to the next
        int style = 0;              // 0: the one that goes with the goal, 1: classic, 2: glide, 3: careful, 4: steady
        float variety = 30.f;       // % : how many recorded flicks may be chosen for one target
        float shape = 100.f;        // % of variation added to every replayed flick
        float choice_noise = 100.f; // % of the doubt of the recorded player when he chooses the next target
        float flow = 100.f;         // % of what he does inside a group of targets: arcs from one to the next, leaving at once after the click
        float first_delay = 120.f;  // ms from the targets showing to the first move of the run
        float first_speed = 100.f;  // % of the speed of his first flick
        float pauses = 100.f;       // % of the moments the recorded players stay on the dead target before going on
        float click_area = 100.f;   // % of the radius where the click is allowed
        float misses = 100.f;       // % of the misses that go with the goal
        float press = 70.f;         // ms, median time the button is held
        float micro = 100.f;        // % of the error of the first stop and of the small move that puts it right
        float wait = 0.f;           // ms more on the target before the button than the recorded player
        float correction = 28.f;    // per second, how fast the crosshair is brought back in when it landed outside
        bool closing = false;       // the run is over: end this move and nothing else
        float cap = 0.f;            // score limit of the menu: the run is kept under it. 0 is none
        float size = recorded_radius; // degrees: radius of the target as seen in the recording. 0 uses the one read from the game
    };

    // By score: classic under 1810, steady up to 1894 and glide from 1895 up.
    inline const style_t& style_of( const params_t& p ) { return styles[ p.style == 1 ? 0 : p.style == 2 ? 1 : p.style == 3 ? 2 : p.style == 4 ? 3 : p.goal >= 1895.f ? 1 : p.goal >= 1810.f ? 3 : 0 ]; }
    // Time law of the recorded player (Fitts): seconds from the last kill to this one. The far ones, and those straight up or down, take him longer.
    inline float upright( float dir ) { const float y = std::sin( dir ); return y * y; }
    inline float law( const style_t& s, float D, float r, float dir ) { return s.base + s.slope * std::log( std::max( 0.f, D ) / ( 2.f * std::max( 0.05f, r ) ) + 1.f ) + s.far_away * std::max( 0.f, D - 28.f ) + s.upright * upright( dir ); }
    // How much a target counts as part of the group he is in, by the distance of the flick.
    inline float group( float D ) { return std::clamp( ( 14.f - D ) / 4.f, 0.f, 1.f ); }
    inline float smooth01( float u ) { u = std::clamp( u, 0.f, 1.f ); return u * u * ( 3.f - 2.f * u ); }

    struct target_t { std::uint64_t id = 0; v2 at; float radius = recorded_radius; double born = 0.0; bool pick = true; };

    enum class state_t { idle, replay, correct };

    // What this computer adds, measured in the runs before: how long a recorded flick takes here (1 as recorded) and the misses per run that nobody planned.
    struct memory_t { float pace = 1.f, misses = 0.f; int runs = 0; };

    // The run as it really goes, for the menu.
    struct report_t { int shots = 0, kills = 0; float seconds = 0.f, score = 0.f, tempo = 1.f, real = 0.f, video = 0.f; int flicks = 0, outside = 0, lost = 0, pauses = 0; };

    struct order_t { v2 move; bool click = false; float hold = 0.f; };

    class flicker_t
    {
    public:
        flicker_t( ) : rng_( std::random_device{ }( ) ) { }
        explicit flicker_t( unsigned seed ) : rng_( seed ) { }

        state_t state( ) const { return state_; }
        std::uint64_t locked( ) const { return state_ == state_t::idle ? 0 : id_; }
        const report_t& report( ) const { return report_; }
        const memory_t& memory( ) const { return memory_; }
        void remember( const memory_t& m ) { memory_ = m; }
        // The run has ended: what it showed of this computer is kept for the next ones.
        void end_run( ) { learn( ); unplanned_ = spent_ = asked_ = 0.f; learned_ = true; }
        v2 planned( ) const { return plan_; }
        v2 expected( ) const { return camera_; }

        // Stops, keeping the run going: the key was released for a moment.
        void reset( ) { after_ = 0.0; state_ = state_t::idle; id_ = 0; velocity_ = { }; hand_ = { }; error_ = { }; flying_.clear( ); known_ = false; came_ = { }; doubt_.clear( ); }
        void new_run( ) { if ( !learned_ ) learn( ); learned_ = false; unplanned_ = 0.f; reset( ); shots_.clear( ); report_ = { }; run_ = -1.0; for ( auto& w : worn_ ) w *= 0.4f; missed_at_ = -10.0; misses_.clear( ); added_ = 0; steered_ = -10.0; planned_until_ = 0.0; spent_ = 0.f; asked_ = 0.f; late_ = 0.f; ceiling_ = std::min( 0.94f, ceiling_ + 0.03f ); luck_ = std::clamp( gauss_( rng_ ), -1.8f, 1.8f ); wave_ = 6.2831853f * uni_( rng_ ); swing_ = 0.02f + 0.02f * uni_( rng_ ); }

        // A new frame of the game: where the camera is (yaw to the right, pitch up) and the targets alive in it.
        // late: seconds from sending a move to seeing it.
        void see( v2 camera, const std::vector< target_t >& targets, double now, double late )
        {
            while ( !flying_.empty( ) && flying_.front( ).at <= now - late ) flying_.pop_front( );
            v2 c = camera;
            for ( const auto& m : flying_ ) c = c + m.move;
            camera_ = c;
            targets_ = targets;
            if ( !known_ ) { known_ = true; plan_ = c; velocity_ = { }; }
            // A wrong sensitivity or a lost move is put right little by little, never in one step.
            // Frames of the game, for the half frame that a video of it always goes behind.
            if ( const double since = now - looked_; since > 0.001 && since < 0.05 ) frame_ += 0.02f * ( static_cast< float >( since ) - frame_ );
            looked_ = now;
            // What a move still on its way explains, a few milliseconds of the speed it has, is not an error: putting that right shakes the hand.
            error_ = plan_ - c;
            const v2 way{ hand_.x * squash( plan_.y ), hand_.y };
            if ( const float fast = len( way ); fast > 1.f )
            {
                const v2 u = way * ( 1.f / fast );
                const float along = error_.x * u.x + error_.y * u.y, slack = 0.003f * fast;
                // At full speed the distance behind the plan is the time a move takes to show.
                if ( fast > 60.f ) lag_ += 0.02f * ( std::clamp( static_cast< float >( late ) + along / fast, 0.f, 0.04f ) - lag_ );
                error_ = error_ - u * std::clamp( along, -slack, slack );
            }
            for ( auto& s : shots_ )
            {
                if ( s.judged ) continue;
                const auto* const it = find( s.id );
                const bool alive = it != nullptr;
                // Where the crosshair really was when the shot went off, as the game shows it a moment later.
                if ( it && now - late <= s.at + 0.004 ) s.off = len( offset( it->at, camera ) );
                if ( !alive )
                {
                    s.judged = true; report_.kills++; edge_ = std::min( ceiling_, edge_ + 0.002f );
                    // How long the game takes from the button to the kill, measured kill by kill.
                    const float took = std::clamp( static_cast< float >( now - s.at ), 0.002f, 0.06f );
                    kill_delay_ = kill_delay_ > 0.f ? kill_delay_ + 0.12f * ( took - kill_delay_ ) : took;
                    stay_on_ = std::max( 0.f, stay_on_ - 0.00002f );
                }
                else if ( now - s.at > late + 0.15 ) {
                    s.judged = true; s.missed = true; missed_at_ = s.at;
                    // A shot that should have hit: this game or this computer is less exact than thought, so from now on they go further in.
                    // It counts as one of the misses the run was going to have.
                    // A click on the target that the game never took is not one of them: nothing is learned from it, but the game counted the shot.
                    if ( !s.planned && s.off < 0.8f * recorded_radius ) { report_.lost++; unplanned_ += 1.f; stay_on_ = std::min( 0.015f, stay_on_ + 0.003f ); }
                    else if ( !s.planned )
                    {
                        ceiling_ = std::max( 0.5f, edge_ - 0.07f );
                        edge_ = std::max( 0.5f, edge_ - 0.1f );
                        unplanned_ += 1.f;
                        // The nearest planned one goes, so they do not pile up: only for those beyond what this computer usually adds.
                        const float by_now = memory_.misses * std::clamp( static_cast< float >( now - run_ ) / 58.f, 0.f, 1.f );
                        if ( !misses_.empty( ) && unplanned_ > by_now + 0.5f ) misses_.pop_front( );
                    }
                }
            }
        }

        order_t tick( const params_t& p, double now )
        {
            order_t o;
            const float dt = static_cast< float >( std::clamp( now - last_, 0.0, 0.03 ) );
            last_ = now;
            if ( !known_ || dt <= 0.f ) return o;
            v2 next = plan_;

            if ( state_ == state_t::idle && ( p.closing || !start( p, now, true ) ) ) { velocity_ = velocity_ * std::exp( -dt / 0.04f ); next = plan_ + velocity_ * dt; }

            if ( state_ != state_t::idle )
            {
                busy_ = now;
                const target_t* t = find( id_ );
                if ( t ) { held_ = *t; held_at_ = now; }
                // Reading the game can lose sight of a target for a frame or two: the hand goes on to where it was.
                else if ( held_.id == id_ && now - held_at_ < 0.06 ) t = &held_;
                // Gone without a shot of ours, or shot and gone while the way back was going on.
                else { state_ = state_t::idle; return o; }
                const float r = p.size > 0.f ? p.size : t->radius;
                const float area = r * std::min( std::clamp( p.click_area, 5.f, 100.f ) / 100.f, edge_ + 0.06f );

                if ( state_ == state_t::replay && after_ > 0.0 )
                {
                    // Shot a little early: the hand ends the recorded way, and the next one starts where that one ended.
                    next = place( t->at, path( std::min( now - t0_, end_ + step_ ) ) );
                    if ( now >= after_ ) { after_ = 0.0; const v2 keep = plan_; plan_ = next; start( p, now, false ); plan_ = keep; }
                }
                else if ( state_ == state_t::replay )
                {
                    const double tau = now - t0_;
                    // Before the first move of a run, or after the key is pressed, the hand is still.
                    if ( tau < -1e-6 ) { velocity_ = velocity_ * std::exp( -dt / 0.04f ); next = plan_ + velocity_ * dt; }
                    else
                    {
                        // While he makes sure, the hand goes on slower to the end of its way.
                        const double slow = hold_ > 0.0 && tau > click_ - lead_ ? click_ - lead_ + 0.6 * ( tau - click_ + lead_ ) : tau;
                        next = place( t->at, path( std::min( slow, end_ + step_ ) ) );
                    }
                    // The game shows the kill a little after the button: the click goes that much before the end of the recorded way,
                    // so the hand around the kill looks as in the recording. If it is not inside yet, it waits for it.
                    if ( tau >= click_ - lead_ + hold_ )
                    {
                        const float off = len( offset( t->at, camera_ + ( next - plan_ ) ) );
                        const bool good = planned_miss_ ? off > r * 1.08f : off <= area;
                        if ( !p.auto_click || p.closing ) { state_ = state_t::correct; if ( planned_miss_ ) { planned_miss_ = false; aim_ = { }; } }
                        else if ( good ) shoot( p, o, now );
                        else if ( tau < click_ + step_ + hold_ ) { }
                        else { state_ = state_t::correct; planned_miss_ = false; report_.outside++; }
                    }
                }
                else
                {
                    // Never waits at a point where the click is not allowed.
                    if ( len( aim_ ) > 0.8f * area ) aim_ = aim_ * ( 0.8f * area / len( aim_ ) );
                    const v2 goal = place( t->at, aim_ );
                    // It keeps the speed it had and bends towards the target, without stopping first.
                    const float w = 1.7f * p.correction;
                    next = plan_ + ( hand_ + ( ( goal - plan_ ) * ( w * w ) - hand_ * ( 2.f * w ) ) * dt ) * dt;
                    if ( p.auto_click && !p.closing && len( offset( t->at, camera_ + ( next - plan_ ) ) ) <= area && now - shot_ > 0.12 ) shoot( p, o, now );
                }
            }

            const v2 step = next - plan_;
            hand_ = step * ( 1.f / dt );
            velocity_ = velocity_ + ( hand_ - velocity_ ) * std::min( 1.f, dt / 0.008f );
            const v2 fix = error_ * ( 1.f - std::exp( -follow * dt ) );
            error_ = error_ - fix;
            plan_ = next;
            o.move = step + fix;
            camera_ = camera_ + o.move;
            flying_.push_back( { now, o.move } );
            if ( flying_.size( ) > 400 ) flying_.pop_front( );
            // The next flick starts with the click, as a hand that already knows where it is going.
            if ( o.click ) { if ( const float on = lead_ + stay_on_; on > 0.f && !p.closing && state_ == state_t::replay ) after_ = now + on; else start( p, now, false ); }
            return o;
        }

    private:
        struct sent_t { double at; v2 move; };
        struct shot_t { std::uint64_t id; double at; double back; bool planned = false, judged = false, missed = false, retry = false; float off = 9.f; };

        float g( ) { return std::clamp( gauss_( rng_ ), -2.4f, 2.4f ); }

        const target_t* find( std::uint64_t id ) const { for ( const auto& t : targets_ ) if ( t.id == id ) return &t; return nullptr; }

        // Crosshair minus target, seen from the camera.
        static float squash( float pitch ) { return std::max( 0.2f, std::cos( pitch * 0.01745329252f ) ); }
        static v2 offset( v2 target, v2 camera ) { return { std::remainder( camera.x - target.x, 360.f ) * squash( camera.y ), camera.y - target.y }; }
        v2 place( v2 target, v2 off ) const
        {
            const float pitch = target.y + off.y, yaw = target.x + off.x / squash( pitch );
            return { plan_.x + std::remainder( yaw - plan_.x, 360.f ), pitch };
        }

        void shoot( const params_t& p, order_t& o, double now )
        {
            o.click = true;
            o.hold = p.press / 1000.f * std::exp( 0.17f * g( ) );
            shot_ = now;
            report_.shots++;
            // After a miss he leaves with the flick that was already decided. Then he comes back at once (0.5 to 1.1 s) or when it is on his way (2.6 to 8 s).
            const bool retry = uni_( rng_ ) < style_of( p ).retry;
            shots_.push_back( { id_, now, now + ( retry ? 0.3 + 0.15 * uni_( rng_ ) : 1.8 + 1.4 * uni_( rng_ ) ), planned_miss_ } );
            shots_.back( ).retry = retry;
            if ( shots_.size( ) > 24 ) shots_.pop_front( );
            const float w = report_.flicks++ ? 0.06f : 1.f;
            report_.real += ( static_cast< float >( now - began_ ) - report_.real ) * w;
            report_.video += ( video_ - report_.video ) * w;
        }

        // The target the recorded player takes next, fitted to the choices of the recordings (it guesses 80 of every 100).
        // from: where the crosshair is or will be; came: the way it went to get there; when: the moment of leaving.
        // Close to him the direction counts a lot, he goes on with the way of his hand; far away it does not matter.
        // Every target keeps its doubt until the decision is made, so what he plans during a flick is what he does after it.
        const target_t* choose( const params_t& p, v2 from, v2 came, std::uint64_t skip, double when, bool first = false )
        {
            const target_t* best = nullptr;
            float cost = 1e30f;
            const float w = len( came );
            const style_t& S = style_of( p );
            for ( int pass = 0; pass < 2 && !best; pass++ )
                for ( const auto& t : targets_ )
                {
                    bool out = !t.pick || t.id == skip;
                    float back = 0.f;
                    for ( const auto& s : shots_ )
                        if ( s.id == t.id && ( s.missed || !s.judged ) )
                        {
                            if ( when < ( pass ? s.at + 0.25 : s.back ) ) out = true;
                            else if ( s.missed ) back = s.retry ? 12.f : when > s.at + 4.5 ? 6.f : 0.f; // one he left behind and now comes back for
                        }
                    if ( out ) continue;
                    const v2 d = offset( t.at, from ) * -1.f;
                    const float away = std::max( 0.1f, len( d ) );
                    float k = away + S.vertical * std::fabs( d.y ) / away + S.side * d.x - back;
                    if ( w > 0.1f ) k -= std::max( -2.f, S.near_turn - S.far_turn * away ) * ( d.x * came.x + d.y * came.y ) / ( w * away );
                    // What comes after it counts a little: the shortest way through two more.
                    float two = 60.f;
                    for ( const auto& a : targets_ )
                    {
                        if ( a.id == t.id || a.id == skip || !a.pick ) continue;
                        const float first = len( offset( a.at, t.at ) );
                        if ( first >= two ) continue;
                        for ( const auto& b : targets_ ) if ( b.id != a.id && b.id != t.id && b.id != skip && b.pick ) two = std::min( two, first + len( offset( b.at, a.at ) ) );
                    }
                    k += S.two * two;
                    // The next one is decided during the flick before, so one that has just appeared is hardly ever taken.
                    const double age = when - t.born;
                    if ( age < 0.2 ) k += 19.f;
                    else
                    {
                        if ( age < 0.35 ) k += S.fresh;
                        // One already there and almost touching is hardly ever left behind.
                        k -= S.touch * std::clamp( ( 7.f - away ) / 3.f, 0.f, 1.f );
                    }

                    const float unsure = S.doubt * p.choice_noise / 100.f;
                    k += unsure * doubt( t.id );
                    // The first of a run is not the nearest: the three players left upwards all four times, 17 to 25 degrees, with nearer ones around.
                    if ( first ) k = 0.35f * away - 9.f * ( 0.906f * d.y - 0.423f * d.x ) / away + 1.2f * unsure * doubt( t.id );
                    if ( k < cost ) { cost = k; best = &t; }
                }
            return best;
        }

        float doubt( std::uint64_t id )
        {
            for ( const auto& d : doubt_ ) if ( d.first == id ) return d.second;
            const float u = std::clamp( uni_( rng_ ), 1e-6f, 1.f - 1e-6f );
            doubt_.push_back( { id, std::log( -std::log( u ) ) } );
            return doubt_.back( ).second;
        }

        // How long a flick takes here and the misses this computer adds are remembered for the next runs.
        void learn( )
        {
            if ( report_.shots > 60 ) memory_.misses += 0.4f * ( std::min( 4.f, unplanned_ ) - memory_.misses );
            if ( asked_ > 18.f ) { memory_.pace += ( memory_.runs ? 0.5f : 0.8f ) * ( std::clamp( spent_ / asked_, 0.85f, 1.2f ) - memory_.pace ); memory_.runs++; }
        }

        // Points of a run are 10 kills^2 / shots, so nearly 10 for every shot and 20 less for every miss: a run lands on its score when it has made
        // goal / 10 + 2 misses shots at the end. The misses are few and decided before, and the pace does the rest, slowly and all the time.
        float tempo( const params_t& p, double now )
        {
            const style_t& S = style_of( p );
            const float goal = aim_for( p ) * ( 1.f - std::max( 0.f, late_ - late_made_up ) / 60.f );
            int judged = 0;
            for ( const auto& s : shots_ ) judged += s.judged;
            const int open = static_cast< int >( shots_.size( ) ) - judged;
            const float kills = static_cast< float >( report_.kills + open ), shots = std::max( kills, static_cast< float >( report_.shots ) );
            const float made = shots - kills;
            const double t = run_ >= 0.0 ? now - run_ : 0.0;
            // Shots of the whole run for this score with those misses, and the pace that is.
            const auto whole = [ & ]( float misses ) { const float ten = goal / 10.f + 2.f * misses; return 0.5f * ( ten + std::sqrt( std::max( 1.f, ten * ten - 4.f * misses * misses ) ) ); };
            // The ones this computer adds by itself, as in the last runs, are counted in before they come.
            const float coming = memory_.misses * std::clamp( static_cast< float >( 58.0 - t ) / 58.f, 0.f, 1.f );
            const auto left = [ & ] { return static_cast< float >( misses_.size( ) ) + coming; };
            // A run that began late has less time. A second is made up for with a slightly quicker hand; from there on the score is what gives way.
            const float whole_run = 60.f - late_;
            const float usual = whole_run / ( whole( std::max( 1.f, made + left( ) ) ) * S.shot );
            // What a recorded flick takes in this game and this computer, 1 as recorded: it starts from the last runs and is measured all the time.
            const float natural = ( 14.f * memory_.pace * S.shot + spent_ ) / ( 14.f * S.shot + asked_ );
            // Nobody shoots faster than the player of the recording did, nor falls asleep: his hand is hurried by 4.5 % at most. Where that is not enough the score is what gives way.
            const float same = 1.f / natural;
            const float fast = std::clamp( usual * same, 0.955f, 1.f ), slow = usual * same * 1.1f;
            float k = std::clamp( usual * same, 0.955f, 1.3f );
            report_.seconds = static_cast< float >( t );
            report_.score = shots > 0.f ? kills * 10.f * kills / shots : 0.f;
            if ( run_ >= 0.0 && t < 59.9 )
            {
                // The last shot falls half a flick before the end, so it is neither cut nor followed by one more.
                const auto wanted = [ & ]( float misses ) { return static_cast< float >( 60.0 - t ) / ( std::max( 0.5f, whole( misses ) - shots ) + 0.5f ) / ( S.shot * natural ); };
                float want = wanted( made + left( ) );
                if ( t > 5.0 && t < 56.0 && now - steered_ > 2.5 )
                {
                    // Too far behind for the pace alone: one planned miss less. Too far ahead: one more, as a run that goes too well has.
                    const float room = t > 40.0 ? 0.f : static_cast< float >( 40.0 - t ) / 40.f * 0.02f;
                    if ( want < fast * ( 0.985f - room ) && !misses_.empty( ) ) { misses_.pop_back( ); steered_ = now; }
                    else if ( want > slow * ( 0.985f + room ) && added_ < 2 && now - missed_at_ > 3.0 )
                    {
                        for ( int again = 0; again < 12; again++ )
                        {
                            const double at = t + 1.0 + std::max( 1.0, 0.6 * ( 58.0 - t ) ) * uni_( rng_ );
                            if ( at > 58.5 || std::any_of( misses_.begin( ), misses_.end( ), [ & ]( double m ) { return std::fabs( m - at ) < 4.0; } ) ) continue;
                            misses_.push_back( at ); std::sort( misses_.begin( ), misses_.end( ) ); added_++; steered_ = now;
                            break;
                        }
                    }
                    want = wanted( made + left( ) );
                }
                const float trust = std::clamp( static_cast< float >( t ) / 20.f, 0.15f, 1.f );
                k += trust * 1.3f * ( want - k );
                k = std::clamp( k, fast, slow );
                // Nobody keeps one pace for a minute: it comes and goes a few percent, and the run still ends where it should.
                k *= 1.f + swing_ * static_cast< float >( std::sin( wave_ + t * 0.21 ) ) * std::clamp( static_cast< float >( 50.0 - t ) / 15.f, 0.f, 1.f );
            }
            report_.tempo = k;
            return k;
        }

        // The score this run goes for: the goal, moved a little from run to run, and always some points under the limit.
        float aim_for( const params_t& p ) const
        {
            float goal = std::clamp( p.goal + p.spread * luck_, 600.f, 2100.f );
            if ( p.cap >= 1.f ) goal = std::min( goal, p.cap - 6.f );
            // The scores there are go about ten by ten: the nearest one.
            return 10.f * std::round( ( goal - 0.6f ) / 10.f ) + 0.6f;
        }

        // When the misses of the next minute happen: as many as go with the goal, at any moment, as in the recordings (4, 4 and 7 of them).
        void plan_misses( const params_t& p, double t )
        {
            planned_until_ = t + 60.0;
            misses_.clear( );
            // Slower goals miss a little more, as every player does on a worse run.
            const style_t& S = style_of( p );
            const float goal = std::clamp( p.cap >= 1.f ? std::min( p.goal, p.cap - 6.f ) : p.goal, 600.f, 2100.f );
            const float chance = std::clamp( ( S.misses + ( S.goal - goal ) * 0.002f ) * p.misses / 100.f, 0.f, 20.f );
            // Those that this computer adds without being asked, measured in the last runs, are planned less.
            const float mean = std::max( 0.f, chance / 100.f * goal / 9.6f - 0.8f * memory_.misses );
            // Nobody ends a run of this length without one.
            const int n = mean < 0.05f ? 0 : std::max( p.misses >= 50.f && memory_.misses < 0.7f ? 1 : 0, static_cast< int >( std::lround( mean + 0.7f * std::sqrt( mean ) * g( ) ) ) );
            // Spread over the run, a little more often towards the end, when the hand is tired. Never two in a row.
            for ( int i = 0; i < n; i++ )
                for ( int again = 0; again < 40; again++ )
                {
                    const double at = t + 3.0 + 55.0 * std::pow( static_cast< double >( uni_( rng_ ) ), 0.8 );
                    if ( again < 39 && std::any_of( misses_.begin( ), misses_.end( ), [ & ]( double m ) { return std::fabs( m - at ) < 4.0; } ) ) continue;
                    misses_.push_back( at );
                    break;
                }
            std::sort( misses_.begin( ), misses_.end( ) );
        }

        bool start( const params_t& p, double now, bool fresh )
        {
            const bool first = fresh && run_ < 0.0;
            const style_t& S = style_of( p );
            const target_t* t = choose( p, plan_, came_, 0, now, first );
            if ( !t ) { state_ = state_t::idle; return false; }
            doubt_.clear( );
            if ( first )
            {
                // The clock of the run began when its targets showed, not when the key was pressed.
                run_ = now;
                for ( const auto& a : targets_ ) if ( a.born > 0.0 && now - a.born < 12.0 ) run_ = std::min( run_, a.born );
                // His hand moves 0.15 to 0.3 s after the targets show. The key pressed later than that is time the run does not have.
                late_ = std::clamp( static_cast< float >( now - run_ ) - 0.25f, 0.f, 12.f );
            }
            if ( now - run_ >= planned_until_ ) plan_misses( p, now - run_ );
            id_ = t->id;
            held_ = *t; held_at_ = now;
            const float r = std::max( 0.05f, p.size > 0.f ? p.size : t->radius );
            const v2 c = offset( t->at, plan_ );
            const float D = std::max( 0.05f, len( c ) ), dir = std::atan2( c.y, c.x );
            const float bend = len( came_ ) > 0.1f ? std::remainder( std::atan2( -c.y, -c.x ) - std::atan2( came_.y, came_.x ), 6.2831853f ) : 0.f;
            const bool bent = len( came_ ) > 0.1f;
            const float last_D = len( came_ );
            came_ = c * -1.f;
            if ( began_ > 0.0 && !fresh ) { spent_ += static_cast< float >( now - began_ ); asked_ += report_.tempo * planned_; }
            began_ = now;
            const float pace = tempo( p, now );

            // Where he will go from there is decided now, and the flick already prepares it.
            float after = 0.f, turned = 0.f;
            if ( const target_t* n = choose( p, t->at, came_, t->id, now + law( S, D, r, dir ) * pace ) )
            {
                const v2 d = offset( n->at, t->at ) * -1.f;
                after = len( d );
                turned = std::remainder( std::atan2( d.y, d.x ) - std::atan2( came_.y, came_.x ), 6.2831853f );
            }

            const float flow = std::clamp( p.flow, 0.f, 200.f ) / 100.f;
            const bool opening = first && D > 6.f;
            if ( opening )
            {
                rec_ = &starts[ std::uniform_int_distribution< int >( 0, starts_size - 1 )( rng_ ) ];
            }
            else
            {
                // The recorded flicks most like this one: distance, direction, a hand already moving the same way, and what came before and after it.
                std::vector< std::pair< float, int > > cost;
                for ( int i = S.first; i < S.last; i++ )
                {
                    const auto& e = library[ i ];
                    const float own = e.time / law( S, e.D, recorded_radius, e.dir );
                    // The flicks where the player changed his mind half way: once in a run it is his, repeated it is not.
                    if ( own > 1.4f ) continue;
                    const float da = std::remainder( dir - e.dir, 6.2831853f );
                    const v2 enter = turn( v2{ e.q[ 2 ] - e.q[ 0 ], e.q[ 3 ] - e.q[ 1 ] } * ( ( e.n - 1 ) / e.time ), std::cos( da ), std::sin( da ) );
                    float k = 2.6f * std::fabs( std::log( std::max( 0.6f, D ) / e.D ) ) + 0.5f * std::fabs( da ) / 3.1415927f + 1.2f * std::fabs( upright( dir ) - upright( e.dir ) ) + std::min( 1.f, std::max( 0.f, len( enter - velocity_ ) - free_start ) / 30.f );
                    if ( after > 0.f && e.next > 0.f )
                    {
                        // Inside a group he clicks on the way to the next one; going far he stops first.
                        const float grouped = std::max( group( after ), group( e.next ) );
                        k += flow * ( 0.25f + 0.55f * grouped ) * std::min( 1.2f, std::fabs( std::log( after / e.next ) ) );
                        k += flow * ( 0.2f + 0.7f * grouped ) * std::fabs( std::remainder( turned - e.turn, 6.2831853f ) ) / 3.1415927f;
                    }
                    else k += 0.4f * flow;
                    if ( bent && e.before > 0.f ) k += flow * 0.5f * group( D ) * std::fabs( std::remainder( bend - e.bend, 6.2831853f ) ) / 3.1415927f;
                    // The same recorded flick is not seen again in a while, and the ones used less go first.
                    for ( int u : used_ ) if ( u == i ) k += 10.f;
                    k += 0.5f * worn_[ i ];
                    cost.push_back( { k, i } );
                }
                std::sort( cost.begin( ), cost.end( ) );
                // The better one fits, the more often it is taken.
                const float loose = std::clamp( p.variety, 1.f, 100.f ) / 100.f * pool_share;
                double all = 0.0;
                for ( const auto& c : cost ) all += std::exp( ( cost.front( ).first - c.first ) / loose );
                double at = uni_( rng_ ) * all;
                std::size_t pos = 0;
                while ( pos + 1 < cost.size( ) && ( at -= std::exp( ( cost.front( ).first - cost[ pos ].first ) / loose ) ) > 0.0 ) pos++;
                const int pick = cost[ pos ].second;
                used_.push_back( pick );
                if ( used_.size( ) > 60 ) used_.pop_front( );
                worn_[ pick ] += 1.f;
                rec_ = &library[ pick ];
            }

            // His misses: at rest 0.44 to 1 degrees away, most of them past the target, with the shot a little early.
            planned_miss_ = p.auto_click && targets_.size( ) > 1 && !misses_.empty( ) && now - run_ >= misses_.front( ) && now - missed_at_ > 3.0 && D > 4.f && !opening;
            if ( planned_miss_ ) { misses_.pop_front( ); missed_at_ = now; }

            const float v = std::clamp( p.shape, 0.f, 200.f ) / 100.f;
            // How early or late that one was for its distance is kept: the players are that uneven.
            float k = opening ? 1.f : law( S, D, r, dir ) / law( S, rec_->D, recorded_radius, rec_->dir ) * std::exp( S.uneven * v * g( ) ) * pace;
            if ( opening ) k *= 100.f / std::clamp( p.first_speed, 40.f, 200.f );
            // After a slow one the next is a little quicker, and the other way round: a hand that keeps its rhythm.
            else k *= std::exp( -catch_up * last_dev_ );
            if ( planned_miss_ ) k *= 0.92f;
            if ( !opening ) k = std::max( k, S.quickest / rec_->time );
            end_ = rec_->time * std::clamp( k, 0.5f, 2.6f );
            step_ = end_ / ( rec_->n - 1 );
            bow_ = 0.008f * v * g( );
            // Up and down the first stroke is slower and ends later, and sideways the other way round: what the turned recording does not have.
            rhythm_ = 0.02f * v * g( ) + ( opening ? 0.f : S.early ) - ( opening ? 0.f : S.arm * ( upright( dir ) - upright( rec_->dir ) ) );
            const float da = dir - rec_->dir;
            cos_ = std::cos( da ); sin_ = std::sin( da );
            // On a slant his hand goes up or down first and sideways last: the part of that which the turned recording does not have.
            lean_ = opening ? 0.f : ( std::sin( 2.f * dir ) - std::sin( 2.f * rec_->dir ) );
            // Inside a group the path is an arc that comes out of the last flick and goes into the next one.
            arc_ = 0.f;
            if ( !opening )
            {
                const float grouped = group( D ) * flow;
                if ( bent && rec_->before > 0.f ) arc_ += grouped * S.arc_in * ( std::sin( bend ) - std::sin( rec_->bend ) );
                if ( after > 0.f && rec_->next > 0.f ) arc_ += grouped * S.arc_out * ( std::sin( turned ) - std::sin( rec_->turn ) );
            }
            slant_mid_ = S.slant_mid; slant_early_ = S.slant_early;
            D_ = D;
            const int n = rec_->n;
            const float* q = rec_->q;
            finish_ = { q[ 2 * n - 2 ], q[ 2 * n - 1 ] };
            // The recording goes from kill to kill.
            click_ = end_;
            planned_ = law( S, D, r, dir );
            video_ = planned_ * pace;

            // Where the click lands: as recorded, for this radius, moved a little and kept inside.
            aim_ = turn( finish_, cos_, sin_ ) * ( r / recorded_radius ) + v2{ 0.08f * v * r * g( ), 0.08f * v * r * g( ) };
            // Right after a miss, and with the run about to end, he makes sure of it.
            const float edge = edge_ * ( now - missed_at_ < 1.2 ? 0.75f : run_ >= 0.0 && now - run_ > 50.0 ? 0.8f : run_ >= 0.0 && now - run_ > 46.0 ? 0.85f : 1.f ) * r * std::clamp( p.click_area, 5.f, 100.f ) / 100.f;
            // The ones he took at the very edge come in softly, with room for the little drift of a hand that is still moving: none waits outside, and none piles up on the edge.
            const float away = len( aim_ ), soft = 0.7f * edge;
            if ( away > soft ) aim_ = aim_ * ( ( soft + 0.28f * edge * std::tanh( ( away - soft ) / ( 0.28f * edge ) ) ) / away );
            if ( planned_miss_ )
            {
                const float u = uni_( rng_ );
                const float a = dir + ( u < 0.55f ? 3.1415927f : u < 0.85f ? 0.f : u < 0.925f ? 1.5707963f : -1.5707963f ) + 0.45f * g( );
                aim_ = v2{ std::cos( a ), std::sin( a ) } * ( r * ( S.miss_near + ( S.miss_far - S.miss_near ) * uni_( rng_ ) ) );
            }

            // The reaction counts from the targets showing. With the key pressed later, that time has already gone.
            const double wait = opening ? std::max( 0.03 + 0.02 * uni_( rng_ ), std::clamp( p.first_delay, 0.f, 1000.f ) / 1000.0 * std::exp( 0.25 * g( ) ) - ( now - run_ ) ) : run_ >= 0.0 && now - busy_ < 0.4 ? 0.01 + 0.03 * uni_( rng_ ) : 0.12 + 0.05 * uni_( rng_ );
            // Now and then he stays on the dead target a moment before going on: choosing, or a slower start.
            // One flick in ten in the videos of 1800 and 1900, more after a group and before a long one. The recorded flicks have almost none.
            double stay = 0.0;
            if ( !fresh && !opening )
            {
                const float often = S.pause * std::clamp( p.pauses, 0.f, 300.f ) / 100.f * ( last_D < 6.f ? 1.5f : 1.f ) * ( D > 18.f ? 1.25f : 1.f );
                if ( uni_( rng_ ) < often )
                {
                    stay = 0.035 + 0.07 * std::pow( uni_( rng_ ), 1.4 );
                    if ( uni_( rng_ ) < 0.15f ) stay += 0.04 + 0.08 * uni_( rng_ );
                    report_.pauses++;
                }
            }
            t0_ = now + ( fresh ? wait : stay );
            if ( opening || fresh ) last_dev_ = 0.f;
            else
            {
                const float dev = std::clamp( std::log( static_cast< float >( end_ + stay ) / std::max( 0.05f, planned_ * pace ) ), -0.6f, 0.6f );
                last_dev_ = dev - mean_dev_;
                mean_dev_ += 0.05f * ( dev - mean_dev_ );
            }
            lead_ = opening ? 0.f : std::clamp( ( kill_delay_ > 0.f ? kill_delay_ : lead_ms / 1000.f ) - lag_ - 0.5f * frame_, 0.f, 0.03f );
            // More time on the target before the button, only what the menu asks for.
            hold_ = opening || planned_miss_ ? 0.0 : std::clamp( p.wait, 0.f, 150.f ) / 1000.0 * std::exp( 0.35 * g( ) );
            micro_ = opening ? 1.f : std::clamp( p.micro, 0.f, 300.f ) / 100.f;
            jump_ = { }; push_ = { };
            const v2 p0 = path( 0.0 ), p1 = path( 0.004 );
            jump_ = c - p0;
            const v2 seen{ velocity_.x * squash( plan_.y ), velocity_.y };
            push_ = seen - ( p1 - p0 ) * 250.f + jump_ * ( 1.f / fade_jump );
            state_ = state_t::replay;
            busy_ = now;
            return true;
        }

        // Crosshair minus target, in degrees, tau seconds into the flick.
        v2 path( double tau ) const
        {
            const float* q = rec_->q;
            const int n = rec_->n;
            const float since = static_cast< float >( std::max( 0.0, tau ) );
            const float u = std::clamp( static_cast< float >( tau / std::max( 1e-6, end_ ) ), 0.f, 1.f );
            const float f = std::clamp( u + rhythm_ * std::sin( 3.1415927f * u ), 0.f, 1.f ) * ( n - 1 );
            const int i = std::min( n - 2, static_cast< int >( f ) );
            const float w = f - i;
            const auto P = [ & ]( int k ) { k = std::clamp( k, 0, n - 1 ); return v2{ q[ 2 * k ], q[ 2 * k + 1 ] }; };
            const v2 p0 = P( i - 1 ), p1 = P( i ), p2 = P( i + 1 ), p3 = P( i + 2 );
            const float w2 = w * w, w3 = w2 * w;
            v2 s = ( p1 * 2.f + ( p2 - p0 ) * w + ( p0 * 2.f - p1 * 5.f + p2 * 4.f - p3 ) * w2 + ( p1 * 3.f - p0 - p2 * 3.f + p3 ) * w3 ) * 0.5f;
            // The hand does not stop to click: the last half frame goes on as it was, or nearly comes to rest when he makes sure.
            if ( tau > end_ ) s = s + ( P( n - 1 ) - P( n - 2 ) ) * ( static_cast< float >( std::min( 1.0, ( tau - end_ ) / step_ ) ) * ( hold_ > 0.0 ? 0.3f : 1.f ) );
            // The travel is stretched to this distance; the small corrections beside the target keep their own size.
            s = s * ( 1.f + ( D_ / rec_->D - 1.f ) * std::min( 1.f, len( s ) / rec_->D ) );
            // The error of the first stop and the way it is put right, larger or smaller. Far from the target nothing changes, and the end is the same.
            const v2 near_end = s - finish_;
            s = finish_ + near_end * ( 1.f + ( micro_ - 1.f ) * std::exp( -( near_end.x * near_end.x + near_end.y * near_end.y ) / 2.25f ) );
            s = turn( s, cos_, sin_ );
            const float a = std::sin( 3.1415927f * u ), b = bow_ * D_ * a * a, l = std::max( 1e-3f, len( came_ ) );
            const v2 left{ -came_.y / l, came_.x / l };
            s = s + left * b;
            // How far along the way it is, for the slant and the arc.
            const float along = std::clamp( 1.f + ( s.x * came_.x + s.y * came_.y ) / ( l * D_ ), 0.f, 1.f ), half = std::sin( 3.1415927f * along );
            s = s + left * ( D_ * half * ( lean_ * ( slant_mid_ + slant_early_ * std::cos( 3.1415927f * along ) ) + arc_ ) );
            const float blend = smooth01( ( u - 0.3f ) / 0.55f );
            s = s + ( aim_ - turn( finish_, cos_, sin_ ) ) * blend;
            return s + ( jump_ + push_ * since ) * std::exp( -since / fade_jump );
        }

        static constexpr float follow = 45.f, fade_jump = 0.027f, pool_share = 0.5f, free_start = 8.f;
        static constexpr float late_made_up = 1.2f;              // seconds of a late start that a slightly quicker hand can make up for
        static constexpr float catch_up = 0.1f;
        float last_dev_ = 0.f, mean_dev_ = 0.f;
    public:
        float lead_ms = 9.f;                                     // ms from the click to the kill on screen, more than in the recordings
    private:
        std::mt19937 rng_;
        std::uniform_real_distribution< float > uni_{ 0.f, 1.f };
        std::normal_distribution< float > gauss_{ 0.f, 1.f };
        state_t state_ = state_t::idle;
        std::uint64_t id_ = 0;
        const rec_t* rec_ = nullptr;
        std::deque< int > used_;
        std::array< float, library_size > worn_{ };              // how much each recorded flick has been used, this run and the ones before
        target_t held_;                                          // the target of this flick as last seen
        double held_at_ = -10.0;
        std::deque< sent_t > flying_;
        std::deque< shot_t > shots_;
        std::deque< double > misses_;                            // seconds into the run
        std::vector< std::pair< std::uint64_t, float > > doubt_; // of the decision being made
        std::vector< target_t > targets_;
        report_t report_;
        double missed_at_ = -10.0, last_ = -1.0, began_ = 0.0, t0_ = 0.0, end_ = 0.0, click_ = 0.0, shot_ = -10.0, step_ = 1.0 / 60.0, run_ = -1.0;
        float bow_ = 0.f, rhythm_ = 0.f, cos_ = 1.f, sin_ = 0.f, D_ = 1.f, video_ = 0.f, planned_ = 0.3f;
        float edge_ = 0.9f, ceiling_ = 0.95f, luck_ = 0.f, wave_ = 0.f, swing_ = 0.03f, slant_mid_ = 0.f, slant_early_ = 0.f;
        float micro_ = 1.f, lean_ = 0.f, arc_ = 0.f, spent_ = 0.f, asked_ = 0.f, lead_ = 0.f;
        double looked_ = -10.0;
        float frame_ = 0.004f;
        float kill_delay_ = 0.f, lag_ = 0.004f, stay_on_ = 0.f;  // seconds from the button to the kill on screen, and from a move to seeing it; how much longer the hand waits for it where clicks got lost
        float unplanned_ = 0.f, late_ = 0.f;                     // misses nobody planned in this run; seconds the run was already going when the hand began
        memory_t memory_;
        bool learned_ = false;
        int added_ = 0;
        double steered_ = -10.0, after_ = 0.0, busy_ = -10.0, hold_ = 0.0;  // busy: the last moment with a flick going on; hold: seconds on the target before the button
        double planned_until_ = 0.0;
        bool known_ = false, planned_miss_ = false;
        v2 plan_, camera_, velocity_, error_, aim_, finish_, came_, jump_, push_, hand_;
    };
}
