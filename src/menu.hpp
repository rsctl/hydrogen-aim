#pragma once
#include <windows.h>
#include <array>
#include <cctype>
#include "imgui/imgui.h"
#include "settings.hpp"

struct status_t
{
    kvk::play_t mode = kvk::play_t::unknown;
    aim::sensitivity_t sens, ratio{ 1.f, 1.f };
    bool from_game = false;
    std::uint64_t locked = 0;
    flick::report_t flicks;
    stats::live_t live;
    int game_reset = 0;
    std::string steam_name;
    float size_read = 0.f, rate = 0.f, late = 0.f;
    int replays = 0;       // board::state_t; runs done one after the other with auto replay
    bool replaying = false;
    float usual_frame = 0.f, slow_frame = 0.f; // ms
    flick::memory_t memory;
    std::string note;                 // what auto replay has to say
    std::string message = "Waiting for the game to read the sensitivity.";
    std::string error, kind;
    int count = 0, changes = 0;
};

inline constexpr int default_reset = 0x72; // F3

struct menu_result_t { bool changed = false, close = false, exit = false, change = false; };

namespace menu
{
    inline ImFont* normal = nullptr;
    inline ImFont* bold = nullptr;
    inline ImFont* label = nullptr;

    // Same look as roblox-base: the stock dark style and its Tahoma, without changes.
    inline void style( float scale ) { ImGui::StyleColorsDark( ); ImGui::GetStyle( ).ScaleAllSizes( scale ); }

    inline std::string clean( std::string s )
    {
        if ( s.size( ) > 2 && s.compare( s.size( ) - 2, 2, "_C" ) == 0 ) s.resize( s.size( ) - 2 );
        if ( s.rfind( "BP_", 0 ) == 0 ) s.erase( 0, 3 );
        return s;
    }

    inline void tip( const char* text ) { ImGui::SetItemTooltip( "%s", text ); }

    inline bool slider( const char* label, float& v, float lo, float hi, const char* format, const char* help )
    {
        const bool changed = ImGui::SliderFloat( label, &v, lo, hi, format, ImGuiSliderFlags_AlwaysClamp );
        tip( help );
        return changed;
    }

    inline bool percent( const char* label, float& v, const char* help )
    {
        float p = v * 100.f;
        const bool changed = slider( label, p, 0.f, 100.f, "%.0f%%", help );
        if ( changed ) v = p / 100.f;
        return changed;
    }

    inline bool colored( const char* label, bool& on, float* color )
    {
        bool changed = ImGui::Checkbox( label, &on );
        ImGui::SameLine( );
        return ImGui::ColorEdit4( ( std::string( label ) + "##color" ).c_str( ), color, ImGuiColorEditFlags_NoInputs ) || changed;
    }

    inline bool pick( const char* label, std::string& value, const char* const* names, const char* const* shown, int count, const char* help )
    {
        int at = 0;
        for ( int i = 0; i < count; i++ ) if ( value == names[ i ] ) at = i;
        const bool changed = ImGui::Combo( label, &at, shown, count, count );
        tip( help );
        if ( changed ) value = names[ at ];
        return changed;
    }

    // Key names as Logic shows them: "-" for none, lmb / mmb, one letter in lower case.
    inline std::string key_name( int vk )
    {
        switch ( vk )
        {
        case 0: return "-";
        case 0x01: return "lmb"; case 0x02: return "rmb"; case 0x04: return "mmb"; case 0x05: return "mouse4"; case 0x06: return "mouse5";
        case 0xA0: return "LeftShift"; case 0xA1: return "RightShift"; case 0xA2: return "LeftControl"; case 0xA3: return "RightControl";
        case 0xA4: return "LeftAlt"; case 0xA5: return "RightAlt"; case 0x2D: return "Insert"; case 0x2E: return "Delete"; case 0x24: return "Home"; case 0x23: return "End";
        case 0x21: return "PageUp"; case 0x22: return "PageDown"; case 0x20: return "Space"; case 0x09: return "Tab"; case 0x14: return "CapsLock"; case 0x0D: return "Return";
        case 0x25: return "Left"; case 0x26: return "Up"; case 0x27: return "Right"; case 0x28: return "Down";
        }
        if ( vk >= 0x70 && vk <= 0x87 ) return "F" + std::to_string( vk - 0x6F );
        if ( vk >= 0x60 && vk <= 0x69 ) return "KeypadNumber" + std::to_string( vk - 0x60 );
        if ( ( vk >= '0' && vk <= '9' ) || ( vk >= 'A' && vk <= 'Z' ) ) return std::string( 1, static_cast< char >( std::tolower( vk ) ) );
        char text[ 32 ]{ };
        const LONG scan = static_cast< LONG >( MapVirtualKeyA( static_cast< UINT >( vk ), MAPVK_VK_TO_VSC ) ) << 16;
        if ( scan && GetKeyNameTextA( scan, text, sizeof text ) > 0 ) return text;
        return "key " + std::to_string( vk );
    }

