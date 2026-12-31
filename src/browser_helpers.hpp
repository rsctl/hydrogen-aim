#pragma once
#include <windows.h>
#include <dwmapi.h>
#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

// Two small jobs the browser engine asks this same exe to do, talking through its standard input and output:
// "Hydrogen.exe overlay" draws the fov circle and the markers over the browser, "Hydrogen.exe hand" moves the mouse when the fast way fails.
namespace helpers
{
    inline void say( const std::string& s )
    {
        const auto line = s + "\n";
        DWORD n = 0;
        WriteFile( GetStdHandle( STD_OUTPUT_HANDLE ), line.data( ), static_cast< DWORD >( line.size( ) ), &n, nullptr );
    }

    // Calls f with every line, until the engine closes the pipe.
    template < typename F > void listen( F&& f )
    {
        const HANDLE in = GetStdHandle( STD_INPUT_HANDLE );
        std::string held; std::vector< char > b( 65536 ); DWORD n = 0;
        while ( ReadFile( in, b.data( ), static_cast< DWORD >( b.size( ) ), &n, nullptr ) && n )
        {
            held.append( b.data( ), n );
            std::size_t from = 0;
            for ( std::size_t at; ( at = held.find( '\n', from ) ) != std::string::npos; from = at + 1 )
            {
                auto line = held.substr( from, at - from );
                while ( !line.empty( ) && ( line.back( ) == '\r' || line.back( ) == ' ' ) ) line.pop_back( );
                if ( !line.empty( ) ) f( line );
            }
            held.erase( 0, from );
        }
    }

    inline int hand( )
    {
        say( "READY" );
        listen( [ ]( const std::string& line )
        {
            int a = 0, b = 0; unsigned flags = 0;
            if ( std::sscanf( line.c_str( ), "B %u", &flags ) == 1 ) mouse_event( flags, 0, 0, 0, 0 );
            else if ( std::sscanf( line.c_str( ), "%d %d", &a, &b ) == 2 ) { POINT p{ }; if ( GetCursorPos( &p ) ) SetCursorPos( p.x + a, p.y + b ); }
        } );
        return 0;
    }

    struct shape_t
    {
        char kind = 'e';
        double x = 0, y = 0, w = 0, h = 0, thick = 1, vx = 0, vy = 0;
        std::uint32_t stroke = 0, fill = 0;
        bool dash = false, cursor = false;
        bool looks_like( const shape_t& o ) const { return kind == o.kind && w == o.w && h == o.h && thick == o.thick && stroke == o.stroke && fill == o.fill && dash == o.dash; }
    };

    inline bool read_shape( const std::string& part, shape_t& s )
    {
        std::vector< std::string > f;
        std::stringstream in( part );
        for ( std::string v; std::getline( in, v, ',' ); ) f.push_back( v );
        if ( f.size( ) < 9 ) return false;
        const auto num = [ & ]( std::size_t i ) { return std::strtod( f[ i ].c_str( ), nullptr ); };
        const auto color = [ & ]( std::size_t i ) { return f[ i ].size( ) == 8 ? static_cast< std::uint32_t >( std::strtoul( f[ i ].c_str( ), nullptr, 16 ) ) : 0u; };
        s = { f[ 0 ] == "r" ? 'r' : 'e', num( 1 ), num( 2 ), std::clamp( num( 3 ), 1.0, 8000.0 ), std::clamp( num( 4 ), 1.0, 8000.0 ), std::clamp( num( 6 ), 1.0, 200.0 ), 0, 0, color( 5 ), color( 7 ), f[ 8 ] == "1", false };
        if ( f.size( ) >= 12 ) { s.cursor = f[ 9 ] == "c"; s.vx = num( 10 ); s.vy = num( 11 ); }
        return true;
    }

    // One small window per shape: nothing as large as the screen is ever left over the browser.
    struct slot_t
    {
        HWND window = nullptr;
        shape_t shape;
        bool painted = false;
        int x = -32000, y = -32000, pad = 0;

