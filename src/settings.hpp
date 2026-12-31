#pragma once
#include <cstdlib>
#include <fstream>
#include <map>
#include <ostream>
#include <string>
#include "aim_core.hpp"
#include "replay_core.hpp"
#include "stats_core.hpp"

struct visuals_t
{
    bool fov_circle = true;
    float fov_color[ 4 ] = { 1.f, 1.f, 1.f, 0.35f };
    std::string name; // drawn over the name in the top bar of the game, only on this screen. empty = off
    float name_x = 0.f, name_y = 0.f;
};

struct settings_t
{
    bool enabled = true;
    aim::options_t options;
    visuals_t visuals;
    // Windows virtual-key codes. 0 is no key.
    int key = 'T', menu_key = 0xA3;
    int reset_key = 0; // the key that resets the run in the game, 0 = the one its own settings have
    std::string key_mode = "toggle";
    float limit = 0.f; // score that stops the scenario, 0 = none
    stats::limits_t stats; // the same for how it is played
    replay::options_t replay;
    flick::memory_t memory; // what the runs before showed of this computer
    std::string preset = "1 wall 6 targets small";
    aim::sensitivity_t sens, ratio{ 1.f, 1.f };
    float dpi = 800.f, cm = 0.f; // cm per 360 typed by hand, 0 = automatic
    bool log = true;
    float menu_x = 0.f, menu_y = 0.f;
};

inline float cm_per_turn( float degrees, float dpi ) { return 360.f / std::max( 1e-6f, std::fabs( degrees ) ) / std::max( 1.f, dpi ) * 2.54f; }
inline float degrees_per_count( float cm, float dpi ) { return 360.f / ( std::max( 0.1f, cm ) / 2.54f * std::max( 1.f, dpi ) ); }

inline constexpr const char* key_modes[ ] = { "toggle", "hold", "always" };
inline constexpr const char* preset_names[ ] = { "custom", "1 wall 6 targets small" };

// Settings of a preset. Keys, sensitivity and colours stay as they are.
inline void apply_preset( settings_t& s, const std::string& name )
{
    s.preset = name;
    if ( name != "1 wall 6 targets small" ) return;
    auto& o = s.options;
    o.fov_radius = 1500.f;
    o.aim_height = 0.f;
    o.flick = flick::params_t{ };
}