    // One key button. While it waits for a key it shows "...".
    struct bind_t
    {
        bool waiting = false;
        std::array< bool, 256 > was{ };
        double refused_at = -10.0;
        std::string who;
    };
    inline bind_t* active_bind = nullptr;
    inline bool capturing( ) { return active_bind != nullptr; }

    struct other_key_t { int key; const char* name; };

    // Click it to rebind: the next key (or mouse button, when allowed) is taken.
    // Backspace clears it, Escape cancels, and a key that another bind uses is refused.
    // With modes, a right-click opens them. plain: only letters and numbers.
    inline bool bind_pill( const char* id, bind_t& b, int& key, bool mouse, other_key_t other, std::string* mode, const char* help, bool plain = false )
    {
        bool changed = false;
        const double now = ImGui::GetTime( );
        if ( b.waiting )
        {
            for ( int vk = 1; vk < 255; vk++ )
            {
                const bool on = ( GetAsyncKeyState( vk ) & 0x8000 ) != 0;
                const bool fresh = on && !b.was[ vk ];
                b.was[ vk ] = on;
                if ( !fresh || !b.waiting ) continue;
                // Right click opens the modes, the plain shift / ctrl / alt codes come with their left or right one, F24 is ours.
                if ( vk == 0x02 || vk == 0x10 || vk == 0x11 || vk == 0x12 || vk == 0x87 || vk == 0x03 ) continue;
                const bool is_mouse = vk == 0x01 || vk == 0x04 || vk == 0x05 || vk == 0x06;
                if ( is_mouse && !mouse ) continue;
                if ( plain && vk != 0x1B && !( vk >= '0' && vk <= '9' ) && !( vk >= 'A' && vk <= 'Z' ) ) continue;
                b.waiting = false; active_bind = nullptr;
                if ( vk == 0x1B ) break;
                if ( vk == 0x08 ) { if ( key ) { key = 0; changed = true; } break; }
                if ( vk == other.key ) { b.who = other.name; b.refused_at = now; break; }
                if ( key != vk ) { key = vk; changed = true; }
                break;
            }
        }
        const bool refused = now - b.refused_at < 2.5;
        const std::string name = refused ? "used by " + b.who : b.waiting ? std::string( "..." ) : key_name( key );
        const ImGuiStyle& style = ImGui::GetStyle( );
        const float width = std::max( 46.f, ImGui::CalcTextSize( name.c_str( ) ).x + style.FramePadding.x * 2.f );
        ImGui::SameLine( std::max( ImGui::GetCursorPosX( ), ImGui::GetWindowContentRegionMax( ).x - width ) );
        ImGui::PushStyleColor( ImGuiCol_Button, refused ? ImVec4( 0.6f, 0.2f, 0.2f, 1.f ) : b.waiting ? style.Colors[ ImGuiCol_ButtonActive ] : style.Colors[ ImGuiCol_FrameBg ] );
        ImGui::PushStyleColor( ImGuiCol_Text, key || b.waiting || refused ? style.Colors[ ImGuiCol_Text ] : style.Colors[ ImGuiCol_TextDisabled ] );
        if ( ImGui::Button( ( name + "##" + id ).c_str( ), { width, 0.f } ) && !b.waiting )
        {
            if ( active_bind && active_bind != &b ) active_bind->waiting = false;
            for ( int vk = 0; vk < 256; vk++ ) b.was[ vk ] = ( GetAsyncKeyState( vk ) & 0x8000 ) != 0;
            b.waiting = true; b.refused_at = -10.0; active_bind = &b;
        }
        ImGui::PopStyleColor( 2 );
        const std::string popup = std::string( "modes##" ) + id;
        if ( mode && ImGui::IsItemClicked( ImGuiMouseButton_Right ) )
        {
            if ( active_bind == &b ) { b.waiting = false; active_bind = nullptr; }
            ImGui::OpenPopup( popup.c_str( ) );
        }
        ImGui::SetItemTooltip( "%s\nclick the key to rebind it%s", help, mode ? ". right-click it for toggle / hold / always." : "." );
        if ( mode && ImGui::BeginPopup( popup.c_str( ) ) )
        {
            for ( const char* m : key_modes )
                if ( ImGui::Selectable( m, *mode == m ) && *mode != m ) { *mode = m; changed = true; }
            ImGui::EndPopup( );
        }
        return changed;
    }

