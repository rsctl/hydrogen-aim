#define NOMINMAX
#include <windows.h>
#include <tlhelp32.h>
#include <mmsystem.h>
#include <chrono>
#include <atomic>
#include <cstdio>
#include <d3d11.h>
#include <dwmapi.h>
#include <filesystem>
#include <mutex>
#include <sstream>
#include <thread>
#include <shellapi.h>
#include "home_folder.hpp"
#include "browser_mode.hpp"
#include "menu.hpp"
#include "sens_core.hpp"
#include "run_core.hpp"
#include "game_keys.hpp"
#include "imgui/imgui_impl_dx11.h"
#include "imgui/imgui_impl_win32.h"
#ifdef IMGUI_ENABLE_FREETYPE
#include "imgui/imgui_freetype.h"
#endif

// External: a separate process with its own window. It opens the game with read access only,
// injects nothing and writes nothing. The mouse moves through Windows.
using kvk::play_t;
using clock_type = std::chrono::steady_clock;

static float seconds( clock_type::time_point a, clock_type::time_point b ) { return std::chrono::duration< float >( b - a ).count( ); }

static DWORD find_process( const wchar_t* name )
{
    DWORD id = 0;
    HANDLE s = CreateToolhelp32Snapshot( TH32CS_SNAPPROCESS, 0 );
    if ( s == INVALID_HANDLE_VALUE ) return 0;
    PROCESSENTRY32W e{ }; e.dwSize = sizeof( e );
    for ( BOOL ok = Process32FirstW( s, &e ); ok && !id; ok = Process32NextW( s, &e ) ) if ( !_wcsicmp( e.szExeFile, name ) ) id = e.th32ProcessID;
    CloseHandle( s );
    return id;
}

static std::uint64_t find_base( DWORD id, const wchar_t* name )
{
    std::uint64_t base = 0;
    HANDLE s = CreateToolhelp32Snapshot( TH32CS_SNAPMODULE, id );
    if ( s == INVALID_HANDLE_VALUE ) return 0;
    MODULEENTRY32W e{ }; e.dwSize = sizeof( e );
    for ( BOOL ok = Module32FirstW( s, &e ); ok && !base; ok = Module32NextW( s, &e ) ) if ( !_wcsicmp( e.szModule, name ) ) base = reinterpret_cast< std::uint64_t >( e.modBaseAddr );
    CloseHandle( s );
    return base;
}

static int stop( const char* why ) { MessageBoxA( nullptr, why, "Hydrogen", MB_OK | MB_ICONINFORMATION ); return 1; }

static void move_mouse( int x, int y )
{
    if ( !x && !y ) return;
    INPUT i{ }; i.type = INPUT_MOUSE; i.mi.dx = x; i.mi.dy = y; i.mi.dwFlags = MOUSEEVENTF_MOVE;
    SendInput( 1, &i, sizeof( i ) );
}

// The pointer of the menus, in pixels of the whole desktop.
static void place_pointer( float x, float y )
{
    const float left = static_cast< float >( GetSystemMetrics( SM_XVIRTUALSCREEN ) ), top = static_cast< float >( GetSystemMetrics( SM_YVIRTUALSCREEN ) );
    const float wide = static_cast< float >( std::max( 2, GetSystemMetrics( SM_CXVIRTUALSCREEN ) ) ), high = static_cast< float >( std::max( 2, GetSystemMetrics( SM_CYVIRTUALSCREEN ) ) );
    INPUT i{ }; i.type = INPUT_MOUSE; i.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
    i.mi.dx = static_cast< LONG >( ( x - left ) * 65535.f / ( wide - 1.f ) + 0.5f ); i.mi.dy = static_cast< LONG >( ( y - top ) * 65535.f / ( high - 1.f ) + 0.5f );
    SendInput( 1, &i, sizeof( i ) );
}

static void send_key( WORD vk, bool press )
{
    INPUT i{ }; i.type = INPUT_KEYBOARD; i.ki.wVk = vk; i.ki.wScan = static_cast< WORD >( MapVirtualKeyW( vk, MAPVK_VK_TO_VSC ) ); i.ki.dwFlags = press ? 0 : KEYEVENTF_KEYUP;
    SendInput( 1, &i, sizeof( i ) );
}

static int read_game_reset( )
{
    std::wstring v( 1024, L'\0' );
    v.resize( std::min< DWORD >( GetEnvironmentVariableW( L"LOCALAPPDATA", v.data( ), static_cast< DWORD >( v.size( ) ) ), 1023 ) );
    if ( v.empty( ) ) return 0;
    std::ifstream in( std::filesystem::path( v ) / L"FPSAimTrainer" / L"Saved" / L"Config" / L"WindowsNoEditor" / L"Input.ini", std::ios::binary );
    return in ? game_keys::reset( in ) : 0;
}

static bool down( int vk ) { return ( GetAsyncKeyState( vk ) & 0x8000 ) != 0; }

// The fire button of Trained AI Flicking: pressed through Windows, released after its hold time.
struct button_t
{
    bool held = false;
    clock_type::time_point until;
    void send( DWORD flag ) { INPUT i{ }; i.type = INPUT_MOUSE; i.mi.dwFlags = flag; SendInput( 1, &i, sizeof( i ) ); }
    void press( float hold, clock_type::time_point now )
    {
        if ( held ) return;
        send( MOUSEEVENTF_LEFTDOWN ); held = true;
        until = now + std::chrono::microseconds( static_cast< long long >( std::max( 0.005f, hold ) * 1e6f ) );
    }
    void update( clock_type::time_point now ) { if ( held && now >= until ) release( ); }
    void release( ) { if ( held ) { send( MOUSEEVENTF_LEFTUP ); held = false; } }
};


// The part of the results where the REPLAY button is, seen as it is on the screen. Only looked at while auto replay is about to press it.
static replay::spot_t find_replay( HWND game )
{
    RECT r{ };
    POINT p{ };
    if ( !game || !GetClientRect( game, &r ) || !ClientToScreen( game, &p ) || r.bottom < 200 ) return { };
    const float k = r.bottom / 1080.f, cx = p.x + r.right * 0.5f, cy = p.y + r.bottom * 0.5f;
    // First where it always is; if the results of another version are drawn in another way, in the whole lower right part.
    for ( const float more : { 1.f, 3.2f } )
    {
        const float w = 0.62f * replay::button_width * more, h = 1.4f * replay::button_height * more;
        const int left = static_cast< int >( cx + ( replay::place_x - w ) * k ), top = static_cast< int >( cy + ( replay::place_y - h ) * k );
        const int wide = std::max( 8, static_cast< int >( 2.f * w * k ) ), high = std::max( 8, static_cast< int >( 2.f * h * k ) );
        HDC screen = GetDC( nullptr ), memory = CreateCompatibleDC( screen );
        BITMAPINFO info{ };
        info.bmiHeader.biSize = sizeof( BITMAPINFOHEADER ); info.bmiHeader.biWidth = wide; info.bmiHeader.biHeight = -high; info.bmiHeader.biPlanes = 1; info.bmiHeader.biBitCount = 32;
        void* bits = nullptr;
        HBITMAP map = CreateDIBSection( screen, &info, DIB_RGB_COLORS, &bits, nullptr, 0 );
        replay::spot_t s;
        if ( map && bits )
        {
            const auto old = SelectObject( memory, map );
            if ( BitBlt( memory, 0, 0, wide, high, screen, left, top, SRCCOPY ) ) { GdiFlush( ); s = replay::find( static_cast< const std::uint8_t* >( bits ), wide, high, k ); }
            SelectObject( memory, old );
        }
        if ( map ) DeleteObject( map );
        DeleteDC( memory );
        ReleaseDC( nullptr, screen );
        if ( s.found ) { s.x += left; s.y += top; return s; }
    }
    return { };
}

