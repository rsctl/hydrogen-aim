#!/bin/bash
# Where the scores land: run.sh <runs> [VAR=value ...]   for example: run.sh 100 GOAL=1880
# FRESH=1 forgets what was learned of the computer before every run, as the first run after installing. DROP=0.007 loses clicks. STYLE, SPREAD, CAP, MISSES, PAUSES: as in the menu.
set -e
cd "$(dirname "$0")"
runs=${1:-60}; shift || true
g++ -O2 -march=native -std=c++20 -w -DHASLEAD -I../../src -o sim simn.cpp
env DTS=9600 FPS=235 JIT=0.03 CAPJIT=0 CLAT=0.004 READ=0.002 LATE=0.002 GOAL=1880 SPREAD=7 SEED=5 "$@" ./sim "$runs" "${OUT:-/dev/null}" 2>/dev/null | python3 st.py "$*"
