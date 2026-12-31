#pragma once
#include "browser_menu.hpp"
#include "browser_helpers.hpp"
// The window of the browser part. Included by main.cpp, after graphics_t, load_fonts and the functions that look for windows.

namespace browser_run
{
    static bool closed = false, resized = false, ending = false;
    static float title = 0.f, corner = 12.f;
    static std::function< void( ) > draw_now;

    static LRESULT CALLBACK proc( HWND w, UINT m, WPARAM a, LPARAM b )
    {
        if ( m == WM_NCHITTEST )
        {
            POINT p{ static_cast< short >( LOWORD( b ) ), static_cast< short >( HIWORD( b ) ) };
            RECT r{ };
            ScreenToClient( w, &p ); GetClientRect( w, &r );
            const float edge = corner * 0.4f;
            const bool folded = r.bottom <= title + 2.f;
            const bool right = p.x >= r.right - edge, bottom = !folded && p.y >= r.bottom - edge;
            if ( !folded && p.x >= r.right - corner && p.y >= r.bottom - corner ) return HTBOTTOMRIGHT;
            if ( right ) return HTRIGHT;
            if ( bottom ) return HTBOTTOM;
            // The arrow that folds the menu is a button, the rest of the title moves the window.
            return p.y < title && p.x > title ? HTCAPTION : HTCLIENT;
        }
        if ( m == WM_GETMINMAXINFO ) { auto* i = reinterpret_cast< MINMAXINFO* >( b ); i->ptMinTrackSize = { static_cast< LONG >( corner * 20.f ), static_cast< LONG >( title ) }; return 0; }
        if ( m == WM_NCRBUTTONUP || m == WM_NCRBUTTONDOWN ) return 0;
        if ( m == WM_ENTERSIZEMOVE ) SetTimer( w, 1, 15, nullptr );
        if ( m == WM_EXITSIZEMOVE ) KillTimer( w, 1 );
        if ( m == WM_TIMER && draw_now ) { draw_now( ); return 0; }
        if ( m == WM_SIZE && a != SIZE_MINIMIZED ) resized = true;
        if ( m == WM_CLOSE ) { closed = true; return 0; }
        if ( m == WM_ENDSESSION && a ) { closed = ending = true; return 0; }
        if ( ImGui_ImplWin32_WndProcHandler( w, m, a, b ) ) return 1;
        return DefWindowProcW( w, m, a, b );
    }

    inline std::filesystem::path prefs_file( ) { return engine::data_folder( ) / L"window.ini"; }

    static browser_menu::prefs_t read_prefs( )
    {
        browser_menu::prefs_t p;
        std::istringstream in( home::read( prefs_file( ) ) );
        for ( std::string k, e; in >> k >> e; )
        {
            int v = 0;
            if ( !( in >> v ) ) break;
            if ( k == "menu_key" && v > 0 && v < 255 ) p.menu_key = v;
            else if ( k == "x" ) p.x = v; else if ( k == "y" ) p.y = v;
            else if ( k == "width" ) p.width = std::clamp( v, 200, 4000 ); else if ( k == "height" ) p.height = std::clamp( v, 120, 4000 );
        }
        return p;
    }

    static void write_prefs( const browser_menu::prefs_t& p )
    {
        std::ostringstream out;
        out << "menu_key = " << p.menu_key << "\nx = " << p.x << "\ny = " << p.y << "\nwidth = " << p.width << "\nheight = " << p.height << "\n";
        home::write( prefs_file( ), out.str( ) );
    }

    // Everything this part keeps in Windows: its folder and the line that asked for the fast graphics card.
    static void remove_all( )
    {
        json_t list;
        HKEY key = nullptr;
        if ( json_t::parse( home::read( engine::data_folder( ) / L"gpu-prefs.json" ), list ) && RegOpenKeyExW( HKEY_CURRENT_USER, L"Software\\Microsoft\\DirectX\\UserGpuPreferences", 0, KEY_SET_VALUE, &key ) == ERROR_SUCCESS )
        {
            for ( const auto& v : list.list ) RegDeleteValueW( key, std::filesystem::path( std::u8string( v.text.begin( ), v.text.end( ) ) ).c_str( ) );
            RegCloseKey( key );
        }
        std::error_code ec;
        for ( int i = 0; i < 20; i++ ) { std::filesystem::remove_all( engine::data_folder( ), ec ); if ( !std::filesystem::exists( engine::data_folder( ), ec ) ) break; Sleep( 150 ); }
    }