    inline bool flicking( flick::params_t& k )
    {
        bool c = ImGui::Checkbox( "auto click", &k.auto_click ); tip( "shoots when the replayed flick reaches the target, with the timing of the recording" );
        static constexpr const char* styles[ ] = { "by score", "classic (1800)", "glide (1900)", "careful (1880)", "steady (1821)" };
        c |= ImGui::Combo( "style", &k.style, styles, 5 ); tip( "how the recorded players aim. classic goes past the target, comes back and stops before the shot. glide stops just short of it, slides in and shoots while still moving: that is how 1900 is made. careful is a quick stroke that ends on the target, then the hand stays still on it 70 to 90 ms before the shot, with almost no pauses: the 1880 player. steady is the slowest hand: it stops a little short of the target, puts it right and then shoots. by score uses classic under 1810, steady up to 1894 and glide from 1895" );
        c |= slider( "target size", k.size, 0.f, 3.f, "%.2f deg", "radius of the target as seen on screen. it sets how long each flick takes. 0.43 is the one of 1 wall 6 targets small; 0 reads it from the game" );
        c |= slider( "variety", k.variety, 1.f, 100.f, "%.0f%%", "how many recorded flicks may be chosen for one target. low values repeat the closest ones more" );
        c |= slider( "shape variation", k.shape, 0.f, 200.f, "%.0f%%", "bends the path and rhythm of every flick a little, so no two are the same" );
        c |= slider( "choice doubt", k.choice_noise, 0.f, 300.f, "%.0f%%", "how unsure the choice of the next target is. at 100% it chooses like the recorded players: nearly always the one beside him, two of three times the nearest, and hardly ever one that just appeared" );
        c |= slider( "group flow", k.flow, 0.f, 200.f, "%.0f%%", "inside a group of targets: the path is an arc from one to the next and the hand leaves at once after the click. 100% as in the video, 0 joins the flicks without looking at what comes next" );
        c |= slider( "first delay", k.first_delay, 0.f, 500.f, "%.0f ms", "from the targets showing to the first move of the run. the game adds about 80 ms and the players needed 170 to 220 ms in all. with toggle, press the key on the results screen before replay and it starts by itself. auto replay does all of it" );
        c |= slider( "first speed", k.first_speed, 50.f, 150.f, "%.0f%%", "speed of the first flick of the run. it is slower than the others. 100% as in the videos" );
        c |= slider( "pauses", k.pauses, 0.f, 300.f, "%.0f%%", "how often he stays on the dead target a moment before going on, as the players do in one flick of ten. 100% as in the videos of 1800 and 1900" );
        c |= slider( "click area", k.click_area, 5.f, 100.f, "%.0f%%", "share of the target radius where the click is allowed. 100% clicks where he did" );
        c |= slider( "misses", k.misses, 0.f, 300.f, "%.0f%%", "100% is what the scores of the ranking have: 3 or 4 in a run, from 1 to 6. more misses ask for more kills per second to reach the same goal, so the hand has to go faster. one is added or taken out when the pace alone cannot land on the goal. after a miss he goes on, and half of the times comes back at once" );
        c |= slider( "micro adjust", k.micro, 0.f, 200.f, "%.0f%%", "size of the error of the first stop and of the small move that puts it right. 100% as the recorded player, more is less exact, 0 stops almost on the point of the click" );
        c |= slider( "click wait", k.wait, 0.f, 80.f, "+%.0f ms", "more time on the target before the button than the recorded player. 0 is as he does it. the run has less time for the rest, and since the hand never goes more than 4.5% faster than his, a long wait lowers the score" );
        c |= slider( "button hold", k.press, 0.f, 150.f, "%.0f ms", "median time the button stays pressed. it changes from click to click" );
        c |= slider( "correction", k.correction, 1.f, 60.f, "%.0f /s", "how fast the crosshair is brought back in when a flick lands outside" );
        return c;
    }

