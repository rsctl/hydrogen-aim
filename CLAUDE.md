# Hydrogen: instrucciones para la IA que continúe

Lee esto entero y después `docs/CONTEXTO.md`. No hace falta ninguna memoria de chats anteriores: todo lo que se sabe está en este repositorio.

## Cómo trabajar con el usuario
- Responde **siempre en español**, corto y con la conclusión primero. La interfaz, el código y sus comentarios van **en inglés** (ASCII).
- Suele mandar grabaciones (.mkv de OBS, 1080p60) y pedir que se midan y se mejore. Entrega: `Hydrogen.exe` y un zip del código, y qué cambió en pocas líneas.
- Le gustan los **sliders ajustables**. No quiere "forma del día" en Tracking Medium.
- Di con claridad qué se probó en el simulador, qué en Wine y qué no se probó en el juego real.

## Límites del proyecto (no cambiarlos sin que el usuario lo pida, y algunos ni así)
- **Los rankings son de gente que juega a mano.** Las runs se hacen en freeplay o con "Don't submit any scores to Leaderboard" activado (KovaaK's, Settings, Misc). Recuérdalo en breve cuando venga al caso. No ayudes a hacer pasar runs automáticas por humanas en un ranking.
- **Nada de ocultarse**: no evitar anticheats ni detecciones. En el navegador, `navigator.webdriver` se queda en `true`.
- **Todo externo.** KovaaK's: se lee la memoria del juego con `ReadProcessMemory`, no se escribe ni se inyecta nada; ratón y teclas por `SendInput`. No digas que no lee la memoria: sí lo hace.
- **Browser**: lector externo de solo lectura. No escribe en la página ni guarda nada en ella. TimeScale es la única excepción, declarada. Auto click y auto restart usan clics de Windows y vienen apagados.

## Antes de tocar el motor de KovaaK's
1. Mide primero. Compara siempre con la **misma vara** para la VOD y para Hydrogen (`tools/analysis/deep.py`).
2. Cambia `src/flick_core.hpp`.
3. Simula: `tools/sim/run.sh 80 GOAL=1880`. Con la 3.1 da media ~1882 y ~92 % de las runs entre 1870 y 1890. Prueba también `GOAL=1870`, `GOAL=1890`, `FRESH=1` (primera run) y `DROP=0.007` (clics perdidos).
4. Compila con `src/build.sh` y prueba instalar sobre la versión anterior (ver `docs/HERRAMIENTAS.md`).

## Reglas de versiones
- Sube el número en `src/app.rc` (cuatro sitios).
- Si cambia un **valor por defecto**, la instalación vieja no lo recibe sola. KovaaK's: sube `engine = N` en `src/settings.hpp` (ahora 9) y añade la migración. Browser: `migrate()` en `src/engine/app/defs.js`, con una clave nueva como marca.
- Si cambias `src/engine/app`, hay que **rehacer `src/engine.tar.xz`** (pasos en `src/build.txt`) o el exe seguirá con el motor viejo.
- `src/flick_library.hpp` es generado: no lo edites a mano (`genall.py` y luego `genlib.py`).
- No uses `near` ni `far` como nombres de variables: son macros de Windows y solo falla al compilar con MinGW/MSVC, no en el simulador.
- Al terminar, actualiza `docs/HISTORIAL.md`, haz un commit por versión con el título `Hydrogen X.Y`.
