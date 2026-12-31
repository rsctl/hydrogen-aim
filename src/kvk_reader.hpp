#pragma once
#include <algorithm>
#include <cmath>
#include <cstring>
#include <functional>
#include <string>
#include <unordered_map>
#include <vector>
#include "kvk_offsets.hpp"

namespace kvk
{
    struct vec3 { float x = 0, y = 0, z = 0; };
    struct camera_t { vec3 location; float pitch = 0, yaw = 0, roll = 0, fov = 0; };
    struct target_t { std::uint64_t address = 0; std::string class_name; vec3 location; float health = 0, radius = 0, half_height = 0, max_health = 0; std::int32_t team = 0; bool enemy = true; };
    struct frame_t { std::string error; camera_t camera; std::vector< target_t > targets; int actors = 0; std::int32_t own_team = 0; std::uint64_t manager = 0, world = 0; };
    enum class play_t { unknown = -1, challenge = 0, freeplay = 1, benchmark = 2 };

    // Horizontal and vertical distance from the crosshair, in pixels. False when behind the camera.
    inline bool project( const camera_t& c, const vec3& p, float screen_width, float& ex, float& ey, float& depth )
    {
        constexpr float rad = 0.01745329252f;
        const float cp = std::cos( c.pitch * rad ), sp = std::sin( c.pitch * rad ), cy = std::cos( c.yaw * rad ), sy = std::sin( c.yaw * rad );
        const vec3 d{ p.x - c.location.x, p.y - c.location.y, p.z - c.location.z };
        depth = d.x * cp * cy + d.y * cp * sy + d.z * sp;
        if ( depth < 1.f || c.fov < 1.f || c.fov > 179.f ) return false;
        const float focal = screen_width * 0.5f / std::tan( c.fov * 0.5f * rad );
        ex = ( -d.x * sy + d.y * cy ) / depth * focal;
        ey = -( -d.x * sp * cy - d.y * sp * sy + d.z * cp ) / depth * focal;
        return true;
    }

    class reader_t
    {
    public:
        using read_fn = std::function< bool( std::uint64_t, void*, std::size_t ) >;
        reader_t( read_fn fn, std::uint64_t base ) : read_( std::move( fn ) ), base_( base ) { }

        frame_t frame( )
        {
            using namespace offsets;
            frame_t f;
            const auto fail = [ & ]( const char* why ) { f.error = why; return f; };

            const auto world = ptr( base_ + gworld );
            if ( !world ) return fail( "GWorld is empty" );
            if ( class_of( world ) != "World" ) return fail( "GWorld or GNames is wrong: the object is not a World" );
            const auto level = ptr( world + persistent_level );
            if ( !level ) return fail( "no PersistentLevel" );
            const auto controller = ptr( ptr( ptr( ptr( world + game_instance ) + local_players ) ) + player_controller );
            if ( !controller ) return fail( "no local PlayerController" );
            const auto own = ptr( controller + pawn );
            const auto manager = ptr( controller + camera_manager );
            if ( !manager || !get( manager + camera_cache + camera_pov, f.camera ) ) return fail( "no camera" );
            f.manager = manager;
            if ( own ) get( own + team, f.own_team );

            // A new map frees the old classes and their addresses are used again, so nothing learned about them is kept.
            if ( world != world_ ) { forget( ); world_ = world; }
            f.world = world;

            std::vector< std::uint64_t > actors;
            if ( !append( level + level_actors, 200000, actors ) ) return fail( "could not read Actors" );
            // Scenario maps can keep part of their objects in streamed levels.
            std::vector< std::uint64_t > others;
            if ( append( world + levels, 256, others ) ) for ( const auto l : others ) if ( l && l != level ) append( l + level_actors, 200000, actors );
            f.actors = static_cast< int >( actors.size( ) );

            // Nearly every object is the same as in the last look, so its class is not asked for again: one in 64 is, each time, to be sure.
            // It takes ten times fewer readings, and that time stays with the game.
            classes_.resize( actors.size( ) );
            turn_++;
            for ( std::size_t i = 0; i < actors.size( ); i++ )
                if ( i >= listed_.size( ) || listed_[ i ] != actors[ i ] || ( i + turn_ ) % 64 == 0 ) classes_[ i ] = actors[ i ] ? ptr( actors[ i ] + object_class ) : 0;
            listed_ = actors;

            for ( std::size_t i = 0; i < actors.size( ); i++ )
            {
                const auto actor = actors[ i ];
                if ( !actor || actor == own || !is_character( classes_[ i ] ) ) continue;
                target_t t;
                t.address = actor;
                const auto root = ptr( actor + root_component );
                if ( !root || !get( root + relative_location, t.location ) ) continue;
                get( actor + health, t.health );
                get( actor + team, t.team );
                if ( const auto c = ptr( actor + capsule ) ) { get( c + capsule_radius, t.radius ); get( c + capsule_half_height, t.half_height ); }
                t.class_name = name_of( classes_[ i ] );
                if ( max_health_.size( ) > 4096 ) max_health_.clear( );
                auto& most = max_health_[ actor ];
                t.max_health = most = std::max( most, t.health );
                f.targets.push_back( t );
            }

            // With several teams alive, yours is not a target. With a single team, everyone is.
            const bool teams = own && std::any_of( f.targets.begin( ), f.targets.end( ), [ & ]( const target_t& t ) { return t.health > 0.f && t.team != f.own_team; } );
            for ( auto& t : f.targets ) t.enemy = !teams || t.team != f.own_team;
            return f;
        }