        void paint( const shape_t& s )
        {
            if ( painted && shape.looks_like( s ) ) return;
            shape = s; painted = true;
            pad = static_cast< int >( std::ceil( s.thick ) ) + 2;
            const int w = static_cast< int >( std::ceil( s.w ) ) + 2 * pad + 1, h = static_cast< int >( std::ceil( s.h ) ) + 2 * pad + 1;
            HDC screen = GetDC( nullptr ), memory = CreateCompatibleDC( screen );
            BITMAPINFO info{ };
            info.bmiHeader.biSize = sizeof( BITMAPINFOHEADER ); info.bmiHeader.biWidth = w; info.bmiHeader.biHeight = -h; info.bmiHeader.biPlanes = 1; info.bmiHeader.biBitCount = 32;
            void* bits = nullptr;
            const HBITMAP map = CreateDIBSection( screen, &info, DIB_RGB_COLORS, &bits, nullptr, 0 );
            if ( map && bits )
            {
                auto* p = static_cast< std::uint32_t* >( bits );
                const double cx = pad + s.w * 0.5, cy = pad + s.h * 0.5, a = s.w * 0.5, b = s.h * 0.5, mean = 0.5 * ( a + b );
                const auto channel = [ ]( std::uint32_t c, int shift ) { return static_cast< double >( c >> shift & 255 ) / 255.0; };
                for ( int j = 0; j < h; j++ )
                    for ( int i = 0; i < w; i++, p++ )
                    {
                        const double dx = i + 0.5 - cx, dy = j + 0.5 - cy;
                        double out = 0.0, along = 0.0; // distance to the edge, negative inside, and the way done along it
                        if ( s.kind == 'r' )
                        {
                            const double qx = std::fabs( dx ) - a, qy = std::fabs( dy ) - b;
                            out = qx > 0 && qy > 0 ? std::hypot( qx, qy ) : std::max( qx, qy );
                            along = qx > qy ? dy + b : dx + a;
                        }
                        else
                        {
                            const double f = std::hypot( dx / a, dy / b ), g = std::hypot( dx / ( a * a ), dy / ( b * b ) );
                            out = f < 1e-9 || g < 1e-12 ? -std::min( a, b ) : ( f - 1.0 ) * f / g;
                            along = std::atan2( dy, dx ) * mean + 4000.0;
                        }
                        const double cover = std::clamp( 0.5 - out, 0.0, 1.0 );
                        double ring = cover - std::clamp( 0.5 - ( out + s.thick ), 0.0, 1.0 );
                        if ( s.dash && std::fmod( along, 7.0 * s.thick ) > 4.0 * s.thick ) ring = 0.0;
                        const double sa = ring * channel( s.stroke, 24 ), fa = ( cover - std::max( 0.0, ring ) ) * channel( s.fill, 24 ), total = std::min( 1.0, sa + fa );
                        std::uint32_t v = static_cast< std::uint32_t >( std::lround( total * 255.0 ) ) << 24;
                        for ( const int shift : { 16, 8, 0 } ) v |= static_cast< std::uint32_t >( std::lround( std::clamp( sa * channel( s.stroke, shift ) + fa * channel( s.fill, shift ), 0.0, total ) * 255.0 ) ) << shift;
                        *p = v;
                    }
                const auto old = SelectObject( memory, map );
                POINT from{ }; SIZE size{ w, h };
                BLENDFUNCTION blend{ AC_SRC_OVER, 0, 255, AC_SRC_ALPHA };
                UpdateLayeredWindow( window, screen, nullptr, &size, memory, &from, 0, &blend, ULW_ALPHA );
                SelectObject( memory, old );
            }
            if ( map ) DeleteObject( map );
            DeleteDC( memory );
            ReleaseDC( nullptr, screen );
        }
    };

