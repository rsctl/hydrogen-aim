#pragma once
#include <windows.h>
#include <tlhelp32.h>
#include <winternl.h>
#include <cstdint>
#include <string>
#include <vector>
#include "browser_engine.hpp"

// Finds and closes the browser part, of this version or of the older one made of a script.
namespace browser_mode
{
    namespace fs = std::filesystem;

    using engine::data_folder;

    // How another program was started, as Task Manager shows it.
    inline std::wstring command_line( DWORD id )
    {
        using query_fn = LONG( NTAPI* )( HANDLE, int, PVOID, ULONG, PULONG );
        static const auto query = reinterpret_cast< query_fn >( reinterpret_cast< void* >( GetProcAddress( GetModuleHandleW( L"ntdll.dll" ), "NtQueryInformationProcess" ) ) );
        std::wstring out;
        if ( HANDLE p = OpenProcess( PROCESS_QUERY_LIMITED_INFORMATION, FALSE, id ) )
        {
            std::vector< BYTE > b( 70000 );
            ULONG n = 0;
            if ( query && query( p, 60, b.data( ), static_cast< ULONG >( b.size( ) ), &n ) >= 0 )
            {
                const auto* s = reinterpret_cast< const UNICODE_STRING* >( b.data( ) );
                if ( s->Buffer ) out.assign( s->Buffer, s->Length / sizeof( wchar_t ) );
            }
            CloseHandle( p );
        }
        // Windows without that question: the same text from the start block of the process.
        if ( out.empty( ) && query )
            if ( HANDLE p = OpenProcess( PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, FALSE, id ) )
            {
                PROCESS_BASIC_INFORMATION info{ };
                const auto get = [ & ]( std::uint64_t at, void* to, std::size_t size ) { SIZE_T got = 0; return at && ReadProcessMemory( p, reinterpret_cast< const void* >( at ), to, size, &got ) && got == size; };
                std::uint64_t params = 0;
                UNICODE_STRING text{ };
                if ( query( p, 0, &info, sizeof( info ), nullptr ) >= 0 && get( reinterpret_cast< std::uint64_t >( info.PebBaseAddress ) + 0x20, &params, 8 ) && get( params + 0x70, &text, sizeof( text ) ) && text.Length < 65000 )
                {
                    out.resize( text.Length / sizeof( wchar_t ) );
                    if ( !get( reinterpret_cast< std::uint64_t >( text.Buffer ), out.data( ), text.Length ) ) out.clear( );
                }
                CloseHandle( p );
            }
        return home::lower( out );
    }

    // Processes of the browser part. what: a piece of the command line, empty for any.
    inline std::vector< DWORD > running( const wchar_t* what )
    {
        std::vector< DWORD > out;
        const auto dir = home::lower( data_folder( ).wstring( ) );
        HANDLE s = CreateToolhelp32Snapshot( TH32CS_SNAPPROCESS, 0 );
        if ( dir.empty( ) || s == INVALID_HANDLE_VALUE ) return out;
        PROCESSENTRY32W e{ }; e.dwSize = sizeof( e );
        for ( BOOL ok = Process32FirstW( s, &e ); ok; ok = Process32NextW( s, &e ) )
        {
            const auto name = home::lower( e.szExeFile );
            const bool may = name == L"node.exe" || name == L"powershell.exe" || name == L"brave.exe" || name == L"chrome.exe" || name == L"msedge.exe" || name == L"opera.exe" || name == L"vivaldi.exe" || name == L"chromium.exe";
            if ( !may || e.th32ProcessID == GetCurrentProcessId( ) ) continue;
            const auto line = command_line( e.th32ProcessID );
            if ( line.find( dir + L"\\" ) != std::wstring::npos && ( !*what || line.find( what ) != std::wstring::npos ) ) out.push_back( e.th32ProcessID );
        }
        CloseHandle( s );
        return out;
    }

    // One mode at a time. It is asked to stop first, so the browser saves its logins; whatever is left is ended.
    inline bool close( )
    {
        if ( running( L"gui-server.js" ).empty( ) && running( L"tracker.js" ).empty( ) && running( L"host.js" ).empty( ) ) return false;
        const auto flag = data_folder( ) / L"stop.flag";
        home::write( flag, "stop" );
        for ( int i = 0; i < 50 && !running( L"tracker.js" ).empty( ); i++ ) Sleep( 100 );
        for ( int pass = 0; pass < 3; pass++ )
        {
            const auto left = running( L"" );
            if ( left.empty( ) ) break;
            for ( const DWORD id : left )
                if ( HANDLE p = OpenProcess( PROCESS_TERMINATE | SYNCHRONIZE, FALSE, id ) ) { TerminateProcess( p, 0 ); WaitForSingleObject( p, 2000 ); CloseHandle( p ); }
        }
        std::error_code ec;
        fs::remove( flag, ec );
        return true;
    }
}
