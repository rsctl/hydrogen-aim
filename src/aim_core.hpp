#pragma once
#include <limits>
#include <unordered_map>
#include "kvk_reader.hpp"
#include "motion_core.hpp"
#include "flick_core.hpp"

namespace aim
{
    struct options_t
    {
        float fov_radius = 1500.f;   // pixels around the crosshair
        float aim_height = 0.f;      // % of the half height, 0 = centre
        bool auto_detect = true;     // leave your own team out when there are several
        flick::params_t flick;       // Trained AI Flicking
    };

    // Degrees the camera turns per mouse count, sign included. Measured, never assumed.
    struct sensitivity_t { float yaw = 0.f, pitch = 0.f; bool ready( ) const { return yaw != 0.f && pitch != 0.f; } };

    inline float wrap( float d ) { return std::remainder( d, 360.f ); }

    struct aim_t { bool visible = false; motion::vec2 error; float radius = 0.f, yaw = 0.f, pitch = 0.f, angle = 0.f; };

    inline aim_t measure( const kvk::camera_t& c, const kvk::target_t& t, float width, float height_percent )
    {
        aim_t a;
        kvk::vec3 p = t.location;
        p.z += t.half_height * height_percent / 100.f;
        float depth = 0.f;
        a.visible = kvk::project( c, p, width, a.error.x, a.error.y, depth );
        constexpr float deg = 57.29577951f;
        const float dx = p.x - c.location.x, dy = p.y - c.location.y, dz = p.z - c.location.z;
        a.yaw = wrap( std::atan2( dy, dx ) * deg - c.yaw );
        a.pitch = wrap( std::atan2( dz, std::hypot( dx, dy ) ) * deg - c.pitch );
        if ( a.visible ) a.radius = t.radius / depth * width * 0.5f / std::tan( c.fov * 0.5f / deg );
        a.angle = std::atan( t.radius / std::max( 1.f, std::sqrt( dx * dx + dy * dy + dz * dz ) ) ) * deg;
        return a;
    }

    // Turns what the game shows into what the flicking needs, and the flicking into mouse counts.
    class aimer_t
    {
    public:
        std::uint64_t locked( ) const { return flicker_.locked( ); }
        void release( ) { flicker_.reset( ); carry_.reset( ); }
        // ms from the click to the kill on screen, more than in the recordings: about two frames of the game.
        void lead( float ms ) { flicker_.lead_ms = ms; }
        void new_run( ) { flicker_.new_run( ); carry_.reset( ); }
        void end_run( ) { flicker_.end_run( ); }
        const flick::memory_t& memory( ) const { return flicker_.memory( ); }
        void remember( const flick::memory_t& m ) { flicker_.remember( m ); }
        const flick::report_t& report( ) const { return flicker_.report( ); }
        float size_read( ) const { return size_read_; }
        flick::v2 planned( ) const { return flicker_.planned( ); }
        flick::v2 camera( ) const { return camera_; }
        int state( ) const { return static_cast< int >( flicker_.state( ) ); }

        // Gives every live target a name of its own, with the key held or not.
        const std::vector< std::uint64_t >& watch( const options_t& o, const kvk::frame_t& f, double now )
        {
            ids_.clear( );
            for ( const auto& t : f.targets )
            {
                if ( o.auto_detect && !t.enemy ) continue;
                auto& s = seen_[ t.address ];
                if ( t.health <= 0.f ) { s.id = 0; continue; }
                // The game can bring a dead target back somewhere else as the same object: that is a new target.
                const float moved = std::hypot( t.location.x - s.place.x, t.location.y - s.place.y, t.location.z - s.place.z );
                if ( !s.id || moved > std::max( 20.f, t.radius ) ) s = { ++next_, t.location, now, now };
                s.place = t.location; s.last = now;
                ids_.push_back( s.id );
            }
            if ( seen_.size( ) > 4096 ) seen_.clear( );
            return ids_;
        }

        // Once per game frame. late: seconds from sending a move to seeing it.
        void see( const options_t& o, const kvk::frame_t& f, float width, double now, double late )
        {
            camera_ = { known_ ? camera_.x + wrap( f.camera.yaw - yaw_ ) : f.camera.yaw, wrap( f.camera.pitch ) };
            yaw_ = f.camera.yaw;
            known_ = true;
            list_.clear( );
            for ( const auto& t : f.targets )
            {
                if ( t.health <= 0.f || ( o.auto_detect && !t.enemy ) ) continue;
                const auto& s = seen_[ t.address ];
                if ( !s.id ) continue;
                const auto a = measure( f.camera, t, width, o.aim_height );
                const bool pick = a.visible && motion::length( a.error ) <= o.fov_radius;
                if ( pick ) size_read_ = a.angle;
                list_.push_back( { s.id, { camera_.x + a.yaw, camera_.y + a.pitch }, a.angle, s.born, pick } );
            }
            flicker_.see( camera_, list_, now, late );
        }

        // The camera and the targets of the last frame, in the angles of the flicking.
        flick::v2 seen( ) const { return camera_; }
        const std::vector< flick::target_t >& targets( ) const { return list_; }

        // Every millisecond. hold: seconds the fire button must be held now, 0 for no shot.
        void tick( const options_t& o, const sensitivity_t& s, int& x, int& y, float& hold, double now )
        {
            const auto order = flicker_.tick( o.flick, now );
            hold = order.click ? order.hold : 0.f;
            carry_.take( { order.move.x / s.yaw, order.move.y / s.pitch }, x, y );
        }

    private:
        struct seen_t { std::uint64_t id = 0; kvk::vec3 place; double born = 0.0, last = 0.0; };
        flick::flicker_t flicker_;
        motion::carry_t carry_;
        std::unordered_map< std::uint64_t, seen_t > seen_;
        std::vector< flick::target_t > list_;
        std::vector< std::uint64_t > ids_;
        std::uint64_t next_ = 0;
        flick::v2 camera_;
        float yaw_ = 0.f, size_read_ = 0.f;
        bool known_ = false;
    };
}
