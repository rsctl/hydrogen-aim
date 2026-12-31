#pragma once
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <string>
#include <utility>
#include <vector>

// Just enough JSON to talk with the browser engine, one object per line.
struct json_t
{
    enum class kind_t { none, boolean, number, text, list, object };
    kind_t kind = kind_t::none;
    double number = 0.0;
    std::string text;
    std::vector< json_t > list;
    std::vector< std::pair< std::string, json_t > > fields;

    json_t( ) = default;
    json_t( bool v ) : kind( kind_t::boolean ), number( v ) { }
    json_t( double v ) : kind( kind_t::number ), number( v ) { }
    json_t( const std::string& v ) : kind( kind_t::text ), text( v ) { }
    json_t( const char* v ) : kind( kind_t::text ), text( v ) { }

    bool on( ) const { return number != 0.0; }
    const json_t& operator[ ]( const char* k ) const
    {
        static const json_t empty;
        for ( const auto& f : fields ) if ( f.first == k ) return f.second;
        return empty;
    }
    const json_t& at( std::size_t i ) const { static const json_t empty; return i < list.size( ) ? list[ i ] : empty; }

    static void quote( std::string& out, const std::string& s )
    {
        out += '"';
        for ( const char c : s )
        {
            if ( c == '"' || c == '\\' ) { out += '\\'; out += c; }
            else if ( static_cast< unsigned char >( c ) < 0x20 ) { char b[ 8 ]; std::snprintf( b, sizeof b, "\\u%04x", c ); out += b; }
            else out += c;
        }
        out += '"';
    }

    std::string write( ) const
    {
        std::string o;
        switch ( kind )
        {
        case kind_t::none: return "null";
        case kind_t::boolean: return on( ) ? "true" : "false";
        case kind_t::number: { char b[ 40 ]; std::snprintf( b, sizeof b, "%.10g", number ); return b; }
        case kind_t::text: quote( o, text ); return o;
        case kind_t::list: o = "["; for ( std::size_t i = 0; i < list.size( ); i++ ) { if ( i ) o += ','; o += list[ i ].write( ); } return o + "]";
        case kind_t::object: o = "{"; for ( std::size_t i = 0; i < fields.size( ); i++ ) { if ( i ) o += ','; quote( o, fields[ i ].first ); o += ':'; o += fields[ i ].second.write( ); } return o + "}";
        }
        return o;
    }

    static bool parse( const std::string& s, json_t& out ) { std::size_t i = 0; return value( s, i, out, 0 ); }

private:
    static void blank( const std::string& s, std::size_t& i ) { while ( i < s.size( ) && ( s[ i ] == ' ' || s[ i ] == '\t' || s[ i ] == '\r' || s[ i ] == '\n' ) ) i++; }

    static void utf8( std::string& o, unsigned c )
    {
        if ( c < 0x80 ) o += static_cast< char >( c );
        else if ( c < 0x800 ) { o += static_cast< char >( 0xC0 | c >> 6 ); o += static_cast< char >( 0x80 | ( c & 63 ) ); }
        else if ( c < 0x10000 ) { o += static_cast< char >( 0xE0 | c >> 12 ); o += static_cast< char >( 0x80 | ( c >> 6 & 63 ) ); o += static_cast< char >( 0x80 | ( c & 63 ) ); }
        else { o += static_cast< char >( 0xF0 | c >> 18 ); o += static_cast< char >( 0x80 | ( c >> 12 & 63 ) ); o += static_cast< char >( 0x80 | ( c >> 6 & 63 ) ); o += static_cast< char >( 0x80 | ( c & 63 ) ); }
    }

    static bool string( const std::string& s, std::size_t& i, std::string& o )
    {
        const auto hex = [ & ]( unsigned& v ) { if ( i + 4 > s.size( ) ) return false; v = static_cast< unsigned >( std::strtoul( s.substr( i, 4 ).c_str( ), nullptr, 16 ) ); i += 4; return true; };
        for ( i++; i < s.size( ); )
        {
            const char c = s[ i++ ];
            if ( c == '"' ) return true;
            if ( c != '\\' ) { o += c; continue; }
            if ( i >= s.size( ) ) return false;
            const char e = s[ i++ ];
            if ( e == 'u' )
            {
                unsigned v = 0, low = 0;
                if ( !hex( v ) ) return false;
                if ( v >= 0xD800 && v < 0xDC00 && i + 1 < s.size( ) && s[ i ] == '\\' && s[ i + 1 ] == 'u' ) { i += 2; if ( !hex( low ) ) return false; v = 0x10000 + ( ( v - 0xD800 ) << 10 ) + ( low - 0xDC00 ); }
                utf8( o, v );
            }
            else o += e == 'n' ? '\n' : e == 't' ? '\t' : e == 'r' ? '\r' : e == 'b' ? '\b' : e == 'f' ? '\f' : e;
        }
        return false;
    }

    static bool value( const std::string& s, std::size_t& i, json_t& o, int depth )
    {
        blank( s, i );
        if ( i >= s.size( ) || depth > 32 ) return false;
        const char c = s[ i ];
        if ( c == '"' ) { o.kind = kind_t::text; return string( s, i, o.text ); }
        if ( c == '[' || c == '{' )
        {
            const bool object = c == '{';
            o.kind = object ? kind_t::object : kind_t::list;
            i++;
            blank( s, i );
            if ( i < s.size( ) && s[ i ] == ( object ? '}' : ']' ) ) { i++; return true; }
            while ( i < s.size( ) )
            {
                json_t v; std::string k;
                if ( object )
                {
                    blank( s, i );
                    if ( i >= s.size( ) || s[ i ] != '"' || !string( s, i, k ) ) return false;
                    blank( s, i );
                    if ( i >= s.size( ) || s[ i++ ] != ':' ) return false;
                }
                if ( !value( s, i, v, depth + 1 ) ) return false;
                if ( object ) o.fields.emplace_back( std::move( k ), std::move( v ) ); else o.list.push_back( std::move( v ) );
                blank( s, i );
                if ( i >= s.size( ) ) return false;
                const char e = s[ i++ ];
                if ( e == ( object ? '}' : ']' ) ) return true;
                if ( e != ',' ) return false;
            }
            return false;
        }
        for ( const auto& [ word, v ] : { std::pair{ "true", json_t( true ) }, std::pair{ "false", json_t( false ) }, std::pair{ "null", json_t( ) } } )
            if ( const std::string w = word; s.compare( i, w.size( ), w ) == 0 ) { o = v; i += w.size( ); return true; }
        char* end = nullptr;
        o.number = std::strtod( s.c_str( ) + i, &end );
        if ( end == s.c_str( ) + i ) return false;
        o.kind = kind_t::number;
        i = static_cast< std::size_t >( end - s.c_str( ) );
        return true;
    }
};
