#pragma once
#include <commdlg.h>
#include <map>
#include "browser_engine.hpp"
#include "menu.hpp"

// The menu of the browser part: the same look as the one of kovaak's. What it shows comes from the engine, which owns the settings.
namespace browser_menu
{
    struct choice_t { std::string id, text, help; };

    struct item_t
    {
        int at = 0;
        std::string kind, name, help, key, unit, action;
        double lo = 0, hi = 0;
        int digits = 0;
        bool log = false;
        std::vector< choice_t > choices;
        std::vector< std::pair< std::string, std::string > > apart; // choices that cannot go together
    };
    struct group_t { std::string name; std::vector< item_t > items; };
    struct header_t { std::string name; bool open = false; std::vector< group_t > groups; };

    struct prefs_t { int menu_key = 0xA3; int x = -1, y = -1, width = 310, height = 690; };

    struct model_t
    {
        std::vector< header_t > headers;
        std::map< std::string, json_t > values;
        std::string shown; // one letter per setting: 0 it does not belong to this mode, 1 it needs another one on, 2 it can be used
        json_t machine, browsers;
        bool saved = false, ready = false;
        std::string mode = "stopped", startup, note;
        DWORD browser = 0;
        std::vector< std::string > configs;
        std::vector< std::pair< std::string, std::string > > info;
        bool note_bad = false;
        double note_at = -100.0;
        std::string busy; // the setting being dragged: what comes back late from the engine does not move it
        std::vector< json_t > out;

        void set( const std::string& k, json_t v ) { values[ k ] = v; json_t m; m.kind = json_t::kind_t::object; m.fields = { { "t", "set" }, { "k", k }, { "v", std::move( v ) } }; out.push_back( std::move( m ) ); }
        void act( const char* a, std::vector< std::pair< std::string, json_t > > more = { } )
        {
            json_t m; m.kind = json_t::kind_t::object; m.fields = { { "t", "act" }, { "a", a } };
            for ( auto& f : more ) m.fields.push_back( std::move( f ) );
            out.push_back( std::move( m ) );
        }
        void say( const std::string& text, bool bad ) { note = text; note_bad = bad; note_at = ImGui::GetTime( ); }

        static std::vector< choice_t > read_choices( const json_t& l )
        {
            std::vector< choice_t > out;
            for ( const auto& c : l.list ) out.push_back( { c.at( 0 ).text, c.at( 1 ).text, c.at( 2 ).text } );
            return out;
        }

        void take( const json_t& m )
        {
            const auto& t = m[ "t" ].text;
            if ( t == "ui" )
            {
                headers.clear( );
                for ( const auto& h : m[ "h" ].list )
                {
                    header_t to{ h[ "n" ].text, h[ "o" ].on( ), { } };
                    for ( const auto& g : h[ "g" ].list )
                    {
                        group_t gt{ g[ "n" ].text, { } };
                        for ( const auto& i : g[ "i" ].list )
                        {
                            item_t it;
                            it.at = static_cast< int >( i[ "i" ].number ); it.kind = i[ "y" ].text; it.name = i[ "n" ].text; it.help = i[ "h" ].text; it.key = i[ "k" ].text;
                            it.unit = i[ "u" ].text; it.lo = i[ "a" ].number; it.hi = i[ "b" ].number; it.digits = static_cast< int >( i[ "d" ].number ); it.log = i[ "l" ].on( );
                            it.choices = read_choices( i[ "c" ] );
                            for ( const auto& x : i[ "x" ].list ) it.apart.push_back( { x.at( 0 ).text, x.at( 1 ).text } );
                            gt.items.push_back( std::move( it ) );
                        }
                        to.groups.push_back( std::move( gt ) );
                    }
                    headers.push_back( std::move( to ) );
                }
            }
            else if ( t == "vals" ) { for ( const auto& f : m[ "v" ].fields ) if ( f.first != busy ) values[ f.first ] = f.second; }
            else if ( t == "st" ) shown = m[ "s" ].text;
            else if ( t == "choices" )
            {
                for ( auto& h : headers ) for ( auto& g : h.groups ) for ( auto& i : g.items ) if ( i.at == static_cast< int >( m[ "i" ].number ) ) i.choices = read_choices( m[ "c" ] );
            }
            else if ( t == "machine" ) { machine = m[ "m" ]; browsers = m[ "browsers" ]; saved = m[ "saved" ].on( ); }
            else if ( t == "configs" ) { configs.clear( ); for ( const auto& n : m[ "names" ].list ) configs.push_back( n.text ); startup = m[ "startup" ].text; }
            else if ( t == "run" ) { mode = m[ "mode" ].text; if ( mode != "running" ) browser = 0; }
            else if ( t == "info" ) { info.clear( ); for ( const auto& l : m[ "l" ].list ) info.push_back( { l.at( 0 ).text, l.at( 1 ).text } ); if ( m[ "p" ].number > 0 ) browser = static_cast< DWORD >( m[ "p" ].number ); }
            else if ( t == "note" ) say( m[ "text" ].text, m[ "bad" ].on( ) );
            else if ( t == "ready" ) ready = true;
        }
    };