static HWND game_in_front( DWORD id )
{
    HWND w = GetForegroundWindow( );
    DWORD owner = 0;
    GetWindowThreadProcessId( w, &owner );
    return owner == id ? w : nullptr;
}

// The game hides the cursor while it is steering the camera. The menu must ignore it then.
static bool cursor_visible( )
{
    CURSORINFO c{ }; c.cbSize = sizeof( c );
    return GetCursorInfo( &c ) && ( c.flags & CURSOR_SHOWING ) && c.hCursor;
}

struct shared_t
{
    std::mutex lock;
    settings_t settings;
    status_t status;
    std::atomic< bool > running{ true }, binding{ false };
    std::atomic< float > width{ 1920.f };
    std::atomic< long long > mouse_x{ 0 }, mouse_y{ 0 }, clicks{ 0 };
    std::atomic< DWORD > mouse_thread{ 0 };
    std::atomic< bool > menu_open{ true };
};

// Totals of what the mouse reports, before Windows changes it. Listening only: nothing is blocked or altered.
static shared_t* mouse_target = nullptr;

static LRESULT CALLBACK mouse_proc( HWND w, UINT m, WPARAM a, LPARAM b )
{
    if ( m == WM_INPUT )
    {
        RAWINPUT in{ };
        UINT size = sizeof( in );
        if ( GetRawInputData( reinterpret_cast< HRAWINPUT >( b ), RID_INPUT, &in, &size, sizeof( RAWINPUTHEADER ) ) != static_cast< UINT >( -1 )
            && in.header.dwType == RIM_TYPEMOUSE && !( in.data.mouse.usFlags & MOUSE_MOVE_ABSOLUTE ) )
        {
            mouse_target->mouse_x += in.data.mouse.lLastX;
            mouse_target->mouse_y += in.data.mouse.lLastY;
            if ( in.data.mouse.usButtonFlags & RI_MOUSE_LEFT_BUTTON_DOWN ) mouse_target->clicks++;
        }
    }
    return DefWindowProcW( w, m, a, b );
}

static void listen_mouse( shared_t& shared )
{
    mouse_target = &shared;
    WNDCLASSEXW c{ }; c.cbSize = sizeof( c );
    c.lpfnWndProc = mouse_proc; c.hInstance = GetModuleHandleW( nullptr ); c.lpszClassName = L"LogicMouse";
    RegisterClassExW( &c );
    HWND w = CreateWindowExW( 0, c.lpszClassName, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr, c.hInstance, nullptr );
    const RAWINPUTDEVICE device{ 1, 2, RIDEV_INPUTSINK, w };
    RegisterRawInputDevices( &device, 1, sizeof( device ) );
    MSG m;
    PeekMessageW( &m, nullptr, 0, 0, PM_NOREMOVE );
    shared.mouse_thread = GetCurrentThreadId( );
    while ( shared.running && GetMessageW( &m, nullptr, 0, 0 ) > 0 ) DispatchMessageW( &m );
    DestroyWindow( w );
}

struct scan_t
{
    std::mutex lock;
    kvk::frame_t frame;
    std::atomic< int > number{ 0 }, again{ 0 };
    std::atomic< bool > fast{ false };
};

// Looking through every object of the game takes some milliseconds, so it has its own thread and never holds up the mouse.
static void scan_targets( shared_t& shared, scan_t& scan, kvk::reader_t::read_fn read, std::uint64_t base )
{
    SetThreadPriority( GetCurrentThread( ), THREAD_PRIORITY_BELOW_NORMAL );
    kvk::reader_t reader( read, base );
    int again = 0;
    ULONGLONG looked = 0;
    while ( shared.running )
    {
        if ( const ULONGLONG now = GetTickCount64( ); !looked || now - looked > 1000 ) { looked = now; }
        if ( const int now = scan.again; now != again ) { again = now; reader.forget( ); }
        auto f = reader.frame( );
        { std::lock_guard g( scan.lock ); scan.frame = std::move( f ); }
        scan.number++;
        Sleep( scan.fast ? 8 : 80 );
    }
}

// Windows may slow down the timers of a program whose window is not in front. This one has to keep the pace of a real mouse.
struct pace_t
{
    HANDLE timer = nullptr;
    pace_t( )
    {
        timeBeginPeriod( 1 );
        // Only the hand goes first. The rest of the program stays under the game and the recorder, so it never takes frames from them.
        SetPriorityClass( GetCurrentProcess( ), ABOVE_NORMAL_PRIORITY_CLASS );
        SetThreadPriority( GetCurrentThread( ), THREAD_PRIORITY_TIME_CRITICAL );
        struct { ULONG version, control, state; } calm{ 1, 0x1 | 0x4, 0 }; // execution speed and timer resolution: never throttled
        using set_fn = BOOL( WINAPI* )( HANDLE, int, LPVOID, DWORD );
        if ( const auto set = reinterpret_cast< set_fn >( reinterpret_cast< void* >( GetProcAddress( GetModuleHandleW( L"kernel32.dll" ), "SetProcessInformation" ) ) ) ) set( GetCurrentProcess( ), 4, &calm, sizeof( calm ) );
        timer = CreateWaitableTimerExW( nullptr, nullptr, 0x2, TIMER_ALL_ACCESS );
        if ( !timer ) timer = CreateWaitableTimerW( nullptr, FALSE, nullptr );
    }
    ~pace_t( ) { if ( timer ) CloseHandle( timer ); timeEndPeriod( 1 ); }
    void wait( double seconds )
    {
        if ( seconds <= 0.0 ) return;
        LARGE_INTEGER due; due.QuadPart = -static_cast< LONGLONG >( seconds * 1e7 );
        if ( !timer || !SetWaitableTimer( timer, &due, 0, nullptr, nullptr, FALSE ) || WaitForSingleObject( timer, 50 ) != WAIT_OBJECT_0 ) Sleep( 1 );
    }
};

