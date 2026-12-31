#pragma once
#include <windows.h>
#include <array>
#include <atomic>
#include <cstdint>
#include <deque>
#include <mutex>
#include <thread>
#include "home_folder.hpp"
#include "json.hpp"
extern "C" {
#include "xz/xz.h"
}

// The part that talks to the browser: Node.js with its programs, carried inside this exe and unpacked once.
// Nothing is downloaded and nothing is installed in Windows.
namespace engine
{
    namespace fs = std::filesystem;

    inline fs::path data_folder( ) { const auto p = home::local_folder( ); return p.empty( ) ? p : p / L"BraveGUITracker"; }
    inline fs::path folder( ) { return data_folder( ) / L"engine"; }
    inline fs::path node( ) { return folder( ) / L"node.exe"; }
    inline fs::path host( ) { return folder( ) / L"app" / L"host.js"; }

    struct packed_t { const std::uint8_t* data = nullptr; std::size_t size = 0; };

    inline packed_t packed( )
    {
        const HRSRC r = FindResourceW( nullptr, L"BROWSER_ENGINE", RT_RCDATA );
        const HGLOBAL g = r ? LoadResource( nullptr, r ) : nullptr;
        return { g ? static_cast< const std::uint8_t* >( LockResource( g ) ) : nullptr, r ? SizeofResource( nullptr, r ) : 0 };
    }

    // Says which engine is unpacked: a different exe carries a different one.
    inline std::string name_of( const packed_t& p ) { xz_crc32_init( ); char b[ 40 ]; std::snprintf( b, sizeof b, "%zu-%08x", p.size, static_cast< unsigned >( xz_crc32( p.data, p.size, 0 ) ) ); return b; }

    inline bool ready( const std::string& name )
    {
        std::error_code ec;
        return home::read( folder( ) / L"version.txt" ) == name && fs::exists( node( ), ec ) && fs::exists( host( ), ec );
    }

    // Reads a tar as it comes out of the decoder.
    class untar_t
    {
    public:
        explicit untar_t( fs::path to ) : to_( std::move( to ) ) { }
        const char* error = nullptr;

        bool feed( const std::uint8_t* p, std::size_t n )
        {
            while ( n )
            {
                if ( left_ )
                {
                    const std::size_t k = std::min< std::uint64_t >( n, left_ ), real = std::min< std::uint64_t >( k, left_ > pad_ ? left_ - pad_ : 0 );
                    if ( real && out_.is_open( ) ) { out_.write( reinterpret_cast< const char* >( p ), static_cast< std::streamsize >( real ) ); if ( !out_ ) return fail( "the disk is full or the folder cannot be written" ); }
                    left_ -= k; p += k; n -= k;
                    if ( !left_ && out_.is_open( ) ) { out_.close( ); if ( !out_ ) return fail( "the disk is full or the folder cannot be written" ); }
                    continue;
                }
                const std::size_t k = std::min< std::size_t >( n, 512 - have_ );
                std::copy( p, p + k, head_.begin( ) + have_ );
                have_ += k; p += k; n -= k;
                if ( have_ == 512 ) { have_ = 0; if ( !entry( ) ) return false; }
            }
            return true;
        }

    private:
        bool fail( const char* why ) { error = why; return false; }
        std::string field( int at, int size ) const { std::string s( reinterpret_cast< const char* >( head_.data( ) ) + at, size ); return s.substr( 0, s.find( '\0' ) ); }

