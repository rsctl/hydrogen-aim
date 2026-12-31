#include <windows.h>
#include <cstdlib>
int WINAPI WinMain( HINSTANCE, HINSTANCE, LPSTR l, int ) { const int vk = atoi( l ); INPUT i{ }; i.type = INPUT_KEYBOARD; i.ki.wVk = vk; i.ki.wScan = MapVirtualKeyW( vk, 0 ); i.ki.dwFlags = vk == 0xA3 ? KEYEVENTF_EXTENDEDKEY : 0; SendInput( 1, &i, sizeof i ); Sleep( 300 ); i.ki.dwFlags |= KEYEVENTF_KEYUP; SendInput( 1, &i, sizeof i ); return 0; }