static void assist( shared_t& shared, scan_t& scan, kvk::reader_t::read_fn read, std::uint64_t base, HANDLE process, DWORD id, std::filesystem::path log_file )
{
    kvk::reader_t reader( read, base );
    kvk::frame_t f;
    aim::aimer_t aimer;
    aim::learner_t learner;
    aim::first_check_t first;
    aim::snap_t snap;
    run::tracker_t run;
    stats::monitor_t monitor;
    replay::loop_t again;
    double run_at = 0.0;
    bool pointer = false, limited = false, resume = false;
    double reset_up = 0.0, last_keys = -99.0;
    int reset_sent = 0, game_reset = 0;
    settings_t settings;
    { std::lock_guard g( shared.lock ); settings = shared.settings; }
    aimer.remember( settings.memory );
    aim::sensitivity_t sens = settings.sens, ratio = settings.ratio;
    bool from_game = false, had_game = false, toggled = false, key_was = false, front = false;
    float last_time = -1.f, gy = 0.f, gp = 0.f, width = 1920.f;
    const auto start = clock_type::now( );
    const auto clock = [ start ] { return std::chrono::duration< double >( clock_type::now( ) - start ).count( ); };
    double last_slow = -1.0, last_find = -9.0, last_frame = 0.0, frame_time = 1.0 / 200.0, last_status = 0.0, next = 0.0;
    std::uint64_t last_scenario = 0, last_world = 0;
    int changes = 0, number = 0, loops = 0;
    float rate = 0.f;
    auto mode = play_t::unknown;
    const char* message = nullptr;
    button_t button;
    std::ofstream log;
    int log_lines = 0, sent_x = 0, sent_y = 0;
    float shot = 0.f;
    pace_t pace;
    // A reading that fails for an instant is not the end of anything: the hand goes on with what was last known.
    double mode_at = -9.0, front_at = -9.0, good_at = -9.0;
    bool was_active = false, trusted = false;
    float trusted_yaw = 0.f;
    int why = 0; // for the log: what stopped the hand since the last line
    // The time of every frame of the game while it is played, in ms: the usual one and the slow ones.
    std::vector< float > frames, sorted;
    double last_frames = 0.0;
    float usual_frame = 0.f, slow_frame = 0.f;
    // One line for every run, with what was measured and why it was stopped.
    const auto save_run = [ & ]( const char* reason )
    {
        const auto& r = run.score( ); const auto& l = monitor.live( );
        if ( !settings.log || l.flicks < 10 ) return;
        const auto file = log_file.parent_path( ) / "kvk_runs.csv";
        std::error_code e;
        const auto plain = [ ]( std::string s ) { std::replace( s.begin( ), s.end( ), ',', ';' ); return s; };
        const bool fresh = !std::filesystem::exists( file, e );
        std::ofstream out( file, std::ios::app );
        if ( fresh ) out << "goal,score,kills,shots,seconds,ms_per_target,best_kills_per_second,quickest_ms,flick_speed,first_stop_ms,click_time_ms,exact_stops,moves_per_flick,errors,last_error,frame_ms,slow_frame_ms,stopped\n";
        out << settings.options.flick.goal << ',' << r.score( ) << ',' << r.kills << ',' << r.shots << ',' << l.seconds << ',' << l.gap << ',' << l.best_rate << ',' << l.quickest << ',' << l.speed << ',' << l.stop << ',' << l.click << ',' << l.exact << ',' << l.moves << ',' << l.errors << ',' << plain( l.last ) << ',' << usual_frame << ',' << slow_frame << ',' << plain( reason ? reason : "" ) << '\n';
    };
    const auto let_go = [ & ]( int reason ) { if ( aimer.locked( ) ) why |= reason; aimer.release( ); };

    while ( shared.running && WaitForSingleObject( process, 0 ) != WAIT_OBJECT_0 )
    {
        const double now = clock( );
        const auto stamp = clock_type::now( );

        // What changes slowly is read a hundred times per second, not a thousand.
        if ( now - last_slow > 0.01 )
        {
            last_slow = now;
            { std::lock_guard g( shared.lock ); settings = shared.settings; }
            width = shared.width;
            {
                // Windows can say for an instant that no window is in front.
                const HWND w = game_in_front( id );
                if ( w ) front_at = now;
                front = w || now - front_at < ( GetForegroundWindow( ) ? 0.03 : 0.2 );
            }
            pointer = cursor_visible( );
            // The player can change it in the game at any moment.
            if ( !limited && now - last_keys > 5.0 && !aimer.locked( ) ) { last_keys = now; game_reset = read_game_reset( ); }
            if ( const auto m = reader.play_type( ); m != play_t::unknown ) { mode = m; mode_at = now; }
            else if ( now - mode_at > 0.3 ) mode = play_t::unknown;
            if ( mode == play_t::unknown && now - last_find > 2.0 ) { reader.find_scenario_manager( ); mode = reader.play_type( ); last_find = clock( ); mode_at = last_find; }

            // Straight from the game: the scale it applies to every mouse count, so a change in its settings or the zoom shows at once.
            had_game = from_game;
            from_game = reader.game_sens( gy, gp );
            // Right turns the yaw up; down on the mouse (positive counts) turns the pitch down. Play corrects the sign if Invert Mouse is on.
            if ( from_game ) { gy = std::fabs( gy ); gp = -std::fabs( gp ); sens = { gy * ratio.yaw, gp * ratio.pitch }; }
            if ( settings.cm > 0.f )
            {
                const float d = degrees_per_count( settings.cm, settings.dpi );
                sens = { std::copysign( d, ratio.yaw ), std::copysign( d, -ratio.pitch ) };
            }
            if ( from_game && !had_game ) message = "Sensitivity read from the game.";

            // A new scenario: forget the old targets and detect again at once.
            const auto scenario = reader.scenario( );
            if ( scenario != last_scenario || f.world != last_world )
            {
                last_scenario = scenario;
                last_world = f.world;
                scan.again++;
                run.change( );
                f.targets.clear( );
                changes++;
            }
        }

        run.tick( front, pointer, shared.clicks, now );
        // The scenario is over: the key is off again, and on the next one it has to be pressed. With auto replay the program goes on by itself.
        if ( run.take_end( ) )
        {
            const bool mine = settings.enabled && ( settings.key_mode == "always" || toggled );
            toggled = false; let_go( 1 ); button.release( );
            monitor.finish( run.score( ).kills, run.score( ).shots );
            if ( !limited )
            {
                save_run( nullptr );
                aimer.end_run( );
                // Only after a whole challenge: the results have the button.
                if ( mine && settings.key_mode != "hold" && mode == play_t::challenge && now - run_at > 56.0 )
                {
                    if ( !again.ended( settings.replay, now ) && settings.replay.on ) message = "Auto replay: all the runs are done.";
                }
                else again.cancel( );
            }
            // Stopped by a limit, but the reset key did nothing and the run went on to its end: there is a button after all.
            else if ( resume && run.score( ).over ) { again.ended( settings.replay, now ); message = "Auto replay: the reset key of settings did not start the run again."; }
        }
        if ( run.take_start( ) )
        {
            aimer.new_run( ); monitor.new_run( ); limited = false; run_at = now;
            if ( resume || again.state( ) == replay::state_t::begin ) { toggled = settings.key_mode == "toggle"; resume = false; }
            again.began( );
        }

        // Over the limit: the scenario is stopped with the reset key of the game, once, and nothing moves again until a new run begins.
        // The score is one limit; how the run is being played, measured from the game itself, is the other.
        const char* over = nullptr;
        if ( !limited && settings.enabled && front && !pointer && !run.score( ).over )
        {
            if ( settings.limit >= 1.f && run.score( ).score( ) > settings.limit ) over = "score";
            else over = monitor.check( settings.stats, stats::expect( settings.options.flick.goal ), run.score( ).kills, run.score( ).shots, now );
        }
        if ( over )
        {
            save_run( over );
            limited = true;
            // The game starts the run again by itself. With auto replay the flicking goes on with it.
            resume = toggled && again.stopped( settings.replay, now );
            if ( toggled && settings.replay.on && !resume ) message = "Auto replay: too many runs in a row were stopped by a limit.";
            toggled = false;
            aimer.release( );
            button.release( );
            reset_sent = settings.reset_key ? settings.reset_key : game_reset ? game_reset : default_reset;
            send_key( static_cast< WORD >( reset_sent ), true );
            reset_up = now + 0.06;
        }
        if ( reset_up > 0.0 && now > reset_up ) { send_key( static_cast< WORD >( reset_sent ), false ); reset_up = 0.0; }

        // Hold, toggle or always, like Logic. A key being bound in the menu does nothing here.
        const bool pressed = settings.key && down( settings.key ) && !shared.binding;
        if ( settings.key_mode != "toggle" ) toggled = false;
        else if ( pressed && !key_was && front )
        {
            // Pressed while auto replay is waiting or on its way: he wants to stop, not to begin.
            if ( again.busy( ) || resume ) { toggled = resume = false; message = "Auto replay stopped with the key."; } else toggled = !toggled;
            again.cancel( );
        }
        key_was = pressed;
        if ( again.busy( ) && !( settings.replay.on && settings.enabled ) ) { again.cancel( ); resume = false; }
        if ( again.busy( ) )
        {
            POINT at{ };
            GetCursorPos( &at );
            const auto o = again.tick( { front, pointer, shared.menu_open, static_cast< float >( at.x ), static_cast< float >( at.y ) }, now );
            if ( o.look ) again.saw( find_replay( game_in_front( id ) ), clock( ) );
            if ( o.move ) place_pointer( o.x, o.y );
            if ( o.down ) button.send( MOUSEEVENTF_LEFTDOWN );
            if ( o.up ) button.send( MOUSEEVENTF_LEFTUP );
            if ( o.key ) { reset_sent = settings.reset_key ? settings.reset_key : game_reset ? game_reset : default_reset; send_key( static_cast< WORD >( reset_sent ), true ); reset_up = now + 0.06; }
            if ( o.resume ) resume = true;
            if ( o.message ) { message = o.message; resume = false; }
        }
        // With the results still there nothing moves; the first target of the new run is waited for with the flicking already on.
        if ( resume && settings.key_mode == "toggle" && front && !pointer && !limited ) { toggled = true; resume = false; }
        const bool wanted = settings.key_mode == "always" || ( settings.key_mode == "toggle" ? toggled : pressed );
        const bool active = settings.enabled && front && mode != play_t::unknown && sens.ready( ) && wanted && !limited && f.error.empty( );
        scan.fast = front && mode != play_t::unknown;
        if ( !active ) { if ( was_active ) monitor.pause( ); if ( was_active ) let_go( !front ? 2 : mode == play_t::unknown ? 4 : !f.error.empty( ) ? 8 : 16 ); else aimer.release( ); button.release( ); }
        was_active = active;
        button.update( stamp );

        if ( const int n = scan.number; n != number )
        {
            number = n;
            const auto camera = f.camera;
            kvk::frame_t fresh;
            { std::lock_guard g( scan.lock ); fresh = scan.frame; }
            // The list of objects of the game changes with every kill and can be caught half written. The next look, 8 ms later, is good.
            if ( fresh.error.empty( ) ) good_at = now; else if ( f.error.empty( ) && !f.targets.empty( ) && now - good_at < 0.25 ) fresh.error = "skip";
            if ( fresh.error != "skip" )
            {
                f = std::move( fresh );
                if ( f.error.empty( ) && camera.fov > 1.f ) f.camera = camera;
            }
        }

        const bool learning = front && mode != play_t::unknown && f.error.empty( );
        if ( !learning ) { learner.reset( ); first.reset( ); }
        float time = 0.f;
        if ( f.error.empty( ) && f.manager && reader.camera_time( f, time ) && time != last_time )
        {
            const float tick = time - last_time;
            last_time = time;
            const double took = now - last_frame;
            last_frame = now;
            if ( took < 0.1 ) frame_time += ( took - frame_time ) * 0.05;
            if ( was_active && tick > 0.f && tick < 0.5f ) { if ( frames.size( ) < 2000 ) frames.push_back( tick * 1000.f ); else frames[ static_cast< std::size_t >( number ) * 7919u % 2000 ] = tick * 1000.f; }
            const bool seen = reader.refresh( f, nullptr );
            if ( learning )
            {
                const double x = static_cast< double >( shared.mouse_x ), y = static_cast< double >( shared.mouse_y );
                const bool was_ready = sens.ready( );
                // Without the game value it is measured from play. With it, play only checks it and keeps a correction if they differ.
                auto check = sens;
                // Once play has confirmed the value it is not doubted again from a few frames: a stutter of the game looks like a wrong one.
                if ( learner.sure( ) && !trusted ) { trusted = true; trusted_yaw = gy; }
                if ( trusted && std::fabs( gy - trusted_yaw ) > 0.01f * std::fabs( trusted_yaw ) ) trusted = false;
                if ( !seen ) first.reset( );
                else if ( snap.see( x, y, f.camera, sens ) )
                {
                    learner.drop( ); first.reset( );
                    // The game only turns the camera by itself when a run begins. Later on it is a stutter, and the hand goes on.
                    if ( run.score( ).over || !run.score( ).shots ) let_go( 32 );
                }
                else
                {
                    if ( from_game && settings.cm <= 0.f && !learner.sure( ) && !trusted )
                        if ( const float k = first.add( x, y, f.camera, sens ); k > 0.f )
                        {
                            ratio = { std::clamp( ratio.yaw * k, -1000.f, 1000.f ), std::clamp( ratio.pitch * k, -1000.f, 1000.f ) };
                            check = sens = { gy * ratio.yaw, gp * ratio.pitch };
                            let_go( 64 );
                        }
                    if ( learner.add( x, y, f.camera, check ) && check.ready( ) && settings.cm <= 0.f )
                    {
                        if ( !from_game ) { sens = check; message = was_ready ? "Sensitivity updated." : "Sensitivity measured. Ready."; }
                        else
                        {
                            const float ry = check.yaw / gy, rp = check.pitch / gp;
                            const auto fine = [ ]( float r ) { return std::fabs( r ) > 0.001f && std::fabs( r ) < 1000.f; };
                            if ( fine( ry ) && fine( rp ) ) { ratio = { ry, rp }; sens = check; message = "Sensitivity read from the game, corrected from play."; }
                        }
                    }
                }
            }
            if ( seen && learning )
            {
                std::erase_if( f.targets, [ & ]( kvk::target_t& t ) { return !reader.refresh( f, &t ); } );
                const double late = std::clamp( learner.delay( ) * frame_time, 0.002, 0.08 );
                run.see( aimer.watch( settings.options, f, now ), now );
                aimer.lead( static_cast< float >( std::clamp( 2000.0 * frame_time, 2.0, 18.0 ) ) );
                if ( active ) { aimer.see( settings.options, f, width, now, late ); monitor.see( aimer.seen( ), aimer.targets( ), now ); }
                if ( active && settings.log && log_lines < 400000 )
                {
                    if ( !log_lines++ ) { log.open( log_file ); log << "version,4\ntime,game_time,cam_yaw,cam_pitch,fov,mouse_x,mouse_y,sent_x,sent_y,shot,target,plan_yaw,plan_pitch,seen_yaw,seen_pitch,state,sens_yaw,sens_pitch,game_yaw,game_pitch,late,size,targets,goal,tempo,moves,stopped,lost_clicks,frame_ms\n"; }
                    const auto q = aimer.planned( ), c = aimer.camera( );
                    log << now << ',' << time << ',' << f.camera.yaw << ',' << f.camera.pitch << ',' << f.camera.fov << ',' << shared.mouse_x << ',' << shared.mouse_y << ',' << sent_x << ',' << sent_y << ',' << shot << ',' << aimer.locked( ) << ',' << q.x << ',' << q.y << ',' << c.x << ',' << c.y << ',' << aimer.state( ) << ',' << sens.yaw << ',' << sens.pitch << ',' << gy << ',' << gp << ',' << late << ',' << aimer.size_read( ) << ',' << f.targets.size( ) << ',' << settings.options.flick.goal << ',' << aimer.report( ).tempo << ',' << rate << ',' << why << ',' << aimer.report( ).lost << ',' << took * 1000.0 << '\n';
                    sent_x = sent_y = 0; shot = 0.f; why = 0;
                }
            }
        }

        // The hand moves every millisecond, between the frames of the game too.
        if ( active )
        {
            int x = 0, y = 0;
            float hold = 0.f;
            // The results are on screen: the hand ends the way it had begun and stops, without another shot or another target.
            auto options = settings.options;
            options.flick.closing = pointer && run.steered( );
            options.flick.cap = settings.limit;
            aimer.tick( options, sens, x, y, hold, clock( ) );
            move_mouse( x, y );
            sent_x += x; sent_y += y;
            if ( hold > 0.f ) { button.release( ); button.press( hold, clock_type::now( ) ); shot = hold; }
        }
        loops++;

        if ( now - last_frames > 0.5 && frames.size( ) > 200 )
        {
            last_frames = now;
            sorted = frames;
            const auto middle = sorted.begin( ) + sorted.size( ) / 2, slow = sorted.begin( ) + sorted.size( ) * 99 / 100;
            std::nth_element( sorted.begin( ), middle, sorted.end( ) ); usual_frame = *middle;
            std::nth_element( sorted.begin( ), slow, sorted.end( ) ); slow_frame = *slow;
        }
        if ( now - last_status > 0.05 )
        {
            rate += ( static_cast< float >( loops / ( now - last_status ) ) - rate ) * 0.2f;
            loops = 0;
            last_status = now;
            std::lock_guard g( shared.lock );
            auto& st = shared.status;
            st.mode = mode; st.sens = sens; st.ratio = ratio; st.from_game = from_game; st.locked = aimer.locked( ); st.flicks = aimer.report( ); st.live = monitor.live( ); st.size_read = aimer.size_read( ); st.error = f.error; st.changes = changes;
            st.game_reset = game_reset; st.usual_frame = usual_frame; st.slow_frame = slow_frame;
            st.replaying = again.busy( ); st.replays = again.done( ); st.memory = aimer.memory( );
            st.rate = rate; st.late = static_cast< float >( learner.delay( ) * frame_time );
            st.count = 0; st.kind.clear( );
            for ( const auto& t : f.targets ) if ( t.health > 0.f && ( t.enemy || !settings.options.auto_detect ) && !st.count++ ) st.kind = menu::clean( t.class_name );
            if ( message ) { if ( !_strnicmp( message, "auto replay", 11 ) ) st.note = message; else st.message = message; }
            if ( again.busy( ) && !message ) st.note.clear( );
            message = nullptr;
        }
        next = std::max( next + 0.001, now );
        pace.wait( next - clock( ) );
    }
    if ( reset_up > 0.0 ) send_key( static_cast< WORD >( reset_sent ), false );
    button.release( );
    shared.running = false;
}