        // Call it when the scenario changes: everything is detected again from zero.
        void forget( ) { kinds_.clear( ); max_health_.clear( ); listed_.clear( ); classes_.clear( ); }

        std::uint64_t scenario( ) { return scenario_manager_ ? ptr( scenario_manager_ + offsets::scenario_manager_scenario ) : 0; }

        // Changes once per game frame.
        bool camera_time( const frame_t& f, float& out ) { return get( f.manager + offsets::camera_cache + offsets::camera_time, out ); }

        // Cheap update of the camera and one known target, between full scans.
        bool refresh( frame_t& f, target_t* t )
        {
            using namespace offsets;
            if ( !get( f.manager + camera_cache + camera_pov, f.camera ) ) return false;
            if ( !t ) return true;
            const auto root = ptr( t->address + root_component );
            return root && get( root + relative_location, t->location ) && get( t->address + health, t->health );
        }

        // Unknown whenever anything is missing, so callers can refuse to act.
        play_t play_type( )
        {
            using namespace offsets;
            if ( !scenario_manager_ || ptr( scenario_manager_ + object_class ) != scenario_class_ ) return play_t::unknown;
            const auto scenario = ptr( scenario_manager_ + scenario_manager_scenario );
            std::uint8_t v = 0xFF;
            if ( !scenario || !get( scenario + scenario_play_type, v ) || v > 2 ) return play_t::unknown;
            return static_cast< play_t >( v );
        }

        // The scale the game applies to every mouse count (degrees), zoom included: the Increment of its sensitivity window.
        bool game_sens( float& yaw, float& pitch )
        {
            using namespace offsets;
            const auto world = ptr( base_ + gworld );
            const auto controller = world ? ptr( ptr( ptr( ptr( world + game_instance ) + local_players ) ) + player_controller ) : 0;
            if ( !controller || !get( controller + input_yaw_scale, yaw ) || !get( controller + input_pitch_scale, pitch ) ) return false;
            const auto fine = [ ]( float v ) { return std::isfinite( v ) && std::fabs( v ) > 0.00001f && std::fabs( v ) < 50.f; };
            return fine( yaw ) && fine( pitch );
        }

