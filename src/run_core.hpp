#pragma once
#include <algorithm>
#include <cstdint>
#include <deque>
#include <vector>

// The run as the game scores it: every shot of the mouse and every target that dies from one, with the flicking on or off.
namespace run
{
    struct score_t
    {
        int kills = 0, shots = 0;
        bool over = false;
        int misses( ) const { return shots - kills; }
        float accuracy( ) const { return shots ? static_cast< float >( kills ) / shots : 0.f; }
        // 1wall 6targets small: 10 points per kill, times the accuracy.
        float score( ) const { return 10.f * kills * accuracy( ); }
    };

    class tracker_t
    {
    public:
        const score_t& score( ) const { return score_; }
        // The run is being played: the pointer was hidden before.
        bool steered( ) const { return steered_; }

        // True once, when a run that had shots has finished.
        bool take_end( ) { const bool e = ended_; ended_ = false; return e; }
        // True once, when a new run begins.
        bool take_start( ) { const bool s = started_; started_ = false; return s; }

        // The scenario or the map is another one.
        void change( ) { finish( ); begin( ); }

        // Every pass. in_game: the game is in front. pointer: the game shows the mouse pointer, as in its menus.
        void tick( bool in_game, bool pointer, long long clicks, double now )
        {
            now_ = now;
            if ( !in_game ) { clicks_ = clicks; alive_at_ = pointer_at_ = steer_at_ = now; return; }
            if ( pointer ) steer_at_ = now; else pointer_at_ = now;
            const bool steering = now - steer_at_ > 0.2;
            // Clicks made in the menus before playing do not count.
            if ( steering && !steered_ ) { steered_ = true; if ( !score_.over ) { score_ = { }; waiting_.clear( ); late_.clear( ); } }
            // Only trusted when the pointer was hidden before in this same run.
            if ( steered_ && now - pointer_at_ > 0.25 ) finish( );
            if ( now - alive_at_ > 0.7 ) finish( );
            if ( score_.over && steering && now - alive_at_ < 0.2 ) { if ( same( last_, held_ ) ) resume( ); else begin( ); }

            for ( ; clicks_ < clicks; clicks_++ ) if ( !( pointer && steered_ ) && !score_.over && now - alive_at_ < 0.2 ) waiting_.push_back( now );
            clicks_ = clicks;
            while ( !waiting_.empty( ) && now - waiting_.front( ) > 0.15 ) { late_.push_back( waiting_.front( ) ); waiting_.pop_front( ); score_.shots++; }
        }

        // Every frame of the game: the targets alive in it. A target that comes back somewhere else has another id.
        void see( const std::vector< std::uint64_t >& ids, double now )
        {
            if ( ids.empty( ) ) return;
            int gone = 0;
            for ( const auto id : last_ ) gone += std::find( ids.begin( ), ids.end( ), id ) == ids.end( );
            // All of them replaced at once is a restart, not kills.
            if ( last_.size( ) >= 3 && gone == static_cast< int >( last_.size( ) ) ) { finish( ); begin( ); }
            // Paused and continued: the same targets are still there.
            else if ( now - alive_at_ > 0.7 ) { finish( ); if ( same( ids, held_ ) ) resume( ); else begin( ); }
            else if ( !score_.over ) for ( ; gone > 0 && !waiting_.empty( ); gone-- ) { waiting_.pop_front( ); score_.shots++; score_.kills++; late_.clear( ); }
            last_ = ids;
            alive_at_ = now;
        }

    private:
        void finish( )
        {
            if ( score_.over ) return;
            score_.over = true;
            held_ = last_;
            if ( score_.shots || !waiting_.empty( ) ) ended_ = true;
            // When the time runs out nothing dies any more, but the end shows a moment later: the shots after the
            // last kill, in the last second, were fired with the game already over and it does not count them.
            waiting_.clear( );
            for ( const double t : late_ ) if ( now_ - t < 1.2 ) score_.shots--;
            late_.clear( );
        }
        static bool same( const std::vector< std::uint64_t >& a, const std::vector< std::uint64_t >& b )
        {
            std::size_t n = 0;
            for ( const auto id : a ) n += std::find( b.begin( ), b.end( ), id ) != b.end( );
            return n && n * 2 >= b.size( );
        }
        void resume( ) { score_.over = false; waiting_.clear( ); steered_ = true; }
        void begin( ) { score_ = { }; waiting_.clear( ); late_.clear( ); held_.clear( ); last_.clear( ); steered_ = false; started_ = true; }

        score_t score_;
        std::deque< double > waiting_, late_;
        double now_ = 0.0;
        std::vector< std::uint64_t > last_, held_;
        long long clicks_ = 0;
        double alive_at_ = -10.0, pointer_at_ = 0.0, steer_at_ = 0.0;
        bool ended_ = false, started_ = false, steered_ = false;
    };
}
