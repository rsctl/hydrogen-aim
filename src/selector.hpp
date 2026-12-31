#pragma once
// The first window: which kind of aiming. Included by main.cpp, after graphics_t and the functions that look for the game.

enum class aiming_t { none, browser, kovaaks };

namespace selector
{
    static bool closed = false, resized = false;

    static LRESULT CALLBACK proc( HWND w, UINT m, WPARAM a, LPARAM b )
    {
        if ( ImGui_ImplWin32_WndProcHandler( w, m, a, b ) ) return 1;
        if ( m == WM_CLOSE || ( m == WM_ENDSESSION && a ) ) { closed = true; return 0; }
        if ( m == WM_SIZE && a != SIZE_MINIMIZED ) resized = true;
        return DefWindowProcW( w, m, a, b );
    }

    static bool choice( const char* title, const char* text, const ImVec2& size, bool last )
    {
        const ImVec2 at = ImGui::GetCursorScreenPos( );
        if ( last ) ImGui::PushStyleColor( ImGuiCol_Button, ImGui::GetStyleColorVec4( ImGuiCol_Header ) );
        const bool hit = ImGui::Button( ( std::string( "##" ) + title ).c_str( ), size );
        if ( last ) ImGui::PopStyleColor( );
        auto* d = ImGui::GetWindowDrawList( );
        const float s = ImGui::GetFontSize( );
        d->AddText( menu::bold, s * 1.35f, { at.x + s, at.y + size.y * 0.5f - s * 1.45f }, ImGui::GetColorU32( ImGuiCol_Text ), title );
        d->AddText( menu::normal, s, { at.x + s, at.y + size.y * 0.5f + s * 0.35f }, ImGui::GetColorU32( ImGuiCol_Text, 0.72f ), text );
        return hit;
    }

    static HWND game_ready( DWORD& id ) { id = find_process( L"FPSAimTrainer-Win64-Shipping.exe" ); return id ? game_window( id ) : nullptr; }