    struct result_t { bool exit = false, change = false, remove = false, moved = false; };

    inline float wide = 160.f, unit = 1.f;

    // The window is small, so the help is folded inside it.
    inline void tip( const std::string& text )
    {
        if ( text.empty( ) || !ImGui::IsItemHovered( ImGuiHoveredFlags_ForTooltip | ImGuiHoveredFlags_AllowWhenDisabled ) || !ImGui::BeginTooltip( ) ) return;
        ImGui::PushTextWrapPos( ImGui::GetIO( ).DisplaySize.x - 24.f * unit );
        ImGui::TextUnformatted( text.c_str( ) );
        ImGui::PopTextWrapPos( );
        ImGui::EndTooltip( );
    }

    inline void line( const std::string& kind, const std::string& text )
    {
        const ImVec4 c = kind == "good" ? ImVec4( 0.45f, 0.85f, 0.5f, 1.f ) : kind == "warn" ? ImVec4( 1.f, 0.78f, 0.35f, 1.f ) : kind == "bad" ? ImVec4( 1.f, 0.45f, 0.4f, 1.f ) : ImGui::GetStyleColorVec4( ImGuiCol_TextDisabled );
        ImGui::PushStyleColor( ImGuiCol_Text, c );
        ImGui::PushTextWrapPos( );
        ImGui::TextUnformatted( text.c_str( ) );
        ImGui::PopTextWrapPos( );
        ImGui::PopStyleColor( );
    }

    // Asks once more in the button itself.
    inline bool sure( const char* label )
    {
        static ImGuiID asked = 0; static double at = -10.0;
        const ImGuiID id = ImGui::GetID( label );
        const bool now = asked == id && ImGui::GetTime( ) - at < 3.0;
        if ( now ) ImGui::PushStyleColor( ImGuiCol_Button, ImVec4( 0.6f, 0.2f, 0.2f, 1.f ) );
        const bool hit = ImGui::Button( ( std::string( now ? "click again to confirm" : label ) + "###" + label ).c_str( ) );
        if ( now ) ImGui::PopStyleColor( );
        if ( !hit ) return false;
        if ( now ) { asked = 0; return true; }
        asked = id; at = ImGui::GetTime( );
        return false;
    }

    inline int vk_of( const std::string& k ) { return k.size( ) == 1 ? std::toupper( static_cast< unsigned char >( k[ 0 ] ) ) : 0; }