        bool entry( )
        {
            if ( std::all_of( head_.begin( ), head_.end( ), [ ]( std::uint8_t c ) { return c == 0; } ) ) return true;
            const std::string prefix = field( 345, 155 ), name = ( prefix.empty( ) ? "" : prefix + "/" ) + field( 0, 100 );
            const std::uint64_t size = std::strtoull( field( 124, 12 ).c_str( ), nullptr, 8 );
            const char type = static_cast< char >( head_[ 156 ] );
            const fs::path rel = fs::path( std::u8string( name.begin( ), name.end( ) ) ).lexically_normal( );
            if ( rel.is_absolute( ) || rel.has_root_name( ) || ( !rel.empty( ) && *rel.begin( ) == L".." ) ) return fail( "the engine inside the program is damaged" );
            std::error_code ec;
            if ( type == '5' ) fs::create_directories( to_ / rel, ec );
            else if ( type == '0' || type == '\0' )
            {
                fs::create_directories( ( to_ / rel ).parent_path( ), ec );
                out_.open( to_ / rel, std::ios::binary | std::ios::trunc );
                if ( !out_ ) return fail( "the engine folder cannot be written" );
                if ( !size ) out_.close( );
            }
            left_ = ( size + 511 ) / 512 * 512;
            pad_ = left_ - size;
            return true;
        }

        fs::path to_;
        std::array< std::uint8_t, 512 > head_{ };
        std::size_t have_ = 0;
        std::uint64_t left_ = 0, pad_ = 0;
        std::ofstream out_;
    };

    // What the older version, the one made of a script, had here. The settings, configs and logins stay.
    inline void remove_old_version( )
    {
        std::error_code ec;
        for ( const wchar_t* n : { L"app", L"node_modules", L"gui-profile", L"gui-profile-v5", L"gui-profile-v8", L"package.json", L"package-lock.json", L"gui-ready.json", L"gui.log", L"gui.err.log", L"engine.new" } )
            fs::remove_all( data_folder( ) / n, ec );
    }

    // Returns why it could not, or nullptr. progress goes from 0 to 1.
    inline const char* unpack( std::atomic< float >& progress )
    {
        const auto p = packed( );
        if ( !p.data ) return "the browser engine is missing from this program";
        const auto name = name_of( p );
        if ( ready( name ) ) return nullptr;
        std::error_code ec;
        const auto to = data_folder( ) / L"engine.new";
        remove_old_version( );
        fs::create_directories( to, ec );
        if ( ec ) return "the engine folder cannot be written";
        xz_dec* d = xz_dec_init( XZ_DYNALLOC, 1u << 26 );
        if ( !d ) return "there is not enough memory";
        untar_t tar( to );
        std::vector< std::uint8_t > out( 1u << 20 );
        xz_buf b{ };
        b.in = p.data; b.in_size = p.size; b.out = out.data( ); b.out_size = out.size( );
        xz_ret r = XZ_OK;
        while ( r == XZ_OK )
        {
            r = xz_dec_run( d, &b );
            if ( ( r == XZ_OK || r == XZ_STREAM_END ) && !tar.feed( out.data( ), b.out_pos ) ) break;
            b.out_pos = 0;
            progress = static_cast< float >( static_cast< double >( b.in_pos ) / static_cast< double >( b.in_size ) );
        }
        xz_dec_end( d );
        if ( tar.error ) return tar.error;
        if ( r != XZ_STREAM_END ) return "the engine inside the program is damaged";
        if ( !home::write( to / L"version.txt", name ) ) return "the engine folder cannot be written";
        // An antivirus can be looking at the new files for a moment.
        for ( int i = 0; i < 50; i++ )
        {
            fs::remove_all( folder( ), ec );
            ec.clear( );
            fs::rename( to, folder( ), ec );
            if ( !ec ) return ready( name ) ? nullptr : "the antivirus removed a file of the engine";
            Sleep( 100 );
        }
        return "the engine folder is in use by another program";
    }

    // The process of the engine, and the lines that go to it and come from it.
    class process_t
    {
    public:
        ~process_t( ) { finish( 0 ); }

