#pragma once
#include <windows.h>
#include <tlhelp32.h>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>

// Installing: the program lives in a folder called Hydrogen next to where it was opened.
// Opening a new copy closes the one that is running, removes its folder and keeps its settings.
// It also takes the place of kvk_aim, the program that had only the KovaaK's part.
namespace home
{
    namespace fs = std::filesystem;

    inline constexpr const wchar_t* folder_name = L"Hydrogen";
    inline constexpr const wchar_t* exe_name = L"Hydrogen.exe";
    inline constexpr const wchar_t* script_name = L"browser-aiming.ps1";
    inline constexpr const wchar_t* settings_name = L"kvk_aim.ini";
    inline constexpr const wchar_t* log_name = L"kvk_aim_log.csv";
    inline constexpr const wchar_t* runs_name = L"kvk_runs.csv";
    inline constexpr const wchar_t* old_runs_name = L"kvk_aim_runs.csv"; // until 3.0, with other columns

    inline std::wstring lower( std::wstring s ) { for ( auto& c : s ) if ( c >= L'A' && c <= L'Z' ) c = static_cast< wchar_t >( c + 32 ); return s; }
    inline bool program( const std::wstring& name, const wchar_t* start ) { const auto n = lower( name ); return n.rfind( start, 0 ) == 0 && n.size( ) > 4 && n.substr( n.size( ) - 4 ) == L".exe"; }

    inline fs::path local_folder( )
    {
        std::wstring v( 1024, L'\0' );
        v.resize( std::min< DWORD >( GetEnvironmentVariableW( L"LOCALAPPDATA", v.data( ), static_cast< DWORD >( v.size( ) ) ), 1023 ) );
        return v;
    }

    // Kept outside the program folder, so it survives a new version opened from anywhere.
    inline fs::path keep( )
    {
        const auto local = local_folder( );
        if ( local.empty( ) ) return { };
        std::error_code ec;
        fs::create_directories( local / folder_name, ec );
        return local / folder_name;
    }

    inline std::string read( const fs::path& p ) { std::ifstream in( p, std::ios::binary ); return { std::istreambuf_iterator< char >( in ), { } }; }

    // Written beside and then swapped, so a crash or a shutdown cannot leave half a file.
    inline bool write( const fs::path& p, const std::string& text )
    {
        auto part = p; part += L".new";
        { std::ofstream out( part, std::ios::binary | std::ios::trunc ); out << text; out.flush( ); if ( !out ) return false; }
        return MoveFileExW( part.c_str( ), p.c_str( ), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH ) != 0;
    }

    struct windows_t { DWORD id; std::vector< HWND > found; };

    inline BOOL CALLBACK find_ours( HWND w, LPARAM p )
    {
        auto& f = *reinterpret_cast< windows_t* >( p );
        DWORD owner = 0; wchar_t name[ 32 ]{ };
        GetWindowThreadProcessId( w, &owner );
        if ( owner == f.id && GetClassNameW( w, name, 32 ) && ( !wcscmp( name, L"LogicOverlay" ) || !wcscmp( name, L"HydrogenSelector" ) || !wcscmp( name, L"HydrogenBrowser" ) ) ) f.found.push_back( w );
        return TRUE;
    }

    // Every other copy: first asked to close, so it saves what it had, then ended.
    // Other programs can be called hydrogen too, so that name alone is not enough: it must have one of our windows.
    inline int close_others( std::vector< fs::path >& folders )
    {
        int closed = 0;
        const DWORD me = GetCurrentProcessId( );
        HANDLE s = CreateToolhelp32Snapshot( TH32CS_SNAPPROCESS, 0 );
        if ( s == INVALID_HANDLE_VALUE ) return 0;
        std::vector< std::pair< DWORD, bool > > list;
        PROCESSENTRY32W e{ }; e.dwSize = sizeof( e );
        for ( BOOL ok = Process32FirstW( s, &e ); ok; ok = Process32NextW( s, &e ) )
        {
            if ( e.th32ProcessID == me ) continue;
            if ( program( e.szExeFile, L"kvk_aim" ) ) list.push_back( { e.th32ProcessID, true } );
            else if ( program( e.szExeFile, L"hydrogen" ) ) list.push_back( { e.th32ProcessID, false } );
        }
        CloseHandle( s );
        for ( const auto& [ id, sure ] : list )
        {
            windows_t w{ id, { } };
            EnumWindows( find_ours, reinterpret_cast< LPARAM >( &w ) );
            if ( !sure && w.found.empty( ) ) continue;
            HANDLE p = OpenProcess( SYNCHRONIZE | PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id );
            if ( !p ) continue;
            std::wstring path( 32768, L'\0' ); DWORD n = static_cast< DWORD >( path.size( ) );
            if ( QueryFullProcessImageNameW( p, 0, path.data( ), &n ) )
            {
                path.resize( n );
                const auto f = fs::path( path ).parent_path( );
                folders.push_back( f ); folders.push_back( f / L"kvk_aim" ); folders.push_back( f / folder_name );
            }
            // The browser part closes its browser first, and that one saves its logins.
            wchar_t kind[ 32 ]{ };
            const bool browser = std::any_of( w.found.begin( ), w.found.end( ), [ & ]( HWND h ) { return GetClassNameW( h, kind, 32 ) && !wcscmp( kind, L"HydrogenBrowser" ); } );
            for ( const HWND h : w.found ) PostMessageW( h, WM_CLOSE, 0, 0 );
            if ( WaitForSingleObject( p, browser ? 12000 : 1500 ) != WAIT_OBJECT_0 ) { TerminateProcess( p, 0 ); WaitForSingleObject( p, 3000 ); }
            CloseHandle( p );
            closed++;
        }
        return closed;
    }