struct graphics_t
{
    ID3D11Device* device = nullptr;
    ID3D11DeviceContext* context = nullptr;
    IDXGISwapChain* chain = nullptr;
    ID3D11RenderTargetView* view = nullptr;

    bool create( HWND w )
    {
        DXGI_SWAP_CHAIN_DESC d{ };
        d.BufferCount = 2; d.BufferDesc.Format = DXGI_FORMAT_R8G8B8A8_UNORM; d.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
        d.OutputWindow = w; d.SampleDesc.Count = 1; d.Windowed = TRUE; d.SwapEffect = DXGI_SWAP_EFFECT_DISCARD;
        for ( const auto type : { D3D_DRIVER_TYPE_HARDWARE, D3D_DRIVER_TYPE_WARP } )
            if ( SUCCEEDED( D3D11CreateDeviceAndSwapChain( nullptr, type, nullptr, 0, nullptr, 0, D3D11_SDK_VERSION, &d, &chain, &device, nullptr, &context ) ) ) return target( );
        return false;
    }
    bool target( )
    {
        ID3D11Texture2D* back = nullptr;
        if ( FAILED( chain->GetBuffer( 0, __uuidof( ID3D11Texture2D ), reinterpret_cast< void** >( &back ) ) ) ) return false;
        const bool ok = SUCCEEDED( device->CreateRenderTargetView( back, nullptr, &view ) );
        back->Release( );
        return ok;
    }
    void resize( ) { if ( view ) { view->Release( ); view = nullptr; } if ( SUCCEEDED( chain->ResizeBuffers( 0, 0, 0, DXGI_FORMAT_UNKNOWN, 0 ) ) ) target( ); }
    void destroy( ) { if ( view ) view->Release( ); if ( chain ) chain->Release( ); if ( context ) context->Release( ); if ( device ) device->Release( ); }
};