    inline menu_result_t draw( settings_t& s, const status_t& st )
    {
        menu_result_t r;
        auto& o = s.options; auto& v = s.visuals;
        ImGui::SetNextWindowPos( { s.menu_x, s.menu_y }, ImGuiCond_FirstUseEver );
        ImGui::SetNextWindowSize( { 310, 770 }, ImGuiCond_FirstUseEver );
        ImGui::Begin( "Hydrogen - kovaak's###kvk_aim" );
        if ( const ImVec2 p = ImGui::GetWindowPos( ); !ImGui::IsMouseDown( ImGuiMouseButton_Left ) && ( std::fabs( p.x - s.menu_x ) > 0.5f || std::fabs( p.y - s.menu_y ) > 0.5f ) ) { s.menu_x = p.x; s.menu_y = p.y; r.changed = true; }
        ImGui::PushItemWidth( 160 );

        static bind_t aim_bind, menu_bind, reset_bind;
        r.changed |= ImGui::Checkbox( "ai flicking", &s.enabled );
        r.changed |= bind_pill( "aim", aim_bind, s.key, true, { s.menu_key, "menu key" }, &s.key_mode,
            s.key_mode == "hold" ? "flicks while the key is held" : s.key_mode == "toggle" ? "the key turns the flicking on and off" : "flicks all the time" );
        r.changed |= colored( "fov circle", v.fov_circle, v.fov_color );

        if ( ImGui::CollapsingHeader( "flicking", ImGuiTreeNodeFlags_DefaultOpen ) )
        {
            r.changed |= slider( "score goal", o.flick.goal, 1000.f, 1950.f, "%.0f", "points of a 60 second run. the pace, the misses and the style follow it, and under stats is what such a run looks like. the hand is never more than 4.5% faster than the recorded player: if that is not enough, or the key was pressed late, the score is what gives way. the scores there are go ten by ten: 1870, 1880, 1890" );
            r.changed |= slider( "score spread", o.flick.spread, 0.f, 40.f, "%.0f", "how much the goal changes from one run to the next, so they do not all end the same. two of every three stay inside it" );
            r.changed |= slider( "score limit", s.limit, 0.f, 2000.f, s.limit < 1.f ? "off" : "%.0f", "the run goes for a score under this. if it still goes over, the flicking ends and the reset key of the game is pressed. 0 is off" );
            r.changed |= ImGui::Checkbox( "stats limit", &s.stats.on ); tip( "measures the run while it is played and counts an error each time something goes further than a run of this score does, plus the margin. with more errors than allowed the flicking ends and the reset key of the game is pressed, as with the score limit. one error alone never stops a run" );
            if ( s.stats.on )
            {
                r.changed |= slider( "margin", s.stats.margin, 0.f, 50.f, "%.0f%%", "how far over the range of this score something has to be to count as an error" );
                r.changed |= ImGui::SliderInt( "errors allowed", &s.stats.errors, 0, 30, "%d", ImGuiSliderFlags_AlwaysClamp ); tip( "a run may have this many errors. one more stops it" );
            }
            r.changed |= ImGui::Checkbox( "auto replay", &s.replay.on ); tip( "when a challenge ends it waits on the results, presses REPLAY and plays again, with the key already on. press the key to stop it; while this menu is open it waits. a run stopped by a limit also goes on by itself" );
            if ( s.replay.on )
            {
                r.changed |= slider( "results time", s.replay.delay, 1.5f, 30.f, "%.1f s", "how long the results stay on screen before replay. it changes a little every time, and starts again if you move the mouse" );
                r.changed |= slider( "runs in a row", s.replay.runs, 0.f, 50.f, s.replay.runs < 1.f ? "no end" : "%.0f", "it stops by itself after this many" );
                if ( s.key_mode == "hold" ) ImGui::TextWrapped( "auto replay needs the key in toggle or always: right-click it" );
            }
            if ( !st.note.empty( ) ) ImGui::TextWrapped( "%s", st.note.c_str( ) );
            std::string preset = s.preset;
            if ( pick( "preset", preset, preset_names, preset_names, 2, "settings made for one scenario. changing a value below keeps them but shows custom" ) ) { apply_preset( s, preset ); r.changed = true; }
            const auto before = r.changed;
            if ( ImGui::TreeNode( "fine tuning" ) )
            {
                r.changed |= slider( "fov radius", o.fov_radius, 10.f, 1500.f, "%.0f px", "only targets this close to the crosshair are selected" );
                r.changed |= slider( "aim height", o.aim_height, -100.f, 100.f, "%.0f%%", "-100 is the feet, 0 the centre, 100 the top" );
                r.changed |= flicking( o.flick );
                ImGui::TreePop( );
            }
            if ( const auto& f = st.flicks; f.shots )
                ImGui::TextDisabled( "run %d/%d (%.1f%%), %.0f per minute\npace %.0f%%, flick %.0f ms, video %.0f ms\n%.0f moves per second, delay %.0f ms", f.kills, f.shots, 100.f * f.kills / f.shots, f.score * 60.f / std::max( 1.f, f.seconds ), 100.f / std::max( 0.01f, f.tempo ), f.real * 1000.f, f.video * 1000.f, st.rate, st.late * 1000.f );
            else ImGui::TextDisabled( "no run yet" );
            if ( r.changed && !before ) s.preset = "custom";
        }
        if ( ImGui::CollapsingHeader( "stats", ImGuiTreeNodeFlags_DefaultOpen ) )
        {
            const auto& l = st.live; auto& m = s.stats;
            const auto e = stats::expect( o.flick.goal );
            const float second = ImGui::GetFontSize( ) * 12.f, third = ImGui::GetFontSize( ) * 17.f;
            // What it is now and what a run of this score has. White is inside, red is outside.
            const auto line = [ & ]( const char* name, const char* format, float value, bool ready, stats::range_t r, const char* range, const char* help )
            {
                char text[ 48 ], both[ 64 ];
                ImGui::TextDisabled( "%s", name ); tip( help );
                ImGui::SameLine( second );
                std::snprintf( text, sizeof text, format, value );
                if ( !ready ) ImGui::TextDisabled( "-" );
                else if ( value > r.hi * 1.005f || value < r.lo * 0.995f ) ImGui::TextColored( { 1.f, 0.45f, 0.4f, 1.f }, "%s", text );
                else ImGui::TextUnformatted( text );
                ImGui::SameLine( third );
                std::snprintf( both, sizeof both, range, r.lo, r.hi );
                ImGui::TextDisabled( "%s", both );
            };
            ImGui::TextDisabled( "now, and a run of %.0f", o.flick.goal );
            const bool late = l.seconds > 50.f, some = l.flicks >= 10;
            line( "kills", "%.0f", static_cast< float >( l.kills ), l.kills > 0, { 0.f, e.kills.hi }, "", "targets of the whole run" );
            ImGui::SameLine( third ); ImGui::TextDisabled( "%.0f-%.0f", e.kills.lo, e.kills.hi );
            line( "misses", "%.0f", static_cast< float >( l.shots - l.kills ), l.shots > 0, { 0.f, e.misses.hi }, "", "shots that hit nothing. the scores of the ranking have 1 to 7, 4 most of the times" );
            ImGui::SameLine( third ); ImGui::TextDisabled( "%.0f-%.0f", e.misses.lo, e.misses.hi );
            line( "time per target", "%.0f ms", l.gap, some, e.gap, "%.0f-%.0f", "from one kill to the next, mean of the run" );
            line( "best 5 seconds", "%.1f /s", l.best_rate, l.best_rate > 0.f, { 0.f, e.rate.hi }, "", "the most kills per second in any 5 seconds" );
            ImGui::SameLine( third ); ImGui::TextDisabled( "%.1f-%.1f", e.rate.lo, e.rate.hi );
            line( "quickest kill", "%.0f ms", l.quickest, l.quickest > 0.f, { e.quickest.lo, 9999.f }, "", "the least from one kill to the next" );
            ImGui::SameLine( third ); ImGui::TextDisabled( "%.0f-%.0f", e.quickest.lo, e.quickest.hi );
            line( "flick speed", "%.0f%%", l.speed, some, e.speed, "%.0f-%.0f", "peak speed against the five recorded players for the same distances: 100% is the middle of them" );
            line( "first stop", "%.0f ms", l.stop, some, e.stop, "%.0f-%.0f", "from a kill to the first stop of the hand, in the flicks of 8 to 18 degrees" );
            line( "click time", "%.0f ms", l.click, some, e.click, "%.0f-%.0f", "from the first stop to the kill: putting it right and clicking" );
            line( "exact stops", "%.0f%%", l.exact, l.flicks >= 40, e.exact, "%.0f-%.0f", "first stops that already are inside the target, without a correction" );
            line( "moves per flick", "%.2f", l.moves, some, e.moves, "%.2f-%.2f", "how many times the hand speeds up in one flick: 1 is a single stroke, the rest are the small corrections" );
            line( "accuracy", "%.1f%%", l.accuracy, l.shots > 0, { late ? e.accuracy.lo : 0.f, 100.f }, "", "kills of every 100 shots" );
            ImGui::SameLine( third ); ImGui::TextDisabled( "%.1f-%.1f", e.accuracy.lo, e.accuracy.hi );
            ImGui::TextDisabled( "errors" ); ImGui::SameLine( second );
            if ( l.errors > m.errors ) ImGui::TextColored( { 1.f, 0.45f, 0.4f, 1.f }, "%d", l.errors ); else ImGui::Text( "%d", l.errors );
            ImGui::SameLine( third ); ImGui::TextDisabled( "up to %d", m.errors );
            if ( !l.last.empty( ) ) ImGui::TextWrapped( "last error: %s", l.last.c_str( ) );
            if ( !l.stopped.empty( ) ) ImGui::TextWrapped( "last stop: %s", l.stopped.c_str( ) );
            if ( st.usual_frame > 0.f ) { ImGui::TextDisabled( "game %.0f fps, slow frames %.1f ms", 1000.f / st.usual_frame, st.slow_frame ); tip( "measured while it plays. one frame of every 100 takes at least the second number. for an even picture hold the game at 240 or 180 from outside (rivatuner or the panel of the graphics card), not with the limit of the game" ); }
            if ( ImGui::TreeNode( "limits" ) )
            {
                r.changed |= ImGui::Checkbox( "from the score goal", &m.by_goal ); tip( "the limits are the ranges above, which change with the score goal. off, they are the numbers below" );
                ImGui::BeginDisabled( m.by_goal );
                r.changed |= slider( "max kills/s", m.rate, 0.f, 6.f, m.rate <= 0.f ? "off" : "%.1f", "the most kills per second in any 5 seconds. 0 is off" );
                r.changed |= slider( "min kill time", m.quickest, 0.f, 300.f, m.quickest <= 0.f ? "off" : "%.0f ms", "the least from one kill to the next. 0 is off" );
                r.changed |= slider( "max flick speed", m.speed, 0.f, 200.f, m.speed <= 0.f ? "off" : "%.0f%%", "peak speed against the players, 25 flicks at a time. 0 is off" );
                r.changed |= slider( "min click time", m.click, 0.f, 250.f, m.click <= 0.f ? "off" : "%.0f ms", "from the first stop to the kill, 25 flicks at a time. 0 is off" );
                r.changed |= slider( "max exact stops", m.exact, 0.f, 100.f, m.exact <= 0.f ? "off" : "%.0f%%", "first stops inside the target, from 50 flicks on. 0 is off" );
                r.changed |= slider( "max accuracy", m.accuracy, 0.f, 100.f, m.accuracy <= 0.f ? "off" : "%.1f%%", "from 50 seconds on. 99.7 counts only a run without a miss. 0 is off" );
                ImGui::EndDisabled( );
                if ( ImGui::Button( "default limits" ) ) { const bool on = m.on; m = stats::limits_t{ }; m.on = on; r.changed = true; }
                ImGui::TreePop( );
            }
        }
        if ( ImGui::CollapsingHeader( "name" ) )
        {
            char text[ 49 ]{ };
            v.name.copy( text, 48 );
            if ( ImGui::InputText( "shown name", text, sizeof text ) ) { v.name = text; v.name.erase( std::remove( v.name.begin( ), v.name.end( ), ';' ), v.name.end( ) ); r.changed = true; }
            tip( "drawn over your name in the top bar of kovaak's. only you see it: the game, the leaderboards and the other players keep the real one. empty is off" );
            if ( !st.steam_name.empty( ) && ImGui::Button( ( "use steam name: " + st.steam_name ).c_str( ) ) ) { v.name = st.steam_name; r.changed = true; }
            float at[ 2 ] = { v.name_x, v.name_y };
            if ( ImGui::DragFloat2( "move it", at, 0.5f, -400.f, 400.f, "%.0f px" ) ) { v.name_x = at[ 0 ]; v.name_y = std::clamp( at[ 1 ], -100.f, 100.f ); r.changed = true; }
            tip( "drag if it does not sit right over the old one" );
        }
        if ( ImGui::CollapsingHeader( "settings" ) )
        {
            ImGui::AlignTextToFramePadding( );
            ImGui::TextUnformatted( "menu key" );
            r.changed |= bind_pill( "menu", menu_bind, s.menu_key, false, { s.key, "ai flicking" }, nullptr, "opens and closes this menu" );
            if ( !s.menu_key ) s.menu_key = 0xA3;
            ImGui::AlignTextToFramePadding( );
            ImGui::Text( "reset key: %s", key_name( s.reset_key ? s.reset_key : st.game_reset ? st.game_reset : default_reset ).c_str( ) );
            tip( s.reset_key ? "typed here. backspace goes back to the key of the game" : st.game_reset ? "read from the settings of kovaak's (reset session)" : "not found in the settings of kovaak's: bind here the key you have in the game for reset session" );
            r.changed |= bind_pill( "reset", reset_bind, s.reset_key, false, { s.menu_key, "menu key" }, nullptr, "the key kovaak's has for reset session. the score limit presses it. - uses the one of the game" );
            if ( st.sens.ready( ) ) { ImGui::Text( "sens  %.1f cm/360", cm_per_turn( st.sens.yaw, s.dpi ) ); tip( "what the program believes your sensitivity is. with your real dpi below it must match the cm/360 of your game" ); ImGui::SameLine( ); ImGui::TextDisabled( s.cm > 0.f ? "(typed)" : st.from_game ? "(game)" : "(measured)" ); }
            else ImGui::TextWrapped( "%s", "sens: waiting for the game" );
            r.changed |= ImGui::InputFloat( "mouse dpi", &s.dpi, 0.f, 0.f, "%.0f" ); tip( "the dpi of your own mouse" );
            r.changed |= ImGui::InputFloat( "my cm/360", &s.cm, 0.f, 0.f, "%.1f" ); tip( "0 is automatic. type it only when the line above does not match your game" );
            s.dpi = std::clamp( s.dpi, 100.f, 32000.f ); s.cm = std::clamp( s.cm, 0.f, 1000.f );
            r.changed |= ImGui::Checkbox( "save log", &s.log ); tip( "writes kvk_aim_log.csv in the program folder: camera, mouse, clicks and what stopped the hand. it starts again each time the program opens" );
            if ( ImGui::Button( "reset settings" ) ) { const auto sens = s.sens; const auto ratio = s.ratio; const auto memory = s.memory; s = settings_t{ }; s.sens = sens; s.ratio = ratio; s.memory = memory; r.changed = true; }
            ImGui::SameLine( );
            r.exit = ImGui::Button( "exit" ); tip( "end does the same" );
            ImGui::SameLine( );
            r.change = ImGui::Button( "change type" ); tip( "back to the first window: browser or kovaak's" );
        }

        ImGui::Spacing( );
        ImGui::PushStyleColor( ImGuiCol_Text, ImGui::GetStyleColorVec4( ImGuiCol_TextDisabled ) );
        if ( st.mode == kvk::play_t::unknown ) ImGui::TextUnformatted( "no scenario detected" );
        else if ( !st.error.empty( ) ) ImGui::TextWrapped( "%s", st.error.c_str( ) );
        else if ( st.count ) { const char* m = st.mode == kvk::play_t::freeplay ? "freeplay" : st.mode == kvk::play_t::challenge ? "challenge" : "benchmark"; ImGui::TextWrapped( "%s: %d target%s (%s)", m, st.count, st.count == 1 ? "" : "s", st.kind.c_str( ) ); }
        else { const char* m = st.mode == kvk::play_t::freeplay ? "freeplay" : st.mode == kvk::play_t::challenge ? "challenge" : "benchmark"; ImGui::TextWrapped( "%s: waiting for targets", m ); }
        if ( !st.sens.ready( ) || st.message.find( "failed" ) != std::string::npos || st.message.find( "cancelled" ) != std::string::npos ) ImGui::TextWrapped( "%s", st.message.c_str( ) );
        ImGui::PopStyleColor( );
        ImGui::PopItemWidth( );
        ImGui::End( );
        return r;
    }

