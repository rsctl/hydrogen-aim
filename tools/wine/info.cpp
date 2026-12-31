#include <windows.h>
#include <cstdio>
#include <cstdlib>
static void who( const char* l, HWND f ) { char n[ 64 ]{ }; DWORD p = 0; RECT r{ }; GetClassNameA( f, n, 64 ); GetWindowThreadProcessId( f, &p ); GetWindowRect( f, &r ); printf( "%s %p %s pid %lu vis %d ex %lx rect %ld %ld %ld %ld\n", l, f, n, p, IsWindowVisible( f ), GetWindowLongW( f, GWL_EXSTYLE ), r.left, r.top, r.right, r.bottom ); }
int main( ) {
  who( "front", GetForegroundWindow( ) ); POINT at; GetCursorPos( &at ); who( "under", WindowFromPoint( at ) ); CURSORINFO q{ sizeof q }; GetCursorInfo( &q ); printf( "cursor %lx %p at %ld %ld\n", q.flags, q.hCursor, at.x, at.y );
  EnumWindows( [ ]( HWND w, LPARAM ) -> BOOL { if ( IsWindowVisible( w ) ) who( " z", w ); return TRUE; }, 0 );
}