    // A letter or a number, kept by the engine as text.
    inline void key( model_t& m, const char* k, menu::bind_t& b, const std::string& help, const char* mode = nullptr )
    {
        int vk = vk_of( m.values[ k ].text );
        const int before = vk;
        std::string how = mode ? m.values[ mode ].text : "";
        const auto how_before = how;
        menu::bind_pill( k, b, vk, false, { 0, "" }, mode ? &how : nullptr, help.c_str( ), true );
        if ( vk != before && vk ) m.set( k, std::string( 1, static_cast< char >( std::tolower( vk ) ) ) );
        if ( mode && how != how_before ) m.set( mode, how );
    }

    inline bool has( const json_t& l, const std::string& id ) { return std::any_of( l.list.begin( ), l.list.end( ), [ & ]( const json_t& v ) { return v.text == id; } ); }

    inline bool color_of( const std::string& s, float* c ) { unsigned v = 0; if ( s.size( ) != 7 || std::sscanf( s.c_str( ), "#%6x", &v ) != 1 ) return false; for ( int i = 0; i < 3; i++ ) c[ i ] = static_cast< float >( v >> ( 16 - 8 * i ) & 255 ) / 255.f; return true; }

    inline void color( model_t& m, const std::string& k, const std::string& name )
    {
        float c[ 3 ]{ };
        color_of( m.values[ k ].text, c );
        if ( ImGui::ColorEdit3( name.c_str( ), c, ImGuiColorEditFlags_NoInputs ) )
        {
            char s[ 8 ];
            std::snprintf( s, sizeof s, "#%02X%02X%02X", static_cast< int >( c[ 0 ] * 255.f + 0.5f ), static_cast< int >( c[ 1 ] * 255.f + 0.5f ), static_cast< int >( c[ 2 ] * 255.f + 0.5f ) );
            m.set( k, s );
        }
        if ( ImGui::IsItemActive( ) ) m.busy = k;
    }

    // Criteria in order of importance: the number is the place of each one.
    inline void order( model_t& m, const item_t& it )
    {
        auto v = m.values[ it.key ];
        v.kind = json_t::kind_t::list;
        bool changed = false;
        ImGui::TextDisabled( "%s", it.name.c_str( ) );
        tip( it.help );
        for ( const auto& c : it.choices )
        {
            const auto at = std::find_if( v.list.begin( ), v.list.end( ), [ & ]( const json_t& x ) { return x.text == c.id; } );
            const std::size_t place = static_cast< std::size_t >( at - v.list.begin( ) );
            bool on = at != v.list.end( );
            ImGui::PushID( c.id.c_str( ) );
            if ( ImGui::Checkbox( ( ( on && v.list.size( ) > 1 ? std::to_string( place + 1 ) + ". " : std::string( ) ) + c.text + "###on" ).c_str( ), &on ) )
            {
                changed = true;
                if ( !on ) v.list.erase( at );
                else
                {
                    for ( const auto& [ a, b ] : it.apart ) if ( c.id == a || c.id == b ) std::erase_if( v.list, [ &, a = a, b = b ]( const json_t& x ) { return x.text == ( c.id == a ? b : a ); } );
                    v.list.push_back( c.id );
                }
            }
            else if ( on && place )
            {
                ImGui::SameLine( );
                if ( ImGui::SmallButton( "up" ) ) { std::swap( v.list[ place ], v.list[ place - 1 ] ); changed = true; }
                tip( "more important" );
            }
            ImGui::PopID( );
        }
        if ( changed ) m.set( it.key, v );
    }