    // Places of the top bar of kovaak's, measured in a window 1920 x 1024: the bar is centred and grows with the height.
    struct bar_t
    {
        float width, height;
        float k( ) const { return height / 1024.f; }
        float x( float at ) const { return width * 0.5f + ( at - 960.f ) * k( ); }
        float y( float at ) const { return at * k( ); }
    };

    // The new name over the old one, on a patch with the colour the bar has beside it.
    inline void draw_name( const visuals_t& v, float width, float height, ImVec2 origin, ImU32 back )
    {
        if ( v.name.empty( ) ) return;
        const bar_t b{ width, height };
        const ImVec2 at{ origin.x + b.x( 1536.f ) + v.name_x, origin.y + b.y( 27.f ) + v.name_y };
        const float room = 174.f * b.k( );
        auto* d = ImGui::GetBackgroundDrawList( );
        d->AddRectFilled( { std::floor( at.x - 3.f * b.k( ) ), std::floor( at.y - 11.f * b.k( ) ) }, { std::ceil( at.x + room ), std::ceil( at.y + 13.f * b.k( ) ) }, back );
        ImFont* font = label ? label : normal;
        float size = 19.f * b.k( );
        ImVec2 box = font->CalcTextSizeA( size, FLT_MAX, 0.f, v.name.c_str( ) );
        if ( box.x > room ) { size *= room / box.x; box = font->CalcTextSizeA( size, FLT_MAX, 0.f, v.name.c_str( ) ); }
        d->AddText( font, size, { std::floor( at.x ), std::floor( at.y - box.y * 0.5f ) }, IM_COL32( 235, 235, 235, 255 ), v.name.c_str( ) );
    }

    // Only the fov circle is drawn, around the crosshair of the game.
    // A circle larger than the screen draws nothing, and a window that draws nothing should not be over the game.
    inline bool circle_seen( const settings_t& s, const status_t& st, float width, float height )
    {
        return s.visuals.fov_circle && st.mode != kvk::play_t::unknown && s.options.fov_radius < 0.5f * std::hypot( width, height );
    }

    inline void draw_visuals( const settings_t& s, const status_t& st, float width, float height, ImVec2 origin )
    {
        const auto& v = s.visuals;
        if ( !circle_seen( s, st, width, height ) ) return;
        const ImVec2 centre{ origin.x + width * 0.5f, origin.y + height * 0.5f };
        const float* c = v.fov_color;
        ImGui::GetBackgroundDrawList( )->AddCircle( centre, s.options.fov_radius, ImGui::ColorConvertFloat4ToU32( { c[ 0 ], c[ 1 ], c[ 2 ], c[ 3 ] } ), 96 );
    }
}
