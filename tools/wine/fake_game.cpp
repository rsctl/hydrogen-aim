// A stand-in for KovaaK's to test Hydrogen from the outside: same exe name, same places in memory, a 60 s challenge, results with a REPLAY button.
#define NOMINMAX
#define _USE_MATH_DEFINES
#include <windows.h>
#include <mmsystem.h>
#include <chrono>
#include <cmath>
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <map>
#include <random>
#include <string>
#include <vector>
#include "kvk_offsets.hpp"
using namespace kvk::offsets;
using u64 = std::uint64_t;
__attribute__(( used )) unsigned char image[ 0x6000000 ];
static u64 base;
template < class T > static void wr( u64 a, T v ) { memcpy( reinterpret_cast< void* >( a ), &v, sizeof v ); }
static u64 take( size_t n ) { return reinterpret_cast< u64 >( calloc( 1, n + 64 ) ); }
static unsigned names_at = 2; static u64 block; static std::map< std::string, unsigned > names;
static unsigned name( const std::string& s ) { if ( auto i = names.find( s ); i != names.end( ) ) return i->second; const unsigned id = names_at; names_at += ( 2 + s.size( ) + 3 ) / 2; wr< std::uint16_t >( block + id * 2, static_cast< std::uint16_t >( s.size( ) << 6 ) ); memcpy( reinterpret_cast< void* >( block + id * 2 + 2 ), s.data( ), s.size( ) ); return names[ s ] = id; }
static double clock_now( ) { static const auto t0 = std::chrono::steady_clock::now( ); return std::chrono::duration< double >( std::chrono::steady_clock::now( ) - t0 ).count( ); }
static FILE* out; static HWND wnd;
static long long mx, my; static int clicks_down, clicks_seen; static bool g_replay, in_run, results; static double results_at; static int px, py; static int resets, key_g;
static RECT button;
static LRESULT CALLBACK proc( HWND w, UINT m, WPARAM a, LPARAM b )
{
    if ( m == WM_INPUT ) { RAWINPUT in{ }; UINT n = sizeof in; if ( GetRawInputData( ( HRAWINPUT )b, RID_INPUT, &in, &n, sizeof( RAWINPUTHEADER ) ) != ( UINT )-1 && in.header.dwType == RIM_TYPEMOUSE && !( in.data.mouse.usFlags & MOUSE_MOVE_ABSOLUTE ) ) { mx += in.data.mouse.lLastX; my += in.data.mouse.lLastY; if ( in.data.mouse.usButtonFlags & RI_MOUSE_LEFT_BUTTON_DOWN ) clicks_down++; } }
    if ( m == WM_LBUTTONUP && results ) { POINT p{ ( short )LOWORD( b ), ( short )HIWORD( b ) }; fprintf( out, "%.2f click on the results at %ld %ld %s\n", clock_now( ), p.x, p.y, PtInRect( &button, p ) ? ( clock_now( ) - results_at > 1.1 ? "REPLAY" : "too soon" ) : "outside" ); fflush( out ); if ( PtInRect( &button, p ) && clock_now( ) - results_at > 1.1 ) g_replay = true; }
    if ( m == WM_KEYDOWN && a == 'G' ) key_g++;
    if ( m == WM_SETCURSOR ) { SetCursor( in_run ? nullptr : LoadCursor( nullptr, IDC_ARROW ) ); return 1; }
    if ( m == WM_ERASEBKGND ) return 1;
    if ( m == WM_DESTROY ) PostQuitMessage( 0 );
    return DefWindowProcW( w, m, a, b );
}
struct target_t { u64 actor, root; double yaw, pitch; };
int WINAPI WinMain( HINSTANCE inst, HINSTANCE, LPSTR line, int )
{
    timeBeginPeriod( 1 );
    base = reinterpret_cast< u64 >( GetModuleHandleW( nullptr ) );
    int want = atoi( line ); if ( want < 1 ) want = 3;
    const char* c2 = strchr( line, ' ' ); const double length = c2 ? atof( c2 ) : 60.0; const char* c3 = c2 ? strchr( c2 + 1, ' ' ) : nullptr; const int play = c3 ? atoi( c3 ) : 0;
    out = fopen( "C:\\k9\\fake.txt", "w" );
    image[ 1 ] = 1; // keeps the big block in the program
    // names, classes, world
    block = take( 1 << 17 ); wr< u64 >( base + gnames + name_blocks, block );
    const u64 kind = take( 0x100 ); wr< unsigned >( kind + object_name, name( "Class" ) );
    const auto cls = [ & ]( const char* n, u64 sup ) { const u64 c = take( 0x200 ); wr< u64 >( c + object_class, kind ); wr< unsigned >( c + object_name, name( n ) ); wr< u64 >( c + struct_super, sup ); return c; };
    const u64 actor_c = cls( "Actor", 0 ), meta = cls( "MetaCharacter", actor_c ), goal = cls( "BP_Target_C", meta ), rock = cls( "StaticMeshActor", actor_c ), world_c = cls( "World", 0 ), manager_c = cls( "ScenarioManager", 0 ), scen_c = cls( "Scenario", 0 );
    const u64 world = take( 0x400 ), level = take( 0x400 ), gi = take( 0x400 ), lp = take( 0x40 ), pl = take( 0x100 ), pc = take( 0x800 ), cam = take( 0x3000 ), list = take( 8 * 4096 );
    wr< u64 >( world + object_class, world_c ); wr< unsigned >( world + object_name, name( "Map" ) ); wr< u64 >( base + gworld, world ); wr< u64 >( world + persistent_level, level ); wr< u64 >( world + game_instance, gi ); wr< u64 >( gi + local_players, lp ); wr< u64 >( lp, pl ); wr< u64 >( pl + player_controller, pc ); wr< u64 >( pc + camera_manager, cam );
    const float per_count = 0.0089f; wr< float >( pc + input_yaw_scale, per_count ); wr< float >( pc + input_pitch_scale, -per_count );
    const u64 manager = take( 0x400 ), scenario = take( 0x400 ); wr< u64 >( manager + object_class, manager_c ); wr< unsigned >( manager + object_name, name( "ScenarioManager_1" ) ); wr< u64 >( manager + scenario_manager_scenario, scenario ); wr< u64 >( scenario + object_class, scen_c ); wr< unsigned char >( scenario + scenario_play_type, ( unsigned char )play );
    const u64 chunks = take( 0x100 ), items = take( 65536 * object_item ); wr< u64 >( base + gobjects, chunks ); wr< u64 >( chunks, items ); wr< int >( base + gobjects + object_count, 200 ); for ( int i = 0; i < 199; i++ ) wr< u64 >( items + i * object_item, world ); wr< u64 >( items + 199 * object_item, manager );
    std::vector< u64 > actors; for ( int i = 0; i < 400; i++ ) { const u64 a = take( 0x200 ); wr< u64 >( a + object_class, rock ); actors.push_back( a ); }
    const auto put = [ & ] { for ( size_t i = 0; i < actors.size( ); i++ ) wr< u64 >( list + 8 * i, actors[ i ] ); struct { u64 d; int n, c; } h{ list, ( int )actors.size( ), 4096 }; wr( level + level_actors, h ); };
    put( );
    std::mt19937 rng( GetTickCount( ) ); std::uniform_real_distribution< double > U( 0, 1 );
    std::vector< target_t > T;
    const double half = std::tan( 26 * M_PI / 180 ), wall = 1000.0;
    const auto spawn = [ & ] { target_t t; const double x = ( 2 * U( rng ) - 1 ) * half, y = ( 2 * U( rng ) - 1 ) * half; t.yaw = std::atan( x ) * 180 / M_PI; t.pitch = std::atan2( y, std::sqrt( 1 + x * x ) ) * 180 / M_PI; t.actor = take( 0x2000 ); t.root = take( 0x400 ); const u64 cap = take( 0x800 ); wr< u64 >( t.actor + object_class, goal ); wr< unsigned >( t.actor + object_name, name( "Target" ) ); wr< u64 >( t.actor + root_component, t.root ); wr< u64 >( t.actor + capsule, cap ); const float r = ( float )( wall * std::tan( 0.42 * M_PI / 180 ) ); wr< float >( cap + capsule_radius, r ); wr< float >( cap + capsule_half_height, r ); wr< float >( t.actor + health, 1.f ); wr< int >( t.actor + team, 1 ); wr< float >( t.root + relative_location, ( float )wall ); wr< float >( t.root + relative_location + 4, ( float )( wall * x ) ); wr< float >( t.root + relative_location + 8, ( float )( wall * y ) ); T.push_back( t ); actors.push_back( t.actor ); };
    WNDCLASSW wc{ }; wc.lpfnWndProc = proc; wc.hInstance = inst; wc.lpszClassName = L"UnrealWindow"; RegisterClassW( &wc );
    wnd = CreateWindowExW( 0, L"UnrealWindow", L"FPSAimTrainer", WS_POPUP | WS_VISIBLE, 0, 11, 1920, 1025, nullptr, nullptr, inst, nullptr );
    RAWINPUTDEVICE rd{ 1, 2, RIDEV_INPUTSINK, wnd }; RegisterRawInputDevices( &rd, 1, sizeof rd );
    SetForegroundWindow( wnd );
    { const double k = 1025 / 1080.0, cx = 960, cy = 512.5; button = { ( LONG )( cx + ( 643 - 100 ) * k ), ( LONG )( cy + ( 391 - 18 ) * k ), ( LONG )( cx + ( 643 + 100 ) * k ), ( LONG )( cy + ( 391 + 18 ) * k ) }; }
    double yaw = 0, pitch = 0, start = 0, next = clock_now( ), first_kill = 0; int kills = 0, shots = 0, runs = 0; long long lx = 0, ly = 0; float game_time = 1.f; double last = clock_now( ); double fps_t = 0; int fps_n = 0; double first_move = 0;
    const auto begin = [ & ]( const char* why ) { for ( auto& t : T ) actors.erase( std::remove( actors.begin( ), actors.end( ), t.actor ), actors.end( ) ); T.clear( ); for ( int i = 0; i < 6; i++ ) spawn( ); put( ); yaw = 20 * ( U( rng ) - .5 ); pitch = 10 * ( U( rng ) - .5 ); kills = shots = 0; first_kill = first_move = 0; start = clock_now( ); if ( !in_run ) ShowCursor( FALSE ); in_run = true; { RECT q{ 950, 530, 970, 550 }; SetCursorPos( 960, 540 ); ClipCursor( &q ); } results = false; g_replay = false; lx = mx; ly = my; clicks_seen = clicks_down; SetCursor( nullptr ); fprintf( out, "%.2f run %d begins (%s)\n", start, runs + 1, why ); fflush( out ); };
    const auto paint = [ & ] { HDC d = GetDC( wnd ); RECT r; GetClientRect( wnd, &r ); HBRUSH a = CreateSolidBrush( results ? RGB( 46, 43, 49 ) : RGB( 158, 157, 160 ) ); FillRect( d, &r, a ); DeleteObject( a ); if ( results ) { HBRUSH g = CreateSolidBrush( clock_now( ) - results_at > 1.1 ? RGB( 78, 169, 94 ) : RGB( 59, 93, 68 ) ); FillRect( d, &button, g ); DeleteObject( g ); SetBkMode( d, TRANSPARENT ); SetTextColor( d, RGB( 232, 255, 240 ) ); DrawTextW( d, L"REPLAY", -1, &button, DT_CENTER | DT_VCENTER | DT_SINGLELINE ); } ReleaseDC( wnd, d ); };
    begin( "first" ); paint( );
    bool green = false; double over_at = 0;
    while ( true )
    {
        for ( MSG m; PeekMessageW( &m, nullptr, 0, 0, PM_REMOVE ); ) { if ( m.message == WM_QUIT ) return 0; TranslateMessage( &m ); DispatchMessageW( &m ); }
        const double now = clock_now( );
        if ( now < next ) { if ( next - now > 0.0015 ) Sleep( 1 ); continue; }
        next = std::max( next + 1.0 / 235, now );
        game_time += ( float )( now - last ); last = now;
        if ( key_g ) { key_g = 0; resets++; fprintf( out, "%.2f reset key at %.1f s, %d/%d\n", now, now - start, kills, shots ); runs++; begin( "reset key" ); }
        if ( in_run )
        {
            if ( GetForegroundWindow( ) == wnd ) { POINT q; GetCursorPos( &q ); if ( abs( q.x - 960 ) > 60 || abs( q.y - 540 ) > 60 ) SetCursorPos( 960, 540 ); }
            const long long x = mx, y = my; if ( ( x != lx || y != ly ) && !first_move ) first_move = now - start; yaw += ( x - lx ) * per_count; pitch = std::clamp( pitch - ( y - ly ) * per_count, -89.0, 89.0 ); lx = x; ly = y;
            while ( clicks_seen < clicks_down )
            {
                clicks_seen++; if ( over_at ) break; shots++; int best = -1; double bd = 0.42;
                for ( size_t i = 0; i < T.size( ); i++ ) { const double r = M_PI / 180, c = std::cos( pitch * r ) * std::cos( T[ i ].pitch * r ) * std::cos( ( yaw - T[ i ].yaw ) * r ) + std::sin( pitch * r ) * std::sin( T[ i ].pitch * r ), d = std::acos( std::clamp( c, -1.0, 1.0 ) ) / r; if ( d < bd ) { bd = d; best = ( int )i; } }
                if ( best >= 0 ) { if ( !kills++ ) first_kill = now - start; actors.erase( std::find( actors.begin( ), actors.end( ), T[ best ].actor ) ); T.erase( T.begin( ) + best ); spawn( ); put( ); }
            }
            if ( now - start > length && !over_at ) { over_at = now; for ( auto& t : T ) actors.erase( std::remove( actors.begin( ), actors.end( ), t.actor ), actors.end( ) ); T.clear( ); put( ); runs++; fprintf( out, "%.2f run %d ends: %d/%d score %.1f, first move %.2f, first kill %.2f, %.0f fps\n", now, runs, kills, shots, shots ? 10.0 * kills * kills / shots : 0.0, first_move, first_kill, fps_n / std::max( 1e-3, now - fps_t ) ); fflush( out ); }
            if ( over_at && now - over_at > 0.8 ) { over_at = 0; in_run = false; results = true; results_at = now; green = false; ClipCursor( nullptr ); ShowCursor( TRUE ); SetCursor( LoadCursor( nullptr, IDC_ARROW ) ); SetCursorPos( 700, 500 ); paint( ); if ( runs >= want ) { fprintf( out, "%.2f done, resets %d\n", now, resets ); fflush( out ); } }
        }
        else if ( results ) { if ( !green && now - results_at > 1.12 ) { green = true; paint( ); } if ( g_replay ) begin( "replay" ), paint( ); }
        { static double painted = 0; if ( now - painted > 0.25 ) { painted = now; paint( ); } }
        if ( !fps_t || now - fps_t > 5 ) { fps_t = now; fps_n = 0; } fps_n++;
        struct { float time; float pad[ 3 ]; float x, y, z, p, yw, r, fov; } view{ game_time, { }, 0, 0, 0, ( float )pitch, ( float )std::remainder( yaw, 360.0 ), 0, 103.f };
        memcpy( reinterpret_cast< void* >( cam + camera_cache ), &view, sizeof view );
    }
}