    inline void setting( model_t& m, const item_t& it )
    {
        const auto v = m.values[ it.key ];
        ImGui::PushID( it.at );
        if ( it.kind == "bool" ) { bool on = v.on( ); if ( ImGui::Checkbox( it.name.c_str( ), &on ) ) m.set( it.key, on ); }
        else if ( it.kind == "num" )
        {
            char format[ 32 ];
            const std::string u = it.unit == "%" ? "%%" : it.unit.empty( ) ? "" : " " + it.unit;
            std::snprintf( format, sizeof format, "%%.%df%s", std::clamp( it.digits, 0, 3 ), u.substr( 0, 16 ).c_str( ) );
            double d = v.number;
            if ( ImGui::SliderScalar( it.name.c_str( ), ImGuiDataType_Double, &d, &it.lo, &it.hi, format, ImGuiSliderFlags_AlwaysClamp | ( it.log && it.lo > 0 ? ImGuiSliderFlags_Logarithmic : 0 ) ) && d != v.number )
            {
                const double p = std::pow( 10.0, it.digits );
                m.set( it.key, std::round( d * p ) / p );
            }
            if ( ImGui::IsItemActive( ) ) m.busy = it.key;
        }
        else if ( it.kind == "choice" )
        {
            const auto at = std::find_if( it.choices.begin( ), it.choices.end( ), [ & ]( const choice_t& c ) { return c.id == v.text; } );
            const bool open = ImGui::BeginCombo( it.name.c_str( ), at == it.choices.end( ) ? "-" : at->text.c_str( ) );
            if ( !open ) tip( it.help );
            else
            {
                for ( const auto& c : it.choices ) { if ( ImGui::Selectable( c.text.c_str( ), c.id == v.text ) && c.id != v.text ) m.set( it.key, c.id ); tip( c.help ); }
                ImGui::EndCombo( );
            }
            ImGui::PopID( );
            return;
        }
        else if ( it.kind == "multi" )
        {
            std::string text;
            for ( const auto& c : it.choices ) if ( has( v, c.id ) ) text += ( text.empty( ) ? "" : ", " ) + c.text;
            if ( ImGui::BeginCombo( it.name.c_str( ), text.empty( ) ? "none" : text.c_str( ) ) )
            {
                for ( const auto& c : it.choices )
                {
                    bool on = has( v, c.id );
                    if ( !ImGui::Checkbox( c.text.c_str( ), &on ) ) { tip( c.help ); continue; }
                    json_t next; next.kind = json_t::kind_t::list;
                    for ( const auto& o : it.choices ) if ( o.id == c.id ? on : has( v, o.id ) ) next.list.push_back( o.id );
                    m.set( it.key, next );
                }
                ImGui::EndCombo( );
            }
        }
        else if ( it.kind == "color" ) color( m, it.key, it.name );
        else if ( it.kind == "key" ) { static std::map< std::string, menu::bind_t > binds; ImGui::AlignTextToFramePadding( ); ImGui::TextUnformatted( it.name.c_str( ) ); key( m, it.key.c_str( ), binds[ it.key ], it.help ); ImGui::PopID( ); return; }
        else if ( it.kind == "order" ) { order( m, it ); ImGui::PopID( ); return; }
        tip( it.help );
        ImGui::PopID( );
    }

    // text kept while it is typed, and sent when the box is left.
    struct box_t { char text[ 400 ]{ }; bool active = false; };

    inline bool box( const char* label, box_t& b, const std::string& value, const std::string& help )
    {
        if ( !b.active ) { b.text[ value.copy( b.text, sizeof b.text - 1 ) ] = 0; }
        const bool enter = ImGui::InputText( label, b.text, sizeof b.text, ImGuiInputTextFlags_EnterReturnsTrue );
        const bool left = ImGui::IsItemDeactivatedAfterEdit( );
        b.active = ImGui::IsItemActive( );
        tip( help );
        return ( enter || left ) && value != b.text;
    }

    inline std::string utf8( const wchar_t* w ) { std::string s( static_cast< std::size_t >( std::max( 1, WideCharToMultiByte( CP_UTF8, 0, w, -1, nullptr, 0, nullptr, nullptr ) ) ), '\0' ); WideCharToMultiByte( CP_UTF8, 0, w, -1, s.data( ), static_cast< int >( s.size( ) ), nullptr, nullptr ); s.pop_back( ); return s; }