extern IMGUI_IMPL_API LRESULT ImGui_ImplWin32_WndProcHandler( HWND, UINT, WPARAM, LPARAM );

// Set once the settings can be written, for when Windows shuts down.
static std::function< void( ) > save_now;

static LRESULT CALLBACK window_proc( HWND w, UINT m, WPARAM a, LPARAM b )
{
    if ( ImGui_ImplWin32_WndProcHandler( w, m, a, b ) ) return 1;
    if ( m == WM_DESTROY ) { PostQuitMessage( 0 ); return 0; }
    if ( m == WM_ENDSESSION && a && save_now ) save_now( );
    return DefWindowProcW( w, m, a, b );
}

// Looks at the screen where the top bar of the game has its orange logo, to know whether the bar is there, and at its colour beside the name.
static bool game_bar( const RECT& client, COLORREF& back )
{
    const menu::bar_t b{ static_cast< float >( client.right - client.left ), static_cast< float >( client.bottom - client.top ) };
    const int x = client.left + static_cast< int >( b.x( 95.f ) ), y = client.top + static_cast< int >( b.y( 12.f ) ), w = std::max( 8, static_cast< int >( 160.f * b.k( ) ) ), h = std::max( 4, static_cast< int >( 28.f * b.k( ) ) );
    HDC screen = GetDC( nullptr ), memory = CreateCompatibleDC( screen );
    BITMAPINFO info{ };
    info.bmiHeader.biSize = sizeof( BITMAPINFOHEADER ); info.bmiHeader.biWidth = w; info.bmiHeader.biHeight = -h; info.bmiHeader.biPlanes = 1; info.bmiHeader.biBitCount = 32;
    void* bits = nullptr;
    HBITMAP map = CreateDIBSection( screen, &info, DIB_RGB_COLORS, &bits, nullptr, 0 );
    int orange = 0;
    if ( map && bits )
    {
        const auto old = SelectObject( memory, map );
        if ( BitBlt( memory, 0, 0, w, h, screen, x, y, SRCCOPY ) )
        {
            GdiFlush( );
            const auto* p = static_cast< const unsigned char* >( bits );
            for ( int i = 0; i < w * h; i++, p += 4 ) orange += p[ 2 ] > 200 && p[ 1 ] > 70 && p[ 1 ] < 165 && p[ 0 ] < 90;
        }
        SelectObject( memory, old );
    }
    if ( map ) DeleteObject( map );
    DeleteDC( memory );
    const COLORREF c = GetPixel( screen, client.left + static_cast< int >( b.x( 1530.f ) ), client.top + static_cast< int >( b.y( 12.f ) ) );
    ReleaseDC( nullptr, screen );
    if ( c != CLR_INVALID ) back = c;
    return orange * 100 > w * h * 12;
}