        const char* start( const fs::path& exe )
        {
            finish( 0 );
            SetEnvironmentVariableW( L"HYDROGEN_EXE", exe.c_str( ) );
            SetEnvironmentVariableW( L"HYDROGEN_DIR", data_folder( ).c_str( ) );
            SetEnvironmentVariableW( L"NODE_OPTIONS", nullptr );
            SECURITY_ATTRIBUTES open{ sizeof( open ), nullptr, TRUE };
            HANDLE child_in = nullptr, child_out = nullptr;
            if ( !CreatePipe( &child_in, &in_, &open, 1u << 20 ) || !CreatePipe( &out_, &child_out, &open, 1u << 20 ) ) return "Windows could not open the pipes of the engine";
            SetHandleInformation( in_, HANDLE_FLAG_INHERIT, 0 );
            SetHandleInformation( out_, HANDLE_FLAG_INHERIT, 0 );
            HANDLE errors = CreateFileW( ( data_folder( ) / L"engine-error.log" ).c_str( ), GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &open, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, nullptr );
            STARTUPINFOW si{ };
            si.cb = sizeof( si ); si.dwFlags = STARTF_USESTDHANDLES; si.hStdInput = child_in; si.hStdOutput = child_out; si.hStdError = errors;
            PROCESS_INFORMATION pi{ };
            std::wstring line = L"\"" + node( ).wstring( ) + L"\" \"" + host( ).wstring( ) + L"\"";
            const BOOL ok = CreateProcessW( node( ).c_str( ), line.data( ), nullptr, nullptr, TRUE, CREATE_NO_WINDOW, nullptr, data_folder( ).c_str( ), &si, &pi );
            CloseHandle( child_in ); CloseHandle( child_out );
            if ( errors != INVALID_HANDLE_VALUE ) CloseHandle( errors );
            if ( !ok ) { finish( 0 ); return "Windows could not start the engine: an antivirus may have blocked it"; }
            CloseHandle( pi.hThread );
            process_ = pi.hProcess;
            read_ = false;
            reader_ = std::thread( [ this ]
            {
                std::string held; std::vector< char > b( 65536 ); DWORD n = 0;
                while ( ReadFile( out_, b.data( ), static_cast< DWORD >( b.size( ) ), &n, nullptr ) && n )
                {
                    held.append( b.data( ), n );
                    std::size_t from = 0;
                    for ( std::size_t at; ( at = held.find( '\n', from ) ) != std::string::npos; from = at + 1 )
                    {
                        json_t v;
                        if ( json_t::parse( held.substr( from, at - from ), v ) ) { std::lock_guard g( lock_ ); lines_.push_back( std::move( v ) ); }
                    }
                    held.erase( 0, from );
                }
                read_ = true;
            } );
            return nullptr;
        }

        bool alive( ) const { return process_ && WaitForSingleObject( process_, 0 ) == WAIT_TIMEOUT; }
        bool take( json_t& v ) { std::lock_guard g( lock_ ); if ( lines_.empty( ) ) return false; v = std::move( lines_.front( ) ); lines_.pop_front( ); return true; }

        void send( const json_t& v )
        {
            const auto s = v.write( ) + "\n";
            DWORD n = 0;
            if ( in_ ) WriteFile( in_, s.data( ), static_cast< DWORD >( s.size( ) ), &n, nullptr );
        }

        // Asked to end first, so the browser saves its logins.
        void finish( DWORD wait )
        {
            if ( in_ ) { CloseHandle( in_ ); in_ = nullptr; }
            if ( process_ )
            {
                if ( WaitForSingleObject( process_, wait ) != WAIT_OBJECT_0 ) TerminateProcess( process_, 0 );
                WaitForSingleObject( process_, 1000 );
                CloseHandle( process_ );
                process_ = nullptr;
            }
            // Its children can keep the pipe open.
            if ( reader_.joinable( ) )
            {
                for ( int i = 0; i < 200 && !read_; i++ ) { if ( i > 5 ) CancelSynchronousIo( reinterpret_cast< HANDLE >( reader_.native_handle( ) ) ); Sleep( 10 ); }
                reader_.join( );
            }
            if ( out_ ) { CloseHandle( out_ ); out_ = nullptr; }
        }

    private:
        HANDLE process_ = nullptr, in_ = nullptr, out_ = nullptr;
        std::thread reader_;
        std::atomic< bool > read_ = false;
        std::mutex lock_;
        std::deque< json_t > lines_;
    };
}