    inline std::string choose_exe( HWND owner )
    {
        wchar_t path[ 1024 ]{ };
        OPENFILENAMEW o{ };
        o.lStructSize = sizeof( o ); o.hwndOwner = owner; o.lpstrFilter = L"Browsers (*.exe)\0*.exe\0"; o.lpstrFile = path; o.nMaxFile = 1024; o.lpstrTitle = L"Choose the browser";
        o.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR | OFN_HIDEREADONLY;
        return GetOpenFileNameW( &o ) ? utf8( path ) : std::string{ };
    }

    inline void configs( model_t& m )
    {
        static std::string chosen;
        static char name[ 61 ]{ };
        if ( std::find( m.configs.begin( ), m.configs.end( ), chosen ) == m.configs.end( ) ) chosen.clear( );
        if ( ImGui::BeginCombo( "config", chosen.empty( ) ? "-" : chosen.c_str( ) ) )
        {
            for ( const auto& n : m.configs ) if ( ImGui::Selectable( n.c_str( ), n == chosen ) ) { chosen = n; name[ n.copy( name, 60 ) ] = 0; }
            if ( m.configs.empty( ) ) ImGui::TextDisabled( "none saved yet" );
            ImGui::EndCombo( );
        }
        tip( "saved groups of settings. they do not hold the browser nor the keys of this menu" );
        ImGui::BeginDisabled( chosen.empty( ) );
        if ( ImGui::Button( "load" ) ) m.act( "config.load", { { "name", chosen } } );
        ImGui::SameLine( );
        if ( sure( "delete" ) ) m.act( "config.delete", { { "name", chosen } } );
        ImGui::SameLine( );
        bool first = !chosen.empty( ) && chosen == m.startup;
        if ( ImGui::Checkbox( "load at start", &first ) ) m.act( "config.startup", { { "name", chosen }, { "on", first } } );
        ImGui::EndDisabled( );
        ImGui::InputText( "name", name, sizeof name );
        ImGui::BeginDisabled( !name[ 0 ] );
        if ( ImGui::Button( "save" ) ) m.act( "config.save", { { "name", name } } );
        tip( "saves the settings of now with that name, over the old one if there is one" );
        ImGui::EndDisabled( );
        ImGui::SameLine( );
        if ( ImGui::Button( "open folder" ) ) m.act( "config.folder" );
    }

    inline void settings( model_t& m, prefs_t& p, result_t& r, HWND window )
    {
        static menu::bind_t menu_bind;
        static box_t page;
        ImGui::AlignTextToFramePadding( );
        ImGui::TextUnformatted( "menu key" );
        r.moved |= menu::bind_pill( "menu", menu_bind, p.menu_key, false, { 0, "" }, nullptr, "opens and closes this menu while the browser is in front" );
        if ( !p.menu_key ) p.menu_key = 0xA3;

        const auto path = m.machine[ "browserPath" ].text;
        std::string now = path.empty( ) ? "none" : "other";
        for ( const auto& b : m.browsers.list ) if ( b[ "path" ].text == path ) now = b[ "name" ].text;
        if ( ImGui::BeginCombo( "browser", now.c_str( ) ) )
        {
            for ( const auto& b : m.browsers.list ) if ( ImGui::Selectable( b[ "name" ].text.c_str( ), b[ "path" ].text == path ) ) m.act( "browser", { { "path", b[ "path" ].text } } );
            if ( ImGui::Selectable( "choose a file..." ) ) if ( const auto file = choose_exe( window ); !file.empty( ) ) m.act( "browser", { { "path", file } } );
            ImGui::EndCombo( );
        }
        else tip( path.empty( ) ? "brave, chrome, edge, opera, vivaldi or chromium" : path );
        if ( box( "start page", page, m.machine[ "startUrl" ].text, "the page that opens when you press start. empty is a blank tab" ) ) m.act( "options", { { "startUrl", page.text } } );
        const auto option = [ & ]( const char* k, const char* text, const char* help ) { bool on = m.machine[ k ].on( ); if ( ImGui::Checkbox( text, &on ) ) m.act( "options", { { k, on } } ); tip( help ); };
        option( "keepProfile", "keep logins", "cookies and logins stay in a profile of its own, apart from your usual browser. off: every start is clean" );
        option( "autoStart", "start at once", "opens the browser as soon as this part of the program is chosen" );
        option( "boost", "windows boost", "high priority and game mode for the browser and the engine" );

        ImGui::Spacing( );
        if ( sure( "reset settings" ) ) m.act( "reset" );
        tip( "back to the first values. the configs stay" );
        ImGui::BeginDisabled( !m.saved || m.mode != "stopped" );
        ImGui::SameLine( );
        if ( sure( "delete logins" ) ) m.act( "forget" );
        tip( "deletes the cookies and logins kept by keep logins. the browser must be closed" );
        ImGui::EndDisabled( );
        if ( sure( "remove the browser part" ) ) r.remove = r.exit = true;
        tip( "closes the program and deletes the engine (about 100 mb), the settings, the configs and the logins of this part" );
        if ( ImGui::Button( "change type of aiming" ) ) r.change = true;
        ImGui::SameLine( );
        if ( ImGui::Button( "exit" ) ) r.exit = true;
    }