// The profile name Steam used last on this computer.
static std::string read_steam_name( )
{
    wchar_t text[ 128 ]{ }; DWORD size = sizeof( text ) - 2;
    if ( RegGetValueW( HKEY_CURRENT_USER, L"Software\\Valve\\Steam", L"LastGameNameUsed", RRF_RT_REG_SZ, nullptr, text, &size ) != ERROR_SUCCESS ) return { };
    char out[ 256 ]{ };
    WideCharToMultiByte( CP_UTF8, 0, text, -1, out, sizeof( out ) - 1, nullptr, nullptr );
    return out;
}

struct find_t { DWORD id; HWND window; };

static HWND game_window( DWORD id )
{
    find_t f{ id, nullptr };
    EnumWindows( [ ]( HWND w, LPARAM p ) -> BOOL
    {
        auto& f = *reinterpret_cast< find_t* >( p );
        DWORD owner = 0;
        GetWindowThreadProcessId( w, &owner );
        RECT r{ };
        if ( owner != f.id || !IsWindowVisible( w ) || GetWindow( w, GW_OWNER ) || !GetClientRect( w, &r ) || r.right < 320 ) return TRUE;
        f.window = w;
        return FALSE;
    }, reinterpret_cast< LPARAM >( &f ) );
    return f.window;
}

// Tahoma comes with Windows, so it is read from its fonts folder instead of being built in.
static void load_fonts( float size )
{
    auto& io = ImGui::GetIO( );
    ImFontConfig font;
    font.PixelSnapH = true; font.OversampleH = font.OversampleV = 1;
#ifdef IMGUI_ENABLE_FREETYPE
    io.Fonts->SetFontLoader( ImGuiFreeType::GetFontLoader( ) );
    io.Fonts->FontLoaderFlags = ImGuiFreeTypeLoaderFlags_MonoHinting | ImGuiFreeTypeLoaderFlags_Monochrome;
    font.FontLoaderFlags = io.Fonts->FontLoaderFlags;
#endif
    std::wstring fonts( MAX_PATH, L'\0' );
    fonts.resize( GetWindowsDirectoryW( fonts.data( ), MAX_PATH ) );
    const auto load = [ & ]( const wchar_t* name ) -> ImFont*
    {
        std::error_code ec;
        const auto path = std::filesystem::path( fonts ) / L"Fonts" / name;
        if ( !std::filesystem::exists( path, ec ) ) return nullptr;
        return io.Fonts->AddFontFromFileTTF( path.string( ).c_str( ), size, &font );
    };
    menu::normal = load( L"tahoma.ttf" );
    menu::bold = load( L"tahomabd.ttf" );
    menu::label = load( L"segoeui.ttf" );
    if ( !menu::normal ) menu::normal = io.Fonts->AddFontDefault( );
    if ( !menu::bold ) menu::bold = menu::normal;
}

#include "selector.hpp"
#include "browser_run.hpp"