    static int run( HINSTANCE instance, const home::place_t& place, bool& again )
    {
        std::error_code ec;
        if ( engine::data_folder( ).empty( ) ) return stop( "Windows did not say where the program data goes." );
        std::filesystem::create_directories( engine::data_folder( ), ec );
        WNDCLASSEXW c{ sizeof( c ) };
        c.lpfnWndProc = proc; c.hInstance = instance; c.hCursor = LoadCursor( nullptr, IDC_ARROW ); c.lpszClassName = L"HydrogenBrowser";
        c.hbrBackground = static_cast< HBRUSH >( GetStockObject( BLACK_BRUSH ) ); c.hIcon = LoadIcon( nullptr, IDI_APPLICATION );
        RegisterClassExW( &c );

        auto prefs = read_prefs( );
        POINT mouse{ };
        GetCursorPos( &mouse );
        if ( prefs.x != -1 || prefs.y != -1 ) mouse = { prefs.x + 20, prefs.y + 8 };
        const HMONITOR monitor = MonitorFromPoint( mouse, MONITOR_DEFAULTTOPRIMARY );
        const float scale = std::max( 1.f, ImGui_ImplWin32_GetDpiScaleForMonitor( monitor ) );
        MONITORINFO mi{ sizeof( mi ) };
        GetMonitorInfoW( monitor, &mi );
        const RECT& wa = mi.rcWork;
        int w = std::min< int >( static_cast< int >( prefs.width * scale ), wa.right - wa.left ), h = std::min< int >( static_cast< int >( prefs.height * scale ), wa.bottom - wa.top );
        int x = prefs.x, y = prefs.y;
        if ( prefs.x == -1 && prefs.y == -1 ) { x = wa.left + static_cast< int >( 60 * scale ); y = wa.top + static_cast< int >( 60 * scale ); }
        x = std::clamp< int >( x, wa.left, std::max< int >( wa.left, wa.right - w ) ); y = std::clamp< int >( y, wa.top, std::max< int >( wa.top, wa.bottom - h ) );
        HWND window = CreateWindowExW( WS_EX_APPWINDOW | WS_EX_TOPMOST, c.lpszClassName, L"Hydrogen - browser", WS_POPUP | WS_MINIMIZEBOX | WS_SYSMENU, x, y, w, h, nullptr, nullptr, instance, nullptr );
        const BOOL quiet = TRUE;
        DwmSetWindowAttribute( window, 3, &quiet, sizeof( quiet ) ); // no animation when it hides
        graphics_t gfx;
        if ( !window || !gfx.create( window ) ) return stop( "DirectX 11 could not start." );

        ImGui::CreateContext( );
        auto& io = ImGui::GetIO( );
        io.IniFilename = nullptr;
        menu::style( scale );
        load_fonts( std::round( 12.f * scale ) );
        ImGui_ImplWin32_Init( window );
        ImGui_ImplDX11_Init( gfx.device, gfx.context );
        browser_menu::wide = 160.f * scale; browser_menu::unit = scale;
        corner = 12.f * scale; title = std::round( 12.f * scale ) + 6.f * scale;

        browser_menu::model_t model;
        browser_menu::result_t result;
        engine::process_t host;
        // Unpacking takes some seconds and only happens the first time.
        std::atomic< float > progress = 0.f;
        std::atomic< bool > unpacked = false;
        const char* why = nullptr;
        std::thread unpacker( [ & ] { why = engine::unpack( progress ); unpacked = true; } );
        bool started = false, hidden = false, menu_down = false, folded = false, top = true, moved = false;
        int tries = 0, full = h;
        auto moved_at = clock_type::now( ), used_at = moved_at, drawn = moved_at;
        bool fast = true;

        bool hotkey = true;
        for ( int i = 0; i < 4; i++ ) hotkey &= RegisterHotKey( nullptr, 1 + i, ( i & 1 ? MOD_CONTROL : 0 ) | ( i & 2 ? MOD_SHIFT : 0 ), VK_F24 ) != 0;

        const auto show = [ & ]( bool on )
        {
            hidden = !on;
            if ( on ) { ShowWindow( window, SW_RESTORE ); SetForegroundWindow( window ); return; }
            ShowWindow( window, SW_MINIMIZE );
            if ( const HWND b = model.browser ? game_window( model.browser ) : nullptr ) SetForegroundWindow( b );
        };

        bool drawing = false, lost = false;
        const auto frame = [ & ]
        {
            if ( drawing ) return;
            drawing = true;
            if ( resized ) { resized = false; gfx.resize( ); }
            ImGui_ImplDX11_NewFrame( );
            ImGui_ImplWin32_NewFrame( );
            ImGui::NewFrame( );
            std::string waiting;
            if ( !unpacked ) waiting = "preparing the browser engine. this only happens the first time.";
            else if ( why ) waiting = std::string( "the browser engine could not be prepared: " ) + why + ".";
            else if ( !model.ready ) waiting = tries > 2 ? "the browser engine does not start. an antivirus may have blocked it: look at engine-error.log in the folder BraveGUITracker of your local program data." : "starting...";
            const bool moved_before = result.moved;
            result.moved = false;
            const bool open = browser_menu::draw( model, prefs, waiting.empty( ) ? nullptr : waiting.c_str( ), unpacked ? -1.f : progress.load( ), result, window );
            title = ImGui::GetFrameHeight( );
            if ( result.moved ) { moved = true; moved_at = clock_type::now( ); }
            result.moved = moved_before;
            ImGui::Render( );
            if ( open == folded )
            {
                RECT r{ };
                GetWindowRect( window, &r );
                if ( open ) SetWindowPos( window, nullptr, 0, 0, r.right - r.left, full, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE );
                else { full = r.bottom - r.top; SetWindowPos( window, nullptr, 0, 0, r.right - r.left, static_cast< int >( title ), SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE ); }
                folded = !open;
            }
            if ( gfx.view )
            {
                const float clear[ 4 ] = { 0.f, 0.f, 0.f, 1.f };
                gfx.context->OMSetRenderTargets( 1, &gfx.view, nullptr );
                gfx.context->ClearRenderTargetView( gfx.view, clear );
                ImGui_ImplDX11_RenderDrawData( ImGui::GetDrawData( ) );
            }
            lost = FAILED( gfx.chain->Present( 0, 0 ) );
            drawing = false;
        };
        draw_now = [ & ] { frame( ); for ( const auto& o : model.out ) host.send( o ); model.out.clear( ); };

        ShowWindow( window, SW_SHOW );
        SetForegroundWindow( window );
        while ( !closed && !result.exit && !result.change && !lost )
        {
            for ( MSG m; PeekMessageW( &m, nullptr, 0, 0, PM_REMOVE ); )
            {
                if ( m.message == WM_HOTKEY ) show( IsIconic( window ) );
                TranslateMessage( &m );
                DispatchMessageW( &m );
            }
            if ( unpacked && !why && !host.alive( ) && ( !started || !model.ready || tries < 3 ) && tries < 3 )
            {
                started = true; tries++;
                model.ready = false;
                if ( const char* e = host.start( place.exe ) ) model.say( e, true );
            }
            for ( json_t v; host.take( v ); ) model.take( v );

            const HWND front = GetForegroundWindow( );
            DWORD owner = 0;
            if ( front ) GetWindowThreadProcessId( front, &owner );
            const bool ours = owner == GetCurrentProcessId( ), playing = model.browser && owner == model.browser;
            const bool pressed = !menu::capturing( ) && down( prefs.menu_key );
            if ( pressed && !menu_down && ( ours || playing ) )
            {
                // Windows gives the foreground only to a program that just received a hotkey: see run_kovaaks.
                INPUT k[ 2 ]{ };
                k[ 0 ].type = k[ 1 ].type = INPUT_KEYBOARD;
                k[ 0 ].ki.wVk = k[ 1 ].ki.wVk = VK_F24;
                k[ 1 ].ki.dwFlags = KEYEVENTF_KEYUP;
                if ( !hotkey || SendInput( 2, k, sizeof( INPUT ) ) != 2 ) show( IsIconic( window ) );
            }
            menu_down = pressed;
            const bool iconic = IsIconic( window );
            // Over the browser, but never over other programs.
            if ( const bool want = ours || playing; front && want != top && !iconic )
            {
                top = want;
                SetWindowPos( window, want ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE );
                if ( !want ) SetWindowPos( window, front, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE );
            }
            if ( !iconic )
            {
                RECT r{ };
                GetWindowRect( window, &r );
                const int nw = static_cast< int >( std::lround( ( r.right - r.left ) / scale ) ), nh = folded ? static_cast< int >( std::lround( full / scale ) ) : static_cast< int >( std::lround( ( r.bottom - r.top ) / scale ) );
                if ( r.left != prefs.x || r.top != prefs.y || nw != prefs.width || nh != prefs.height ) { prefs.x = r.left; prefs.y = r.top; prefs.width = nw; prefs.height = nh; moved = true; moved_at = clock_type::now( ); }
                if ( fast || seconds( drawn, clock_type::now( ) ) > 0.1f ) { drawn = clock_type::now( ); frame( ); }
            }
            for ( const auto& o : model.out ) host.send( o );
            model.out.clear( );
            if ( moved && seconds( moved_at, clock_type::now( ) ) > 0.5f ) { moved = false; write_prefs( prefs ); }

            // Fast while it is being used, slow while you play, so the time belongs to the browser.
            POINT p{ }; RECT r{ };
            GetCursorPos( &p ); GetWindowRect( window, &r );
            if ( ours && ( PtInRect( &r, p ) || ImGui::IsAnyItemActive( ) ) ) used_at = clock_type::now( );
            fast = !iconic && ( !model.ready || seconds( used_at, clock_type::now( ) ) < 0.6f );
            Sleep( fast ? 10 : 15 );
        }

        draw_now = nullptr;
        write_prefs( prefs );
        for ( int i = 0; i < 4; i++ ) UnregisterHotKey( nullptr, 1 + i );
        ShowWindow( window, SW_HIDE );
        if ( lost ) stop( "The graphics device was lost. Open the program again." );
        // The browser closes on its own, so it can save the logins.
        host.finish( ending ? 3000 : 9000 );
        browser_mode::close( );
        if ( !unpacked ) progress = 1.f;
        unpacker.join( );
        if ( result.remove ) remove_all( );
        again = result.change;
        ImGui_ImplDX11_Shutdown( );
        ImGui_ImplWin32_Shutdown( );
        ImGui::DestroyContext( );
        gfx.destroy( );
        DestroyWindow( window );
        return 0;
    }
}