    // none when it was closed. last: the one chosen the time before, only highlighted.
    static aiming_t run( HINSTANCE instance, aiming_t last, aiming_t picked )
    {
        WNDCLASSEXW c{ sizeof( c ) };
        c.lpfnWndProc = proc; c.hInstance = instance; c.hCursor = LoadCursor( nullptr, IDC_ARROW ); c.lpszClassName = L"HydrogenSelector";
        c.hbrBackground = static_cast< HBRUSH >( GetStockObject( BLACK_BRUSH ) );
        c.hIcon = LoadIcon( nullptr, IDI_APPLICATION );
        RegisterClassExW( &c );
        POINT mouse{ };
        GetCursorPos( &mouse );
        const HMONITOR monitor = MonitorFromPoint( mouse, MONITOR_DEFAULTTOPRIMARY );
        const float scale = std::max( 1.f, ImGui_ImplWin32_GetDpiScaleForMonitor( monitor ) );
        MONITORINFO mi{ sizeof( mi ) };
        GetMonitorInfoW( monitor, &mi );
        constexpr DWORD style = WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX;
        RECT r{ 0, 0, static_cast< LONG >( 380 * scale ), static_cast< LONG >( 222 * scale ) };
        AdjustWindowRect( &r, style, FALSE );
        const int w = r.right - r.left, h = r.bottom - r.top;
        HWND window = CreateWindowExW( 0, c.lpszClassName, L"Hydrogen", style, ( mi.rcWork.left + mi.rcWork.right - w ) / 2, ( mi.rcWork.top + mi.rcWork.bottom - h ) / 2, w, h, nullptr, nullptr, instance, nullptr );
        const BOOL dark = TRUE;
        DwmSetWindowAttribute( window, 20, &dark, sizeof( dark ) );
        graphics_t gfx;
        if ( !window || !gfx.create( window ) ) { stop( "DirectX 11 could not start." ); return aiming_t::none; }

        ImGui::CreateContext( );
        ImGui::GetIO( ).IniFilename = nullptr;
        menu::style( scale );
        load_fonts( 14.f * scale );
        ImGui_ImplWin32_Init( window );
        ImGui_ImplDX11_Init( gfx.device, gfx.context );
        ShowWindow( window, SW_SHOW );
        SetForegroundWindow( window );

        aiming_t done = aiming_t::none;
        DWORD id = 0;
        bool open = game_ready( id ) != nullptr;
        double looked = 0.0;
        while ( !closed && done == aiming_t::none )
        {
            for ( MSG m; PeekMessageW( &m, nullptr, 0, 0, PM_REMOVE ); ) { TranslateMessage( &m ); DispatchMessageW( &m ); }
            if ( IsIconic( window ) ) { Sleep( 50 ); continue; }
            if ( resized ) { resized = false; gfx.resize( ); }
            ImGui_ImplDX11_NewFrame( );
            ImGui_ImplWin32_NewFrame( );
            ImGui::NewFrame( );
            const double now = ImGui::GetTime( );
            if ( now - looked > 0.5 ) { looked = now; open = game_ready( id ) != nullptr; }

            const auto& io = ImGui::GetIO( );
            ImGui::SetNextWindowPos( { 0, 0 } );
            ImGui::SetNextWindowSize( io.DisplaySize );
            ImGui::PushStyleVar( ImGuiStyleVar_WindowPadding, { 16.f * scale, 14.f * scale } );
            ImGui::PushStyleVar( ImGuiStyleVar_WindowBorderSize, 0.f );
            ImGui::Begin( "selector", nullptr, ImGuiWindowFlags_NoDecoration | ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoSavedSettings );
            const float wide = ImGui::GetContentRegionAvail( ).x;
            if ( picked != aiming_t::kovaaks )
            {
                ImGui::TextUnformatted( "choose the type of aiming" );
                ImGui::Dummy( { 0, 4.f * scale } );
                const ImVec2 size{ wide, 72.f * scale };
                if ( choice( "browser", "aim400kg.com and other web trainers", size, last == aiming_t::browser ) || ImGui::IsKeyPressed( ImGuiKey_1, false ) ) done = aiming_t::browser;
                ImGui::Dummy( { 0, 2.f * scale } );
                if ( choice( "kovaak's", open ? "the game is open" : "the game is not open yet", size, last == aiming_t::kovaaks ) || ImGui::IsKeyPressed( ImGuiKey_2, false ) ) picked = aiming_t::kovaaks;
                if ( ImGui::IsKeyPressed( ImGuiKey_Escape, false ) ) closed = true;
            }
            else if ( open ) done = aiming_t::kovaaks;
            else
            {
                ImGui::TextUnformatted( "waiting for kovaak's" );
                ImGui::Dummy( { 0, 4.f * scale } );
                ImGui::PushTextWrapPos( );
                ImGui::TextDisabled( "open the game: this continues by itself as soon as its window appears." );
                ImGui::PopTextWrapPos( );
                ImGui::Dummy( { 0, 10.f * scale } );
                if ( ImGui::Button( "open kovaak's with steam", { wide, 34.f * scale } ) ) ShellExecuteW( window, L"open", L"steam://run/824270", nullptr, nullptr, SW_SHOWNORMAL );
                if ( ImGui::Button( "back", { wide, 34.f * scale } ) || ImGui::IsKeyPressed( ImGuiKey_Escape, false ) ) picked = aiming_t::none;
            }
            ImGui::End( );
            ImGui::PopStyleVar( 2 );
            ImGui::Render( );
            if ( gfx.view )
            {
                const float clear[ 4 ] = { 0.06f, 0.06f, 0.06f, 1.f };
                gfx.context->OMSetRenderTargets( 1, &gfx.view, nullptr );
                gfx.context->ClearRenderTargetView( gfx.view, clear );
                ImGui_ImplDX11_RenderDrawData( ImGui::GetDrawData( ) );
            }
            const auto drawn = clock_type::now( );
            if ( FAILED( gfx.chain->Present( 1, 0 ) ) ) break;
            if ( seconds( drawn, clock_type::now( ) ) < 0.004f ) Sleep( 10 );
        }
        ImGui_ImplDX11_Shutdown( );
        ImGui_ImplWin32_Shutdown( );
        ImGui::DestroyContext( );
        gfx.destroy( );
        DestroyWindow( window );
        return done;
    }
}