// again: the player asked for the first window from the menu.
static int run_kovaaks( HINSTANCE instance, const home::place_t& place, bool& again )
{
    const wchar_t* exe = L"FPSAimTrainer-Win64-Shipping.exe";
    const DWORD id = find_process( exe );
    if ( !id ) return stop( "KovaaK's is not running. Open the game first." );
    HANDLE process = OpenProcess( PROCESS_VM_READ | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, FALSE, id );
    if ( !process ) return stop( "Windows or the game denied read access. Stopping here." );
    const std::uint64_t base = find_base( id, exe );
    if ( !base ) return stop( "The game module was not found." );

    auto read = [ process ]( std::uint64_t a, void* out, std::size_t n )
    { SIZE_T got = 0; return ReadProcessMemory( process, reinterpret_cast< const void* >( a ), out, n, &got ) && got == n; };

    std::uint32_t pe = 0, stamp = 0;
    if ( !read( base + 0x3C, &pe, 4 ) || !read( base + pe + 8, &stamp, 4 ) ) return stop( "The game memory cannot be read. Stopping here." );
    if ( stamp != kvk::offsets::build_timestamp ) return stop( "This is a different KovaaK's build: the offsets must be updated." );
    HWND game = game_window( id );
    if ( !game ) return stop( "The game window was not found." );

    shared_t shared;
    if ( !place.settings.empty( ) ) { std::istringstream in( place.settings ); shared.settings = parse_settings( in ); }
    const auto save = [ & ]( const settings_t& s ) { std::ostringstream out; write_settings( out, s ); home::save( place, out.str( ) ); };
    if ( shared.settings.sens.ready( ) ) shared.status.message = "Saved sensitivity loaded until the game is read.";
    shared.status.ratio = shared.settings.ratio;
    shared.status.steam_name = read_steam_name( );
    bool bar = false;
    COLORREF back = RGB( 46, 43, 50 );
    auto looked = clock_type::now( );

    WNDCLASSEXW c{ sizeof( c ) };
    c.lpfnWndProc = window_proc; c.hInstance = instance; c.hCursor = LoadCursor( nullptr, IDC_ARROW ); c.lpszClassName = L"LogicOverlay";
    RegisterClassExW( &c );
    constexpr LONG_PTR closed_style = WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE;
    constexpr LONG_PTR open_style = WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TOOLWINDOW;
    HWND window = CreateWindowExW( closed_style, c.lpszClassName, L"Logic", WS_POPUP, 0, 0, 640, 480, nullptr, nullptr, instance, nullptr );
    SetLayeredWindowAttributes( window, 0, 255, LWA_ALPHA );
    const MARGINS glass{ -1, -1, -1, -1 };
    DwmExtendFrameIntoClientArea( window, &glass );
    graphics_t gfx;
    if ( !window || !gfx.create( window ) ) return stop( "DirectX 11 could not start." );

    ImGui::CreateContext( );
    auto& io = ImGui::GetIO( );
    io.IniFilename = nullptr;
    const float scale = ImGui_ImplWin32_GetDpiScaleForMonitor( MonitorFromWindow( game, MONITOR_DEFAULTTOPRIMARY ) );
    menu::style( scale );
    load_fonts( 12.f );
    ImGui_ImplWin32_Init( window );
    ImGui_ImplDX11_Init( gfx.device, gfx.context );

    std::thread mouse( listen_mouse, std::ref( shared ) );
    scan_t scan;
    std::wstring game_exe( 32768, L'\0' ), local( 32768, L'\0' );
    DWORD long_exe = static_cast< DWORD >( game_exe.size( ) );
    game_exe.resize( QueryFullProcessImageNameW( process, 0, game_exe.data( ), &long_exe ) ? long_exe : 0 );
    local.resize( std::min< DWORD >( GetEnvironmentVariableW( L"LOCALAPPDATA", local.data( ), static_cast< DWORD >( local.size( ) ) ), 32767 ) );
    std::thread scanner( scan_targets, std::ref( shared ), std::ref( scan ), kvk::reader_t::read_fn( read ), base );
    std::thread worker( assist, std::ref( shared ), std::ref( scan ), kvk::reader_t::read_fn( read ), base, process, id, place.folder / home::log_name );
    kvk::reader_t reader( read, base );
    bool open = true, was_open = false, shown = false, menu_down = false, dirty = false, solid = false;
    // The settings file exists from the first run.
    save( shared.settings );
    save_now = [ & ] { std::lock_guard g( shared.lock ); save( shared.settings ); };
    // Windows gives the foreground only to a program that just received a hotkey, and Right Ctrl alone cannot be one.
    // So the menu key sends F24, which is registered here and never reaches the game.
    bool hotkey = true;
    for ( int i = 0; i < 4; i++ ) hotkey &= RegisterHotKey( nullptr, 1 + i, ( i & 1 ? MOD_CONTROL : 0 ) | ( i & 2 ? MOD_SHIFT : 0 ), VK_F24 ) != 0;
    RECT area{ };
    int seen_changes = 0;
    auto changed_at = clock_type::now( ), drawn = changed_at;

    // What the last run showed of this computer goes to the settings, so the first run of tomorrow already has it.
    const auto keep_memory = [ & ]
    {
        std::lock_guard g( shared.lock );
        const auto& now = shared.status.memory; auto& kept = shared.settings.memory;
        if ( now.runs == kept.runs || !now.runs ) return;
        kept = now; dirty = true; changed_at = clock_type::now( );
    };

    while ( shared.running )
    {
        for ( MSG m; PeekMessageW( &m, nullptr, 0, 0, PM_REMOVE ); )
        {
            if ( m.message == WM_QUIT ) shared.running = false;
            if ( m.message == WM_HOTKEY ) open = !open;
            TranslateMessage( &m );
            DispatchMessageW( &m );
        }
        if ( !IsWindow( game ) && !( game = game_window( id ) ) ) { Sleep( 100 ); continue; }

        const HWND front = GetForegroundWindow( );
        const bool ours = front == window, playing = game_in_front( id ) != nullptr;
        // While a key is being bound in the menu, the menu key and End are just keys.
        const bool binding = menu::capturing( );
        shared.binding = binding;
        const bool pi = !binding && down( shared.settings.menu_key );
        if ( pi && !menu_down && ( ours || playing ) )
        {
            INPUT k[ 2 ]{ };
            k[ 0 ].type = k[ 1 ].type = INPUT_KEYBOARD;
            k[ 0 ].ki.wVk = k[ 1 ].ki.wVk = VK_F24;
            k[ 1 ].ki.dwFlags = KEYEVENTF_KEYUP;
            if ( !hotkey || SendInput( 2, k, sizeof( INPUT ) ) != 2 ) open = !open;
        }
        menu_down = pi;
        if ( !binding && down( VK_END ) && ( ours || playing ) ) break;

        shared.menu_open = open;
        if ( open != was_open )
        {
            was_open = open;
            solid = open;
            SetWindowLongPtrW( window, GWL_EXSTYLE, open ? open_style : closed_style );
            if ( open ) { ShowWindow( window, SW_SHOW ); shown = true; SetForegroundWindow( window ); }
            else if ( ours ) SetForegroundWindow( game );
            continue;
        }

        // With the menu closed the window is only kept when there is something to draw. Any window over the game, even an empty one,
        // makes Windows compose every frame of it: less fps and an uneven picture.
        bool needed = open;
        if ( !needed )
        {
            RECT area_now{ };
            GetClientRect( game, &area_now );
            std::lock_guard g( shared.lock );
            needed = menu::circle_seen( shared.settings, shared.status, static_cast< float >( area_now.right ), static_cast< float >( area_now.bottom ) ) || ( !shared.settings.visuals.name.empty( ) && cursor_visible( ) );
        }
        const bool wanted = ( ours || playing ) && !IsIconic( game ) && needed;
        if ( wanted != shown ) { ShowWindow( window, wanted ? ( open ? SW_SHOW : SW_SHOWNOACTIVATE ) : SW_HIDE ); shown = wanted; }
        if ( !wanted )
        {
            keep_memory( );
            if ( dirty ) { dirty = false; std::lock_guard g( shared.lock ); save( shared.settings ); }
            Sleep( 20 );
            continue;
        }

        // The overlay covers the whole monitor of the game, so the menu can be moved outside the game window.
        RECT client{ };
        POINT p{ };
        GetClientRect( game, &client );
        ClientToScreen( game, &p );
        OffsetRect( &client, p.x, p.y );
        MONITORINFO mi{ sizeof( mi ) };
        GetMonitorInfoW( MonitorFromWindow( game, MONITOR_DEFAULTTONEAREST ), &mi );
        const RECT r = mi.rcMonitor;
        if ( !EqualRect( &r, &area ) && r.right > r.left && r.bottom > r.top )
        {
            area = r;
            SetWindowPos( window, HWND_TOPMOST, r.left, r.top, r.right - r.left, r.bottom - r.top, SWP_NOACTIVATE );
            gfx.resize( );
        }
        const float width = static_cast< float >( client.right - client.left ), height = static_cast< float >( client.bottom - client.top );
        const ImVec2 origin{ static_cast< float >( client.left - area.left ), static_cast< float >( client.top - area.top ) };
        shared.width = width;

        settings_t settings; status_t status;
        { std::lock_guard g( shared.lock ); settings = shared.settings; status = shared.status; }

        if ( status.ratio.yaw != settings.ratio.yaw || status.ratio.pitch != settings.ratio.pitch )
        {
            std::lock_guard g( shared.lock );
            shared.settings.ratio = settings.ratio = status.ratio; dirty = true; changed_at = clock_type::now( );
        }
        if ( status.sens.yaw != settings.sens.yaw || status.sens.pitch != settings.sens.pitch )
        {
            std::lock_guard g( shared.lock );
            // Before the first pass of the other thread its status is still empty.
            if ( status.sens.yaw != 0.f || status.sens.pitch != 0.f ) { shared.settings.sens = settings.sens = status.sens; dirty = true; changed_at = clock_type::now( ); }
        }

        keep_memory( );
        ImGui_ImplDX11_NewFrame( );
        ImGui_ImplWin32_NewFrame( );
        POINT cursor{ };
        const bool usable = open && ( ours || cursor_visible( ) ) && GetCursorPos( &cursor );
        if ( usable ) io.AddMousePosEvent( static_cast< float >( cursor.x - area.left ), static_cast< float >( cursor.y - area.top ) );
        else io.AddMousePosEvent( -FLT_MAX, -FLT_MAX );
        ImGui::NewFrame( );
        if ( status.changes != seen_changes ) { seen_changes = status.changes; reader.forget( ); }
        // The bar only exists in the menus of the game, where the pointer shows.
        if ( settings.visuals.name.empty( ) || !( playing || ours ) || ( playing && !cursor_visible( ) ) ) bar = false;
        else if ( seconds( looked, clock_type::now( ) ) > 0.1f ) { looked = clock_type::now( ); bar = game_bar( client, back ); }
        if ( bar ) menu::draw_name( settings.visuals, width, height, origin, IM_COL32( GetRValue( back ), GetGValue( back ), GetBValue( back ), 255 ) );
        menu::draw_visuals( settings, status, width, height, origin );
        if ( open )
        {
            const auto result = menu::draw( settings, status );
            if ( result.changed ) { std::lock_guard g( shared.lock ); shared.settings = settings; dirty = true; changed_at = clock_type::now( ); }
            if ( result.close ) open = false; // applied at the start of the next frame
            if ( result.exit ) shared.running = false;
            if ( result.change ) { again = true; shared.running = false; }
        }
        ImGui::Render( );

        // Only the menu itself takes clicks. Everywhere else they go through to the game.
        const bool take = usable && io.WantCaptureMouse;
        if ( open && take != solid )
        {
            solid = take;
            SetWindowLongPtrW( window, GWL_EXSTYLE, take ? open_style : closed_style );
        }

        if ( gfx.view )
        {
            const float clear[ 4 ] = { };
            gfx.context->OMSetRenderTargets( 1, &gfx.view, nullptr );
            gfx.context->ClearRenderTargetView( gfx.view, clear );
            ImGui_ImplDX11_RenderDrawData( ImGui::GetDrawData( ) );
        }
#ifdef SLOW_MENU
        Sleep( SLOW_MENU );
#endif
        // With only the circle on screen there is no reason to draw as fast as the monitor: that time belongs to the game.
        if ( !open ) Sleep( 25 ); else if ( seconds( drawn, clock_type::now( ) ) < 0.004f ) Sleep( 4 );
        drawn = clock_type::now( );
        if ( FAILED( gfx.chain->Present( 1, 0 ) ) ) { stop( "The graphics device was lost. Open the program again." ); break; }

        if ( dirty && seconds( changed_at, clock_type::now( ) ) > 0.5f ) { dirty = false; save( settings ); }
    }

    shared.running = false;
    worker.join( );
    scanner.join( );
    while ( !shared.mouse_thread ) Sleep( 1 );
    PostThreadMessageW( shared.mouse_thread, WM_QUIT, 0, 0 );
    mouse.join( );
    save( shared.settings );
    for ( int i = 0; i < 4; i++ ) UnregisterHotKey( nullptr, 1 + i );
    ImGui_ImplDX11_Shutdown( );
    ImGui_ImplWin32_Shutdown( );
    ImGui::DestroyContext( );
    gfx.destroy( );
    DestroyWindow( window );
    CloseHandle( process );
    return 0;
}