    // Fills the window of the program: its title bar moves that window.
    inline bool draw( model_t& m, prefs_t& p, const char* waiting, float progress, result_t& r, HWND window )
    {
        static menu::bind_t aim_bind, select_bind;
        const auto& io = ImGui::GetIO( );
        const auto busy = m.busy;
        m.busy.clear( );
        ImGui::SetNextWindowPos( { 0, 0 } );
        ImGui::SetNextWindowSize( io.DisplaySize );
        const bool open = ImGui::Begin( "Hydrogen - browser", nullptr, ImGuiWindowFlags_NoMove | ImGuiWindowFlags_NoResize | ImGuiWindowFlags_NoSavedSettings );
        if ( open )
        {
            ImGui::PushItemWidth( wide );
            if ( waiting )
            {
                ImGui::PushTextWrapPos( );
                ImGui::TextUnformatted( waiting );
                ImGui::PopTextWrapPos( );
                if ( progress >= 0.f ) ImGui::ProgressBar( progress, { -1.f, 0.f } );
                else { if ( ImGui::Button( "change type of aiming" ) ) r.change = true; ImGui::SameLine( ); if ( ImGui::Button( "exit" ) ) r.exit = true; }
            }
            else
            {
                const auto how = m.values[ "aimMode" ].text;
                bool on = m.values[ "aimMaster" ].on( );
                if ( ImGui::Checkbox( "aim assist", &on ) ) m.set( "aimMaster", on );
                tip( "off: it does nothing and the keys are ignored. turning it off releases the selected targets" );
                key( m, "toggleKey", aim_bind, how == "hold" ? "aims while the key is held" : how == "always" ? "aims as soon as a target is selected. the key can still stop it" : "the key turns the aim on and off", "aimMode" );
                ImGui::AlignTextToFramePadding( );
                ImGui::TextUnformatted( "select target" );
                tip( "in the browser, put the cursor on a target and press this key: it and the ones like it are the targets. press it again on one of them to release them" );
                key( m, "selectKey", select_bind, "selects what is under the cursor and everything like it" );
                bool circle = m.values[ "showFov" ].on( );
                if ( ImGui::Checkbox( "fov circle", &circle ) ) m.set( "showFov", circle );
                tip( "drawn around the cursor, over the browser. nothing is added to the page" );
                ImGui::SameLine( );
                color( m, "fovColor", "fov circle##color" );

                const float half = ( ImGui::GetContentRegionAvail( ).x - ImGui::GetStyle( ).ItemSpacing.x ) * 0.5f;
                ImGui::BeginDisabled( m.mode == "stopping" );
                if ( ImGui::Button( m.mode == "stopped" ? "start###run" : m.mode == "running" ? "stop###run" : "stopping...###run", { half, 0 } ) ) m.act( m.mode == "stopped" ? "start" : "stop" );
                tip( m.mode == "stopped" ? "opens the browser this program works with" : "closes that browser" );
                ImGui::EndDisabled( );
                ImGui::SameLine( );
                ImGui::BeginDisabled( m.mode != "running" );
                if ( ImGui::Button( "release targets", { half, 0 } ) ) m.act( "release" );
                ImGui::EndDisabled( );
                for ( const auto& [ kind, text ] : m.info ) line( kind, text );

                const auto usable = [ & ]( const item_t& i ) { return i.at < static_cast< int >( m.shown.size( ) ) && m.shown[ static_cast< std::size_t >( i.at ) ] == '2'; };
                for ( const auto& h : m.headers )
                {
                    if ( !ImGui::CollapsingHeader( h.name.c_str( ), h.open ? ImGuiTreeNodeFlags_DefaultOpen : 0 ) ) continue;
                    ImGui::PushID( h.name.c_str( ) );
                    for ( const auto& g : h.groups )
                    {
                        if ( std::none_of( g.items.begin( ), g.items.end( ), usable ) ) continue;
                        const bool inside = !g.name.empty( );
                        if ( inside && !ImGui::TreeNodeEx( g.name.c_str( ), ImGuiTreeNodeFlags_NoTreePushOnOpen | ImGuiTreeNodeFlags_SpanAvailWidth ) ) continue;
                        // The settings that wait for another one are not shown, so the list stays short.
                        for ( const auto& i : g.items ) if ( usable( i ) ) setting( m, i );
                    }
                    ImGui::PopID( );
                }
                if ( ImGui::CollapsingHeader( "configs" ) ) configs( m );
                if ( ImGui::CollapsingHeader( "settings" ) ) settings( m, p, r, window );
            }
            ImGui::PopItemWidth( );
            // The last answer of the engine, over the end of the window so nothing moves when it comes and goes.
            if ( ImGui::GetTime( ) - m.note_at < ( m.note_bad ? 10.0 : 4.0 ) && !m.note.empty( ) )
            {
                auto* d = ImGui::GetForegroundDrawList( );
                const float pad = 8.f * unit, room = io.DisplaySize.x - 2.f * pad;
                const ImVec2 size = ImGui::CalcTextSize( m.note.c_str( ), nullptr, false, room );
                const ImVec2 at{ pad, io.DisplaySize.y - size.y - pad };
                d->AddRectFilled( { 1.f, at.y - pad }, { io.DisplaySize.x - 1.f, io.DisplaySize.y - 1.f }, m.note_bad ? IM_COL32( 90, 28, 28, 250 ) : IM_COL32( 28, 62, 38, 250 ) );
                d->AddText( nullptr, 0.f, at, IM_COL32( 240, 240, 240, 255 ), m.note.c_str( ), nullptr, room );
            }
            // The corner that changes the size.
            const ImVec2 e{ io.DisplaySize.x - 1.f, io.DisplaySize.y - 1.f };
            const float s = 11.f * unit;
            ImGui::GetWindowDrawList( )->PushClipRectFullScreen( );
            ImGui::GetWindowDrawList( )->AddTriangleFilled( { e.x - s, e.y }, { e.x, e.y - s }, e, ImGui::GetColorU32( ImGuiCol_ResizeGrip ) );
            ImGui::GetWindowDrawList( )->PopClipRect( );
        }
        ImGui::End( );
        // Late answers about a setting that was just let go are the last ones too.
        if ( m.busy.empty( ) && !busy.empty( ) ) if ( const auto it = m.values.find( busy ); it != m.values.end( ) ) m.set( busy, it->second );
        return open;
    }
}