        // Slow: walks every object. Call it only while the play type is unknown.
        bool find_scenario_manager( )
        {
            using namespace offsets;
            scenario_manager_ = scenario_class_ = 0;
            const auto chunks = ptr( base_ + gobjects );
            std::int32_t count = 0;
            if ( !chunks || !get( base_ + gobjects + object_count, count ) || count <= 0 || count > 8000000 ) return false;
            std::unordered_map< std::uint64_t, bool > wanted;
            std::vector< unsigned char > items;
            for ( std::int32_t first = 0; first < count; first += 65536 )
            {
                const std::size_t n = static_cast< std::size_t >( std::min( 65536, count - first ) );
                const auto chunk = ptr( chunks + first / 65536 * 8ull );
                items.resize( n * object_item );
                if ( !chunk || !read_( chunk, items.data( ), items.size( ) ) ) continue;
                for ( std::size_t i = 0; i < n; i++ )
                {
                    std::uint64_t object = 0;
                    std::memcpy( &object, items.data( ) + i * object_item, 8 );
                    const auto cls = object ? ptr( object + object_class ) : 0;
                    if ( !cls ) continue;
                    auto it = wanted.find( cls );
                    if ( it == wanted.end( ) ) it = wanted.emplace( cls, name_of( cls ) == "ScenarioManager" ).first;
                    if ( !it->second || name_of( object ).rfind( "Default__", 0 ) == 0 ) continue;
                    if ( !ptr( object + scenario_manager_scenario ) ) continue;
                    scenario_manager_ = object;
                    scenario_class_ = cls;
                    return true;
                }
            }
            return false;
        }

    private:
        template < class T > bool get( std::uint64_t a, T& v ) { return a > 0x10000 && read_( a, &v, sizeof( T ) ); }
        std::uint64_t ptr( std::uint64_t a ) { std::uint64_t v = 0; return get( a, v ) && v > 0x10000 && v < 0x7FFFFFFFFFFF ? v : 0; }

        bool append( std::uint64_t array, std::int32_t limit, std::vector< std::uint64_t >& out )
        {
            struct { std::uint64_t data; std::int32_t count, capacity; } list{ };
            if ( !get( array, list ) || list.count < 0 || list.count > limit || list.count > list.capacity ) return false;
            const auto old = out.size( );
            out.resize( old + list.count );
            if ( !list.count || read_( list.data, out.data( ) + old, list.count * 8ull ) ) return true;
            out.resize( old );
            return false;
        }

        std::string name_of( std::uint64_t object )
        {
            std::uint32_t id = 0;
            if ( !get( object + offsets::object_name, id ) ) return { };
            if ( const auto it = names_.find( id ); it != names_.end( ) ) return it->second;
            const auto block = ptr( base_ + offsets::gnames + offsets::name_blocks + ( id >> 16 ) * 8ull );
            const auto entry = block + ( id & 0xFFFF ) * 2ull;
            std::uint16_t header = 0;
            if ( !block || !get( entry, header ) || ( header & 1 ) ) return { };
            std::string s( header >> 6, '\0' );
            if ( s.empty( ) || !read_( entry + 2, s.data( ), s.size( ) ) ) return { };
            return names_[ id ] = s;
        }

        std::string class_of( std::uint64_t object ) { const auto c = ptr( object + offsets::object_class ); return c ? name_of( c ) : std::string{ }; }

        bool is_character( std::uint64_t cls )
        {
            if ( !cls ) return false;
            if ( const auto it = kinds_.find( cls ); it != kinds_.end( ) ) return it->second;
            bool yes = false;
            auto c = cls;
            for ( int i = 0; c && i < 32 && !yes; i++, c = ptr( c + offsets::struct_super ) ) yes = name_of( c ) == "MetaCharacter";
            return kinds_[ cls ] = yes;
        }

        read_fn read_;
        std::uint64_t base_, scenario_manager_ = 0, scenario_class_ = 0, world_ = 0;
        std::unordered_map< std::uint64_t, float > max_health_;
        std::unordered_map< std::uint32_t, std::string > names_;
        std::unordered_map< std::uint64_t, bool > kinds_;
        std::vector< std::uint64_t > listed_, classes_; // the objects of the last look and the class of each one
        std::size_t turn_ = 0;
    };
}
