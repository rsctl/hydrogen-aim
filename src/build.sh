#!/bin/bash
# Builds Hydrogen.exe on Linux with MinGW (apt install mingw-w64 python3). Run it from anywhere.
set -e
cd "$(dirname "$0")"
python3 pack_engine.py
O=$(mktemp -d)
x86_64-w64-mingw32-windres app.rc -O coff -o "$O/app.res"
for c in xz/*.c; do x86_64-w64-mingw32-gcc -O2 -c "$c" -o "$O/$(basename "${c%.c}").o"; done
x86_64-w64-mingw32-g++ -O2 -std=c++20 -static -mwindows -DUNICODE -D_UNICODE -I. -Iimgui main.cpp imgui/*.cpp "$O"/*.o "$O/app.res" \
  -ld3d11 -ld3dcompiler_47 -ldwmapi -lwinmm -lgdi32 -limm32 -ladvapi32 -lshell32 -lcomdlg32 -o "${1:-Hydrogen.exe}"
rm -rf "$O"