int WINAPI WinMain( HINSTANCE instance, HINSTANCE, LPSTR, int )
{
    ImGui_ImplWin32_EnableDpiAwareness( );
    int count = 0;
    std::wstring word;
    if ( LPWSTR* words = CommandLineToArgvW( GetCommandLineW( ), &count ) ) { if ( count > 1 ) word = home::lower( words[ 1 ] ); LocalFree( words ); }
    // The jobs the browser engine asks for: nothing to install and nothing to close.
    if ( word == L"overlay" ) return helpers::overlay( instance );
    if ( word == L"hand" ) return helpers::hand( );
    std::wstring self( 32768, L'\0' );
    self.resize( GetModuleFileNameW( nullptr, self.data( ), static_cast< DWORD >( self.size( ) ) ) );
    const auto place = home::install( self );

    // "Hydrogen.exe browser" and "Hydrogen.exe kovaaks" skip the first window, for a shortcut.
    aiming_t picked = word == L"browser" ? aiming_t::browser : word == L"kovaaks" ? aiming_t::kovaaks : aiming_t::none, last = aiming_t::none;
    if ( !place.keep.empty( ) ) { const auto t = home::read( place.keep / L"last.txt" ); last = t == "browser" ? aiming_t::browser : t == "kovaaks" ? aiming_t::kovaaks : aiming_t::none; }
    DWORD id = 0;
    if ( picked == aiming_t::none || ( picked == aiming_t::kovaaks && !selector::game_ready( id ) ) ) picked = selector::run( instance, last, picked );
    if ( picked == aiming_t::none ) return 0;
    if ( !place.keep.empty( ) ) home::write( place.keep / L"last.txt", picked == aiming_t::browser ? "browser" : "kovaaks" );

    // One mode at a time: both move the same mouse.
    browser_mode::close( );
    bool again = false;
    const int code = picked == aiming_t::browser ? browser_run::run( instance, place, again ) : run_kovaaks( instance, place, again );
    if ( again )
    {
        std::wstring line = L"\"" + place.exe.wstring( ) + L"\"";
        STARTUPINFOW si{ }; si.cb = sizeof( si );
        PROCESS_INFORMATION pi{ };
        if ( CreateProcessW( place.exe.c_str( ), line.data( ), nullptr, nullptr, FALSE, 0, nullptr, place.folder.c_str( ), &si, &pi ) ) { CloseHandle( pi.hThread ); CloseHandle( pi.hProcess ); }
    }
    return code;
}
