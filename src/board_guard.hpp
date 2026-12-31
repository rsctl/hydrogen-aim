#pragma once
#include <algorithm>
#include <atomic>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <string>

// KovaaK's has an option for testing programs like this one: "Don't submit any scores to Leaderboard" (Settings, Misc).
// The ranking is for people who play by hand, so a challenge is only played here with that option on; freeplay sends nothing and is always played.
// It is read from the settings file that the game keeps up to date. Nothing is written, and the option is never changed from here.
namespace board
{
    enum class state_t { unknown, sent, kept }; // kept: the scores stay on this computer

    inline constexpr const char* file_name = "PrimaryUserSettings.json";

    // Plain text, or UTF-16 when a name in the file needs it.
    inline state_t parse( std::string text )
    {
        text.erase( std::remove( text.begin( ), text.end( ), '\0' ), text.end( ) );
        const std::string key = "LeaderboardGlobalDontSubmit\"";
        auto at = text.find( key );
        if ( at == std::string::npos ) return state_t::unknown;
        at = text.find_first_not_of( " \t\r\n:", at + key.size( ) );
        if ( at == std::string::npos ) return state_t::unknown;
        if ( text.compare( at, 4, "true" ) == 0 || text[ at ] == '1' ) return state_t::kept;
        if ( text.compare( at, 5, "false" ) == 0 || text[ at ] == '0' ) return state_t::sent;
        return state_t::unknown;
    }

    // The settings are in Saved\SaveGames, some folders above the exe of the game. local: the folder of the programs of this user, the other place Unreal uses.
    inline std::filesystem::path find( const std::filesystem::path& exe, const std::filesystem::path& local )
    {
        std::error_code e;
        const auto in = [ & ]( const std::filesystem::path& at ) { const auto f = at / "Saved" / "SaveGames" / file_name; return std::filesystem::exists( f, e ) ? f : std::filesystem::path{ }; };
        auto at = exe.parent_path( );
        for ( int i = 0; i < 6 && !at.empty( ); i++ )
        {
            if ( auto f = in( at ); !f.empty( ) ) return f;
            if ( at == at.parent_path( ) ) break;
            at = at.parent_path( );
        }
        return local.empty( ) ? std::filesystem::path{ } : in( local / "FPSAimTrainer" );
    }

    class guard_t
    {
    public:
        guard_t( std::filesystem::path exe, std::filesystem::path local ) : exe_( std::move( exe ) ), local_( std::move( local ) ) { }

        // Once per second is enough: the file is only read again when it has changed.
        state_t look( )
        {
            std::error_code e;
            if ( file_.empty( ) || !std::filesystem::exists( file_, e ) ) { file_ = find( exe_, local_ ); when_ = { }; }
            if ( file_.empty( ) ) return state_ = state_t::unknown;
            const auto when = std::filesystem::last_write_time( file_, e );
            if ( !e && when == when_ && state_ != state_t::unknown ) return state_;
            std::ifstream in( file_, std::ios::binary );
            const auto now = in ? parse( { std::istreambuf_iterator< char >( in ), { } } ) : state_t::unknown;
            // The game may be writing it at this moment: what was known stays for a few looks.
            if ( now == state_t::unknown && ++failed_ < 4 && state_ != state_t::unknown ) return state_;
            if ( now != state_t::unknown ) { failed_ = 0; when_ = when; }
            return state_ = now;
        }

    private:
        std::filesystem::path exe_, local_, file_;
        std::filesystem::file_time_type when_{ };
        state_t state_ = state_t::unknown;
        int failed_ = 0;
    };
}
