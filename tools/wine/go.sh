# go <runs> <seconds> <ini lines...>: the stand-in game with Hydrogen on it
. ./w.sh; R=/tmp/kz/wp4/drive_c/k9
go(){ local runs=$1 len=$2; shift 2; $W wineserver -k; sleep 1; pgrep -f "Xvfb :78" >/dev/null || (env -i PATH=/usr/bin:/bin setsid Xvfb :78 -screen 0 1920x1080x24 >/dev/null 2>&1 &); sleep 1; rm -rf $R/hy $R/fake.txt; rm -rf /tmp/kz/wp4/drive_c/users/*/AppData/Local/Hydrogen; mkdir -p $R/hy; cp /tmp/kz/build/H31/${EXE:-Hydrogen.exe} $R/hy/Hydrogen.exe; (echo "engine = 9"; for l in "$@"; do echo "$l"; done) > $R/hy/kvk_aim.ini
 ($W setsid wine 'C:\k9\steam\FPSAimTrainer\Binaries\Win64\FPSAimTrainer-Win64-Shipping.exe' $runs $len ${PLAY:-0} >/dev/null 2>&1 &); sleep 3; ($W setsid wine 'C:\k9\hy\Hydrogen.exe' kovaaks >/tmp/kz/fake/hy.txt 2>&1 &); }
key(){ $W wine 'C:\k9\press.exe' $1 >/dev/null 2>&1; }
shot(){ env DISPLAY=:78 ffmpeg -v error -y -f x11grab -video_size 1920x1080 -i :78+0,0 -frames:v 1 /tmp/kz/m/k/$1.png; }
until_front(){ for i in 1 2 3 4 5; do $W wine 'C:\k9\info.exe' | head -1 | grep -q "front.*$1" && return; key 163; sleep 0.8; done; }
# old <ini text>: like go, with exactly this settings file
old(){ $W wineserver -k; sleep 2; pgrep -f "Xvfb :78" >/dev/null || (env -i PATH=/usr/bin:/bin setsid Xvfb :78 -screen 0 1920x1080x24 >/dev/null 2>&1 &); sleep 1; pgrep -f "Hydrogen.exe" | xargs -r kill 2>/dev/null; sleep 1; rm -rf $R/hy $R/fake.txt; rm -rf /tmp/kz/wp4/drive_c/users/*/AppData/Local/Hydrogen; mkdir -p $R/hy; cp /tmp/kz/build/H31/${EXE:-Hydrogen.exe} $R/hy/Hydrogen.exe; printf "$1" > $R/hy/kvk_aim.ini
 ($W setsid wine 'C:\k9\steam\FPSAimTrainer\Binaries\Win64\FPSAimTrainer-Win64-Shipping.exe' 99 60 ${PLAY:-0} >/dev/null 2>&1 &); sleep 3; ($W setsid wine 'C:\k9\hy\Hydrogen.exe' kovaaks >/tmp/kz/fake/hy.txt 2>&1 &); }