    // A folder of this program, and not one that only has the same name.
    inline bool installed( const fs::path& folder )
    {
        std::error_code ec;
        const auto name = lower( folder.filename( ).wstring( ) );
        if ( name == L"kvk_aim" ) return fs::is_directory( folder, ec );
        return name == lower( folder_name ) && ( fs::exists( folder / settings_name, ec ) || fs::exists( folder / script_name, ec ) );
    }

    // Only the files of this program are deleted. The folder goes with them when nothing else is inside.
    inline void remove_install( const fs::path& folder )
    {
        std::error_code ec;
        if ( folder.empty( ) || !installed( folder ) ) return;
        std::vector< fs::path > gone;
        for ( const auto& f : fs::directory_iterator( folder, ec ) )
        {
            const auto n = lower( f.path( ).filename( ).wstring( ) );
            if ( program( n, L"kvk_aim" ) || n == lower( exe_name ) || n == settings_name || n == std::wstring( settings_name ) + L".new" || n == log_name || n == runs_name || n == old_runs_name || n == script_name || n == std::wstring( script_name ) + L".new" ) gone.push_back( f.path( ) );
        }
        for ( const auto& f : gone ) for ( int i = 0; i < 20 && fs::exists( f, ec ) && !fs::remove( f, ec ); i++ ) Sleep( 100 );
        fs::remove( folder, ec );
    }

    struct place_t { fs::path folder, keep, exe; std::string settings; int closed = 0; bool replaced = false; };

    inline place_t install( const fs::path& self )
    {
        std::error_code ec;
        place_t out;
        out.keep = keep( );
        std::vector< fs::path > before;
        out.closed = close_others( before );
        const fs::path here = self.parent_path( );
        const bool inside = lower( here.filename( ).wstring( ) ) == lower( folder_name );
        const fs::path target = inside ? here : here / folder_name;
        const fs::path old_keep = local_folder( ).empty( ) ? fs::path{ } : local_folder( ) / L"kvk_aim";
        before.push_back( here / L"kvk_aim" );

        for ( const auto& k : { out.keep, old_keep } )
            if ( const auto text = k.empty( ) ? std::string{ } : read( k / L"installed.txt" ); !text.empty( ) ) before.push_back( fs::path( std::u8string( text.begin( ), text.end( ) ) ) );

        // The settings used last, wherever they are.
        fs::file_time_type newest{ };
        std::vector< fs::path > places{ target / settings_name, here / settings_name };
        for ( const auto& b : before ) places.push_back( b / settings_name );
        for ( const auto& k : { out.keep, old_keep } ) if ( !k.empty( ) ) places.push_back( k / settings_name );
        for ( const auto& p : places )
        {
            const auto when = fs::last_write_time( p, ec );
            if ( ec || ( !out.settings.empty( ) && when <= newest ) ) continue;
            if ( auto text = read( p ); !text.empty( ) ) { out.settings = std::move( text ); newest = when; }
        }

        // The list of runs goes along to the new folder.
        std::string runs, old_runs;
        for ( const auto& p : places ) if ( runs.empty( ) ) runs = read( p.parent_path( ) / runs_name );
        for ( const auto& p : places ) if ( old_runs.empty( ) ) old_runs = read( p.parent_path( ) / old_runs_name );

        const auto same = [ & ]( const fs::path& a, const fs::path& b ) { std::error_code e; return a == b || fs::equivalent( a, b, e ); };
        if ( !inside && installed( target ) ) { remove_install( target ); out.replaced = true; }
        for ( const auto& b : before ) if ( !b.empty( ) && !same( b, target ) && !same( b, here ) && installed( b ) ) { remove_install( b ); out.replaced = true; }

        out.folder = here;
        out.exe = self;
        // A folder of somebody else's Hydrogen is left as it is, and this copy works where it was opened.
        if ( !inside && !fs::exists( target / exe_name, ec ) )
        {
            fs::create_directories( target, ec );
            if ( fs::is_directory( target, ec ) )
            {
                out.folder = target;
                // Windows lets a running program be moved inside the same drive, so there is no need to restart.
                fs::rename( self, target / exe_name, ec );
                if ( !ec ) out.exe = target / exe_name;
                fs::remove( here / settings_name, ec );
            }
        }
        if ( !out.settings.empty( ) ) write( out.folder / settings_name, out.settings );
        if ( !runs.empty( ) && !fs::exists( out.folder / runs_name, ec ) ) write( out.folder / runs_name, runs );
        if ( !old_runs.empty( ) && !fs::exists( out.folder / old_runs_name, ec ) ) write( out.folder / old_runs_name, old_runs );
        if ( !out.keep.empty( ) )
        {
            const auto u = out.folder.u8string( );
            write( out.keep / L"installed.txt", std::string( u.begin( ), u.end( ) ) );
            if ( !out.settings.empty( ) ) write( out.keep / settings_name, out.settings );
            if ( !old_keep.empty( ) ) { fs::remove( old_keep / settings_name, ec ); fs::remove( old_keep / L"installed.txt", ec ); fs::remove( old_keep, ec ); }
        }
        return out;
    }

    inline void save( const place_t& p, const std::string& text )
    {
        write( p.folder / settings_name, text );
        if ( !p.keep.empty( ) ) write( p.keep / settings_name, text );
    }
}