inline settings_t parse_settings( std::istream& in )
{
    std::map< std::string, std::string > v;
    const auto trim = [ ]( std::string s )
    {
        const auto a = s.find_first_not_of( " \t\r" ), b = s.find_last_not_of( " \t\r" );
        return a == std::string::npos ? std::string{ } : s.substr( a, b - a + 1 );
    };
    for ( std::string line; std::getline( in, line ); )
    {
        line = line.substr( 0, line.find( ';' ) );
        const auto e = line.find( '=' );
        if ( e != std::string::npos ) v[ trim( line.substr( 0, e ) ) ] = trim( line.substr( e + 1 ) );
    }
    const auto num = [ & ]( const char* k, float& out, float lo, float hi )
    {
        const auto it = v.find( k );
        if ( it == v.end( ) ) return;
        char* end = nullptr;
        const float f = std::strtof( it->second.c_str( ), &end );
        if ( end != it->second.c_str( ) && std::isfinite( f ) ) out = std::clamp( f, lo, hi );
    };
    const auto flag = [ & ]( const char* k, bool& out ) { float f = out; num( k, f, 0.f, 1.f ); out = f >= 0.5f; };
    settings_t s;
    auto& o = s.options;
    // Numbers now; the names of older versions still load.
    const auto code = [ & ]( const char* k, int& out, const std::map< std::string, int >& old )
    {
        const auto& t = v[ k ];
        if ( const auto it = old.find( t ); it != old.end( ) ) { out = it->second; return; }
        char* end = nullptr;
        const long n = std::strtol( t.c_str( ), &end, 10 );
        if ( end != t.c_str( ) && n >= 0 && n < 255 ) out = static_cast< int >( n );
    };
    code( "key", s.key, { { "mouse1", 0x01 }, { "mouse2", 0x02 }, { "mouse3", 0x04 }, { "mouse4", 0x05 }, { "mouse5", 0x06 }, { "shift", 0xA0 }, { "ctrl", 0xA2 }, { "alt", 0xA4 } } );
    if ( v[ "key" ] == "always" ) s.key_mode = "always";
    code( "menu_key", s.menu_key, { { "right_ctrl", 0xA3 }, { "right_shift", 0xA1 }, { "insert", 0x2D }, { "delete", 0x2E }, { "home", 0x24 } } );
    if ( !s.menu_key ) s.menu_key = 0xA3;
    code( "reset_key", s.reset_key, { } );
    for ( const char* k : key_modes ) if ( v[ "key_mode" ] == k ) s.key_mode = k;
    num( "sens_yaw", s.sens.yaw, -5.f, 5.f );
    num( "sens_pitch", s.sens.pitch, -5.f, 5.f );
    num( "sens_ratio_yaw", s.ratio.yaw, -1000.f, 1000.f );
    num( "sens_ratio_pitch", s.ratio.pitch, -1000.f, 1000.f );
    if ( std::fabs( s.ratio.yaw ) < 0.001f ) s.ratio.yaw = 1.f;
    if ( std::fabs( s.ratio.pitch ) < 0.001f ) s.ratio.pitch = 1.f;
    num( "dpi", s.dpi, 100.f, 32000.f );
    num( "cm_per_360", s.cm, 0.f, 1000.f );
    flag( "log", s.log );
    flag( "enabled", s.enabled );
    num( "fov_radius", o.fov_radius, 1.f, 5000.f );
    num( "aim_height", o.aim_height, -100.f, 100.f );
    auto& k = o.flick;
    flag( "flick_auto_click", k.auto_click );
    num( "score_goal", k.goal, 600.f, 2100.f );
    num( "flick_variety", k.variety, 1.f, 100.f );
    num( "flick_shape", k.shape, 0.f, 200.f );
    num( "flick_choice_noise", k.choice_noise, 0.f, 300.f );
    { float style = 0.f; num( "flick_style", style, 0.f, 4.f ); k.style = static_cast< int >( style ); }
    num( "score_spread", k.spread, 0.f, 60.f );
    num( "flick_click_area", k.click_area, 5.f, 100.f );
    num( "flick_misses", k.misses, 0.f, 500.f );
    num( "flick_micro", k.micro, 0.f, 300.f );
    num( "flick_wait", k.wait, 0.f, 150.f );
    num( "flick_press", k.press, 0.f, 200.f );
    num( "flick_correction", k.correction, 1.f, 80.f );
    num( "flick_size", k.size, 0.f, 10.f );
    num( "flick_flow", k.flow, 0.f, 200.f );
    num( "first_delay", k.first_delay, 0.f, 1000.f );
    num( "first_speed", k.first_speed, 40.f, 200.f );
    num( "pauses", k.pauses, 0.f, 300.f );
    for ( const char* p : preset_names ) if ( v[ "preset" ] == p ) s.preset = p;
    num( "score_limit", s.limit, 0.f, 5000.f );
    flag( "stats_limit", s.stats.on );
    // The limits of the engines before 9 were measured in another way and stopped the run the first time one was passed.
    if ( v[ "engine" ] == "9" )
    {
        flag( "stats_by_goal", s.stats.by_goal );
        num( "stats_margin", s.stats.margin, 0.f, 50.f );
        { float n = static_cast< float >( s.stats.errors ); num( "stats_errors", n, 0.f, 40.f ); s.stats.errors = static_cast< int >( n + 0.5f ); }
        num( "stats_rate", s.stats.rate, 0.f, 10.f );
        num( "stats_quickest", s.stats.quickest, 0.f, 1000.f );
        num( "stats_speed", s.stats.speed, 0.f, 300.f );
        num( "stats_click", s.stats.click, 0.f, 1000.f );
        num( "stats_exact", s.stats.exact, 0.f, 100.f );
        num( "stats_accuracy", s.stats.accuracy, 0.f, 100.f );
        num( "learned_pace", s.memory.pace, 0.85f, 1.2f );
        num( "learned_misses", s.memory.misses, 0.f, 4.f );
        { float n = 0.f; num( "learned_runs", n, 0.f, 1000000.f ); s.memory.runs = static_cast< int >( n ); }
    }
    flag( "auto_replay", s.replay.on );
    num( "replay_delay", s.replay.delay, 1.5f, 60.f );
    num( "replay_runs", s.replay.runs, 0.f, 200.f );
    num( "menu_x", s.menu_x, -20000.f, 20000.f );
    num( "menu_y", s.menu_y, -20000.f, 20000.f );
    // A file of an older engine: its aim values meant something else. Keys, sensitivity and colours stay.
    // Engines 3 and 4 had the doubt in degrees and the first flick of only one player.
    if ( const bool third = v[ "engine" ] == "3"; third || v[ "engine" ] == "4" )
    {
        k.choice_noise = std::clamp( 100.f * k.choice_noise / ( third ? 3.4f : 2.f ), 0.f, 300.f );
        if ( third || std::fabs( k.first_delay - 30.f ) < 0.5f ) k.first_delay = flick::params_t{ }.first_delay;
    }
    // Engine 5: only what nobody had moved takes the new value.
    else if ( v[ "engine" ] == "5" )
    {
        const flick::params_t fresh;
        if ( std::fabs( k.goal - 1885.f ) < 0.5f ) k.goal = fresh.goal;
        if ( std::fabs( k.spread - 3.f ) < 0.05f ) k.spread = fresh.spread;
        if ( std::fabs( k.first_delay - 190.f ) < 0.5f ) k.first_delay = fresh.first_delay;
    }
    // Engine 6: the goals around 1880 go to the new one, that lands between 1870 and 1890.
    else if ( v[ "engine" ] != "6" && v[ "engine" ] != "7" && v[ "engine" ] != "8" && v[ "engine" ] != "9" ) apply_preset( s, preset_names[ 1 ] );
    if ( v[ "engine" ] == "5" || v[ "engine" ] == "6" )
    {
        const flick::params_t fresh;
        if ( k.goal > 1840.f && k.goal < 1910.f ) k.goal = fresh.goal;
        if ( std::fabs( k.spread - 6.f ) < 0.05f ) k.spread = fresh.spread;
    }
    // Engine 7 always landed on the same score, and its style for 1880 was the careful one.
    if ( v[ "engine" ] == "7" )
    {
        if ( std::fabs( k.spread - 4.f ) < 0.05f ) k.spread = flick::params_t{ }.spread;
        if ( k.style == 3 ) k.style = 0;
    }

    // Until engine 8 the micro adjust and the click wait were on top of recordings that had not been cleaned. Now 100 % and 0 are the player as he is.
    if ( !v[ "engine" ].empty( ) && v[ "engine" ] != "9" ) { k.micro = flick::params_t{ }.micro; k.wait = flick::params_t{ }.wait; }

    auto& w = s.visuals;
    const auto color = [ & ]( const std::string& k, float* out ) { for ( int i = 0; i < 4; i++ ) num( ( k + "_" + "rgba"[ i ] ).c_str( ), out[ i ], 0.f, 1.f ); };
    flag( "fov_circle", w.fov_circle );
    color( "fov_color", w.fov_color );
    w.name = v[ "shown_name" ].substr( 0, 48 );
    num( "shown_name_x", w.name_x, -400.f, 400.f );
    num( "shown_name_y", w.name_y, -100.f, 100.f );
    return s;
}

