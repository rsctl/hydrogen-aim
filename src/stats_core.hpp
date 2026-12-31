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
// Every flick is looked at 120 times per second and measured with the same rules as the videos of the five players, so the numbers can be compared one to one.
namespace stats
{
    struct range_t { float lo = 0.f, hi = 0.f; };

    // What a run of a score looks like. The players: 1800, 1821, 1880, 1900 and 1902 points. Misses: the scores of the ranking from 1770 up.
    struct expect_t
    {
        range_t shots, kills, misses, accuracy, gap;                 // of the whole run; gap: ms from one shot to the next
        range_t rate, quickest, speed, stop, click, exact, moves;    // how it is played
    };

    // From what the players of about 1810 points do to what those of about 1900 do.
    inline float between( float goal, float at_1810, float at_1900 ) { return at_1810 + ( at_1900 - at_1810 ) * std::clamp( ( goal - 1810.f ) / 90.f, -0.7f, 1.4f ); }

    inline expect_t expect( float goal )
    {
        expect_t e;
        // Points are 10 kills^2 / shots: with m misses a score needs goal / 10 + 2 m shots, and a little more.
        const auto shots = [ goal ]( float m ) { const float ten = goal / 10.f + 2.f * m; return 0.5f * ( ten + std::sqrt( std::max( 1.f, ten * ten - 4.f * m * m ) ) ); };
        e.misses = { 1.f, 6.f };
        e.shots = { std::round( shots( 1.f ) ), std::round( shots( 6.f ) ) };
        e.kills = { e.shots.lo - 1.f, e.shots.hi - 6.f };
        e.accuracy = { 100.f * e.kills.hi / e.shots.hi, 100.f * e.kills.lo / e.shots.lo };
        e.gap = { 60000.f / e.kills.hi, 60000.f / e.kills.lo };
        // The best 5 seconds are 10 to 17 % over the mean of the run.
        const float mean = 0.5f * ( e.kills.lo + e.kills.hi ) / 60.f;
        e.rate = { std::round( 5.f * mean * 1.06f ) / 5.f, std::ceil( 5.f * mean * 1.17f ) / 5.f };
        e.quickest = { between( goal, 170.f, 145.f ), 220.f };
        e.speed = { 94.f, 112.f };
        e.stop = { between( goal, 175.f, 165.f ), between( goal, 190.f, 183.f ) };
        e.click = { between( goal, 118.f, 114.f ), between( goal, 133.f, 128.f ) };
        e.exact = goal >= 1895.f ? range_t{ 8.f, 25.f } : range_t{ 17.f, 40.f };
        e.moves = { 1.2f, 1.55f };
        return e;
    }

    struct limits_t
    {
        bool on = true;
        bool by_goal = true;    // the limits come from the score goal; if not, from the numbers below
        float margin = 10.f;    // %: how far over a limit something has to be to count as an error
        int errors = 5;         // errors a run may have. One more stops it
        // 0 is off for each one.
        float rate = 3.9f;      // kills per second, the most in any 5 seconds
        float quickest = 150.f; // ms, the least from one kill to the next
        float speed = 111.f;    // % of the peak speed of the players for the same distances
        float click = 105.f;    // ms, the least from the first stop to the kill
        float exact = 40.f;     // %, the most first stops that fall inside the target
        float accuracy = 99.7f; // %, the most, at the end of the run
    };

    struct live_t
    {
        int kills = 0, shots = 0, flicks = 0, errors = 0;
        float seconds = 0.f, rate = 0.f, best_rate = 0.f, quickest = 0.f, gap = 0.f, accuracy = 0.f;
        float speed = 0.f, stop = 0.f, click = 0.f, exact = 0.f, moves = 0.f;
        std::string last;    // the last error
        std::string stopped; // what stopped the last run that was stopped. It stays until another one is
    };

    // One flick, from a kill to the next.
    struct flick_t
    {
        float D = 0.f;       // degrees between the two targets
        float peak = 0.f;    // degrees per second
        float stop = 0.f;    // ms from the kill before to the first stop
        float click = 0.f;   // ms from the first stop to this kill
        float miss = 0.f;    // degrees between the first stop and the target
        int moves = 0;       // how many times the hand speeds up again
    };

    // Peak speed of the players, degrees per second, and ms to the first stop, by the distance of the flick. 100 % is the middle of the five.
    inline float usual_peak( float D ) { return 16.5f * std::pow( std::max( 1.f, D ), 0.81f ); }

    class monitor_t
    {
    public:
        const live_t& live( ) const { return live_; }
        const std::vector< flick_t >& flicks( ) const { return flicks_; }