    inline int overlay( HINSTANCE instance )
    {
        WNDCLASSEXW c{ sizeof( c ) };
        c.lpfnWndProc = DefWindowProcW; c.hInstance = instance; c.lpszClassName = L"HydrogenShapes";
        RegisterClassExW( &c );
        const auto make = [ & ]
        {
            slot_t s;
            s.window = CreateWindowExW( WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE, c.lpszClassName, L"Hydrogen overlay", WS_POPUP, -32000, -32000, 4, 4, nullptr, nullptr, instance, nullptr );
            return s;
        };
        LARGE_INTEGER rate{ };
        QueryPerformanceFrequency( &rate );
        const auto now = [ & ] { LARGE_INTEGER t{ }; QueryPerformanceCounter( &t ); return 1000.0 * static_cast< double >( t.QuadPart ) / static_cast< double >( rate.QuadPart ); };

        std::mutex lock;
        std::string frame;
        bool fresh = false;
        std::vector< int > keys;
        std::atomic< bool > running = true;
        std::atomic< DWORD > browser = 0;
        std::thread reader( [ & ]
        {
            listen( [ & ]( const std::string& line )
            {
                std::lock_guard g( lock );
                if ( line[ 0 ] == 'D' ) { frame = line.substr( 1 ); fresh = true; }
                else if ( line[ 0 ] == 'P' ) browser = static_cast< DWORD >( std::strtoul( line.c_str( ) + 1, nullptr, 10 ) );
                else if ( line[ 0 ] == 'K' ) { keys.clear( ); std::stringstream in( line.substr( 1 ) ); for ( std::string v; std::getline( in, v, ',' ); ) if ( const int k = std::atoi( v.c_str( ) ); k > 0 && k < 255 ) keys.push_back( k ); }
            } );
            running = false;
        } );

        std::vector< slot_t > slots;
        std::vector< shape_t > shapes;
        std::vector< char > was( 256 );
        double shapes_at = 0.0, cursor_at = -1000.0;
        POINT last{ -99999, -99999 };
        bool front = false;
        say( "READY" );
        while ( running )
        {
            for ( MSG m; PeekMessageW( &m, nullptr, 0, 0, PM_REMOVE ); ) DispatchMessageW( &m );
            std::vector< int > watch;
            {
                std::lock_guard g( lock );
                watch = keys;
                if ( fresh )
                {
                    fresh = false; shapes.clear( ); shapes_at = now( );
                    std::stringstream in( frame );
                    shape_t s;
                    for ( std::string part; std::getline( in, part, ';' ); ) { while ( !part.empty( ) && part[ 0 ] == ' ' ) part.erase( 0, 1 ); if ( read_shape( part, s ) ) shapes.push_back( s ); }
                }
            }
            DWORD owner = 0;
            if ( const HWND w = GetForegroundWindow( ) ) GetWindowThreadProcessId( w, &owner );
            if ( const bool f = browser && owner == browser; f != front ) { front = f; say( front ? "G 1" : "G 0" ); }
            for ( const int k : watch )
            {
                const char d = front && ( GetAsyncKeyState( k ) & 0x8000 ) != 0;
                if ( d != was[ k ] ) { was[ k ] = d; say( "K " + std::to_string( k ) + ( d ? " 1" : " 0" ) ); }
            }
            POINT p{ };
            const bool has = GetCursorPos( &p ) != 0;
            if ( has && ( p.x != last.x || p.y != last.y || now( ) - cursor_at >= 200.0 ) ) { last = p; cursor_at = now( ); say( "C " + std::to_string( p.x ) + " " + std::to_string( p.y ) ); }

            const std::size_t count = front ? shapes.size( ) : 0;
            while ( slots.size( ) < count ) slots.push_back( make( ) );
            const double lead = std::clamp( now( ) - shapes_at, 0.0, 60.0 );
            for ( std::size_t i = 0; i < slots.size( ); i++ )
            {
                auto& s = slots[ i ];
                int x = -32000, y = -32000;
                if ( i < count )
                {
                    const auto& it = shapes[ i ];
                    if ( it.cursor && !has ) continue;
                    s.paint( it );
                    const double cx = it.cursor ? p.x + it.x : it.x + it.vx * lead, cy = it.cursor ? p.y + it.y : it.y + it.vy * lead;
                    x = static_cast< int >( std::lround( cx - it.w * 0.5 ) ) - s.pad; y = static_cast< int >( std::lround( cy - it.h * 0.5 ) ) - s.pad;
                }
                if ( i < count || s.x != x || s.y != y )
                {
                    s.x = x; s.y = y;
                    SetWindowPos( s.window, HWND_TOPMOST, x, y, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW ); // the engine starts this program hidden
                }
            }
            // One step per frame of the screen while there is something to draw.
            const double before = now( );
            if ( !count || FAILED( DwmFlush( ) ) || now( ) - before < 0.5 ) Sleep( count ? 6 : 15 );
        }
        reader.join( );
        for ( const auto& s : slots ) DestroyWindow( s.window );
        return 0;
    }
}