inline void write_settings( std::ostream& out, const settings_t& s )
{
    const auto& o = s.options; const auto& w = s.visuals;
    const auto put = [ & ]( const std::string& k, const auto& v ) { out << k << " = " << v << "\n"; };
    const auto color = [ & ]( const std::string& k, const float* v ) { for ( int i = 0; i < 4; i++ ) put( k + "_" + "rgba"[ i ], v[ i ] ); };
    put( "engine", 9 ); put( "menu_x", s.menu_x ); put( "menu_y", s.menu_y );
    put( "dpi", s.dpi ); put( "cm_per_360", s.cm ); put( "log", s.log ); put( "enabled", s.enabled ); put( "key", s.key ); put( "key_mode", s.key_mode ); put( "menu_key", s.menu_key ); put( "reset_key", s.reset_key ); put( "sens_yaw", s.sens.yaw ); put( "sens_pitch", s.sens.pitch ); put( "sens_ratio_yaw", s.ratio.yaw ); put( "sens_ratio_pitch", s.ratio.pitch );
    put( "score_limit", s.limit );
    put( "stats_limit", s.stats.on ); put( "stats_by_goal", s.stats.by_goal ); put( "stats_margin", s.stats.margin ); put( "stats_errors", s.stats.errors );
    put( "stats_rate", s.stats.rate ); put( "stats_quickest", s.stats.quickest ); put( "stats_speed", s.stats.speed );
    put( "stats_click", s.stats.click ); put( "stats_exact", s.stats.exact ); put( "stats_accuracy", s.stats.accuracy );
    put( "auto_replay", s.replay.on ); put( "replay_delay", s.replay.delay ); put( "replay_runs", s.replay.runs );
    put( "learned_pace", s.memory.pace ); put( "learned_misses", s.memory.misses ); put( "learned_runs", s.memory.runs );
    put( "fov_radius", o.fov_radius ); put( "aim_height", o.aim_height );
    const auto& k = o.flick;
    put( "preset", s.preset );
    put( "flick_auto_click", k.auto_click ); put( "score_goal", k.goal ); put( "flick_variety", k.variety ); put( "flick_shape", k.shape );
    put( "flick_choice_noise", k.choice_noise ); put( "flick_style", k.style ); put( "score_spread", k.spread ); put( "flick_click_area", k.click_area ); put( "flick_misses", k.misses ); put( "flick_micro", k.micro ); put( "flick_wait", k.wait );
    put( "flick_press", k.press ); put( "flick_correction", k.correction ); put( "flick_size", k.size );
    put( "flick_flow", k.flow ); put( "first_delay", k.first_delay ); put( "first_speed", k.first_speed ); put( "pauses", k.pauses );
    put( "shown_name", w.name ); put( "shown_name_x", w.name_x ); put( "shown_name_y", w.name_y );
    put( "fov_circle", w.fov_circle );
    color( "fov_color", w.fov_color );
}