        void new_run( )
        {
            const auto keep = live_.stopped;
            live_ = { }; live_.stopped = keep;
            pause( );
            kills_.clear( ); flicks_.clear( );
            begun_ = rate_at_ = end_at_ = 0.0; checked_ = 0;
        }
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
                    if ( has( targets, t.id ) ) continue;
                    gone++;
                    const float d = std::min( flick::len( off( t.at, camera ) ), track_.empty( ) ? 99.f : flick::len( off( t.at, track_.back( ).at ) ) );
                    if ( d < best ) { best = d; dead = &t; }
                }
                if ( gone >= 3 && gone == static_cast< int >( last_.size( ) ) ) pause( );
                else if ( dead ) maybe_.push_back( { dead->id, dead->at, now } );
            }
            track_.push_back( { now, camera } );
            while ( track_.size( ) > 2 && now - track_.front( ).t > 1.6 ) track_.pop_front( );
            // Reading the game can lose a target for a frame or two: it died only if it does not come back.
            while ( !maybe_.empty( ) )
            {
                const auto m = maybe_.front( );
                if ( has( targets, m.id ) ) { maybe_.pop_front( ); continue; }
                if ( now - m.t < 0.03 ) break;
                maybe_.pop_front( );
                kill( m.at, m.t );
            }
            last_ = targets;
        }

        // Kills and shots as the game counts them. Gives the reason when the run has had more errors than allowed.
        // One thing over its limit is one error, not the end of the run: everybody has one good moment in a minute.
        const char* check( const limits_t& m, const expect_t& e, int kills, int shots, double now )
        {
            live_.kills = kills; live_.shots = shots;
            live_.accuracy = shots ? 100.f * kills / shots : 0.f;
            live_.seconds = begun_ > 0.0 ? static_cast< float >( now - begun_ ) : 0.f;
            if ( kills_.empty( ) ) return nullptr;
            const float more = 1.f + std::max( 0.f, m.margin ) / 100.f, less = 1.f / more;
            const auto most = [ & ]( float typed, float goal ) { return ( m.by_goal ? goal : typed ) * more; };
            const auto least = [ & ]( float typed, float goal ) { return ( m.by_goal ? goal : typed ) * less; };
            const int before = live_.errors;
            const auto error = [ & ]( const char* what, float value, float limit, const char* unit )
            {
                char text[ 96 ];
                std::snprintf( text, sizeof text, "%s %.4g%s, limit %.4g%s", what, value, unit, limit, unit );
                live_.last = text; live_.errors++;
            };

            // Every kill that comes too soon is one.
            if ( const float limit = least( m.quickest, e.quickest.lo ); limit > 0.f && fresh_gap_ > 0.f && fresh_gap_ < limit ) error( "quickest kill", fresh_gap_, limit, " ms" );
            fresh_gap_ = 0.f;
            // Five seconds too full are one, and the next five may be another.
            if ( const float limit = most( m.rate, e.rate.hi ); limit > 0.f && live_.rate > limit + 0.01f && now - rate_at_ > 5.0 ) { rate_at_ = now; error( "kills per second", live_.rate, limit, "" ); }
            // How the hand moves is judged 25 flicks at a time, by the middle one of them.
            if ( live_.flicks >= checked_ + group )
            {
                checked_ = live_.flicks;
                const auto from = flicks_.end( ) - group;
                std::vector< float > v, c;
                int inside = 0;
                for ( auto i = from; i != flicks_.end( ); ++i ) { v.push_back( 100.f * i->peak / usual_peak( i->D ) ); c.push_back( i->click ); inside += i->miss < flick::recorded_radius; }
                if ( const float limit = most( m.speed, e.speed.hi ), now_is = middle( v ); limit > 0.f && now_is > limit ) error( "flick speed", now_is, limit, "%" );
                if ( const float limit = least( m.click, e.click.lo ), now_is = middle( c ); limit > 0.f && now_is < limit ) error( "click time", now_is, limit, " ms" );
                if ( const float limit = most( m.exact, e.exact.hi ), now_is = live_.exact; limit > 0.f && live_.flicks >= 2 * group && now_is > limit ) error( "exact stops", now_is, limit, "%" );
            }
            // Not one miss in the whole run: from 50 seconds on it is one more every 3 seconds.
            if ( const float limit = m.by_goal ? 99.7f : m.accuracy; limit > 0.f && live_.seconds > 50.f && live_.accuracy > limit && now - end_at_ > 3.0 ) { end_at_ = now; error( "accuracy", live_.accuracy, limit, "%" ); }

            if ( !m.on || live_.errors == before || live_.errors <= m.errors ) return nullptr;
            live_.stopped = std::to_string( live_.errors ) + ( live_.errors == 1 ? " error: " : " errors, the last one: " ) + live_.last;
            return live_.stopped.c_str( );
        }

        // The run has ended: its last kills and shots, for the menu.
        void finish( int kills, int shots ) { live_.kills = kills; live_.shots = shots; live_.accuracy = shots ? 100.f * kills / shots : 0.f; }

        static constexpr int group = 25; // flicks looked at together

    private:
        struct point_t { double t; flick::v2 at; };
        struct gone_t { std::uint64_t id; flick::v2 at; double t; };

        static bool has( const std::vector< flick::target_t >& list, std::uint64_t id ) { return std::any_of( list.begin( ), list.end( ), [ id ]( const flick::target_t& a ) { return a.id == id; } ); }
        static flick::v2 off( flick::v2 target, flick::v2 camera )
        {
            return { std::remainder( camera.x - target.x, 360.f ) * std::max( 0.2f, std::cos( camera.y * 0.01745329252f ) ), camera.y - target.y };
        }
        static float middle( std::vector< float > v )
        {
            if ( v.empty( ) ) return 0.f;
            const auto at = v.begin( ) + v.size( ) / 2;
            std::nth_element( v.begin( ), at, v.end( ) );
            return *at;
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

        void kill( flick::v2 target, double when )
        {
            const double before = kills_.empty( ) ? 0.0 : kills_.back( );
            const bool whole = whole_ && before > 0.0;
            whole_ = true;
            if ( begun_ <= 0.0 ) begun_ = when;
            kills_.push_back( when );
            if ( whole )
            {
                fresh_gap_ = static_cast< float >( when - before ) * 1000.f;
                if ( live_.quickest <= 0.f || fresh_gap_ < live_.quickest ) live_.quickest = fresh_gap_;
            }
            int n = 0;
            for ( auto it = kills_.rbegin( ); it != kills_.rend( ) && when - *it < 5.0; ++it ) n++;
            live_.rate = when - begun_ >= 5.0 ? n / 5.f : 0.f;
            live_.best_rate = std::max( live_.best_rate, live_.rate );
            if ( kills_.size( ) > 1 ) live_.gap = static_cast< float >( ( when - begun_ ) * 1000.0 / ( kills_.size( ) - 1 ) );
            if ( whole && when - before < 0.9 && when - before > 0.09 && track_.size( ) > 8 ) measure( target, before, when );
        }

        void measure( flick::v2 target, double from, double to )
        {
            constexpr double H = 1.0 / 120.0;
            constexpr int edge = 4, w = 2;
            const int n = static_cast< int >( ( to - from ) / H );
            if ( n < 8 ) return;
            std::vector< flick::v2 > o( n + 1 + 2 * edge );
            for ( int i = 0; i < static_cast< int >( o.size( ) ); i++ ) o[ i ] = off( target, at( from + ( i - edge ) * H ) );
            const int z = edge, e = edge + n;
            flick_t f;
            f.D = flick::len( o[ z ] );
            if ( f.D < 1.2f ) return;
            // Speed over two frames of a video of 60, so that everything is as smooth as what was measured there.
            std::vector< float > v( o.size( ), 0.f );
            for ( int i = w; i + w < static_cast< int >( o.size( ) ); i++ ) v[ i ] = flick::len( o[ i + w ] - o[ i - w ] ) / static_cast< float >( 2 * w * H );
            const int top = static_cast< int >( std::max_element( v.begin( ) + z, v.begin( ) + e + 1 ) - v.begin( ) );
            f.peak = v[ top ];
            int st = top;
            while ( st + 1 <= e && !( v[ st ] < std::max( 0.22f * f.peak, 14.f ) && v[ st + 1 ] >= v[ st ] ) && v[ st ] > 9.f ) st++;
            f.stop = static_cast< float >( ( st - z ) * H * 1000.0 );
            f.click = static_cast< float >( ( to - from ) * 1000.0 ) - f.stop;
            f.miss = flick::len( o[ st ] );
            for ( int i = z + 1; i < e; i++ ) f.moves += v[ i ] > v[ i - 1 ] && v[ i ] >= v[ i + 1 ] && v[ i ] > 12.f;
            flicks_.push_back( f );

            live_.flicks = static_cast< int >( flicks_.size( ) );
            std::vector< float > speed, stop, click;
            float exact = 0.f, moves = 0.f;
            for ( const auto& q : flicks_ )
            {
                speed.push_back( 100.f * q.peak / usual_peak( q.D ) );
                if ( q.D >= 8.f && q.D < 18.f ) stop.push_back( q.stop );
                click.push_back( q.click );
                exact += q.miss < flick::recorded_radius; moves += q.moves;
            }
            live_.speed = middle( speed ); live_.stop = middle( stop ); live_.click = middle( click );
            live_.exact = 100.f * exact / live_.flicks; live_.moves = moves / live_.flicks;
        }

        live_t live_;
        std::deque< point_t > track_;
        std::vector< flick::target_t > last_;
        std::vector< double > kills_;
        std::vector< flick_t > flicks_;
        std::deque< gone_t > maybe_;
        float fresh_gap_ = 0.f;
        double begun_ = 0.0, rate_at_ = 0.0, end_at_ = 0.0;
        int checked_ = 0;
        bool whole_ = false;
    };
}
