#pragma once
#include <algorithm>
#include <cctype>
#include <istream>
#include <map>
#include <string>

// The key KovaaK's has for "Reset Session", taken from its own Input.ini. Only read, never written.
namespace game_keys
{
    // Unreal's name of a key, as a Windows virtual-key code. 0 when it is not a keyboard key.
    inline int code( const std::string& name )
    {
        if ( name.size( ) == 1 && std::isalnum( static_cast< unsigned char >( name[ 0 ] ) ) ) return std::toupper( static_cast< unsigned char >( name[ 0 ] ) );
        if ( name.size( ) >= 2 && name.size( ) <= 3 && name[ 0 ] == 'F' && std::isdigit( static_cast< unsigned char >( name[ 1 ] ) ) ) { const int n = std::atoi( name.c_str( ) + 1 ); return n >= 1 && n <= 12 ? 0x6F + n : 0; }
        static const std::map< std::string, int > known{
            { "Zero", '0' }, { "One", '1' }, { "Two", '2' }, { "Three", '3' }, { "Four", '4' }, { "Five", '5' }, { "Six", '6' }, { "Seven", '7' }, { "Eight", '8' }, { "Nine", '9' },
            { "NumPadZero", 0x60 }, { "NumPadOne", 0x61 }, { "NumPadTwo", 0x62 }, { "NumPadThree", 0x63 }, { "NumPadFour", 0x64 }, { "NumPadFive", 0x65 }, { "NumPadSix", 0x66 }, { "NumPadSeven", 0x67 }, { "NumPadEight", 0x68 }, { "NumPadNine", 0x69 },
            { "Multiply", 0x6A }, { "Add", 0x6B }, { "Subtract", 0x6D }, { "Decimal", 0x6E }, { "Divide", 0x6F },
            { "SpaceBar", 0x20 }, { "Tab", 0x09 }, { "Enter", 0x0D }, { "BackSpace", 0x08 }, { "CapsLock", 0x14 }, { "Escape", 0x1B }, { "Pause", 0x13 },
            { "Insert", 0x2D }, { "Delete", 0x2E }, { "Home", 0x24 }, { "End", 0x23 }, { "PageUp", 0x21 }, { "PageDown", 0x22 }, { "Left", 0x25 }, { "Up", 0x26 }, { "Right", 0x27 }, { "Down", 0x28 },
            { "LeftShift", 0xA0 }, { "RightShift", 0xA1 }, { "LeftControl", 0xA2 }, { "RightControl", 0xA3 }, { "LeftAlt", 0xA4 }, { "RightAlt", 0xA5 },
            { "Semicolon", 0xBA }, { "Equals", 0xBB }, { "Comma", 0xBC }, { "Hyphen", 0xBD }, { "Underscore", 0xBD }, { "Period", 0xBE }, { "Slash", 0xBF }, { "Tilde", 0xC0 }, { "LeftBracket", 0xDB }, { "Backslash", 0xDC }, { "RightBracket", 0xDD }, { "Apostrophe", 0xDE }, { "Quote", 0xDE } };
        const auto it = known.find( name );
        return it == known.end( ) ? 0 : it->second;
    }

    inline int reset( std::istream& in )
    {
        int best = 0, found = 0;
        for ( std::string line; std::getline( in, line ); )
        {
            const auto part = [ & ]( const char* key ) -> std::string
            {
                auto at = line.find( key );
                if ( at == std::string::npos ) return { };
                at += std::string( key ).size( );
                std::string v = line.substr( at, line.find_first_of( ",)\r", at ) - at );
                v.erase( std::remove( v.begin( ), v.end( ), '"' ), v.end( ) );
                return v;
            };
            if ( line.find( "ActionMappings" ) == std::string::npos || line[ 0 ] == '-' || line[ 0 ] == ';' ) continue;
            std::string action;
            for ( const char c : part( "ActionName=" ) ) if ( std::isalpha( static_cast< unsigned char >( c ) ) ) action += static_cast< char >( std::tolower( static_cast< unsigned char >( c ) ) );
            const int rank = action.find( "resetsession" ) != std::string::npos ? 4 : action.find( "restartchallenge" ) != std::string::npos || action.find( "resetchallenge" ) != std::string::npos ? 3
                : action.find( "restart" ) != std::string::npos ? 2 : action.rfind( "reset", 0 ) == 0 ? 1 : 0;
            const int key = rank ? code( part( ",Key=" ) ) : 0;
            if ( key && rank >= best ) { best = rank; found = key; }
        }
        return found;
    }
}
