# Herramientas

Python 3 con numpy y scipy (`rapidocr_onnxruntime` solo para `ocr.py`), g++, ffmpeg, MinGW; Wine y Xvfb para las pruebas del exe. Son scripts de trabajo: ajusta nombres y tiempos dentro de ellos.

## Simular (`tools/sim`)
```
tools/sim/run.sh 80 GOAL=1880              # dónde cae el score
tools/sim/run.sh 80 GOAL=1880 FRESH=1      # primera run, sin nada aprendido
tools/sim/run.sh 80 GOAL=1880 DROP=0.007   # un PC que pierde 1-2 clics por run
```
Resultados de la 3.1 (80 runs): goal 1870 → 1872 de media; 1880 → 1882, 92 % en banda; 1890 → 1892; primera run 88 %; con clics perdidos 68 %.

El simulador imita fotogramas, retraso de lectura y de clic, pero **no es el juego**: el PC real suele añadir algo más.

## De un video a números (`tools/analysis`)
Los scripts leen y escriben en su propia carpeta. Con `X` como nombre del video:
1. `gcc -O2 blobs.c -o blobs -lm`
2. `ffmpeg -i video -vf scale=1920:1080 -f rawvideo -pix_fmt gray - | ./blobs -m x y ancho alto … > X.b` encuentra los targets. `-m` tapa zonas (contadores, cámara de la mano, la mira si tiene sombra). `-hud x y w h X.hud` guarda un recorte para `ocr.py`.
3. `python3 cam.py X` reconstruye la cámara → `X.cam`. `CYV=522.7` si la ventana tiene barra. `camj.py` aguanta saltos grandes (30 fps, menús).
4. `ffmpeg -i video -ac 1 -ar 16000 -f s16le X.pcm` y `au.py` / `hkg.py` sacan los kills del sonido → `X.kills`. Comprueba que el número de kills coincide con el de la pantalla de resultados.
5. `python3 deep.py` compara las runs; añade la tuya en `HYD`.
6. Para añadir un jugador: ponlo en `SRC` de `genall.py`, ejecuta `genall.py`, `genlib.py salida.hpp`, y crea su `style_t` (`chfit.py` / `choice5.py` ajustan su elección de target).

Con los datos incluidos (`V2`=1800, `J`=1821, `H`=1880, `P2`=1900, `Q2`=1902), `python3 genall.py && python3 genlib.py ../../src/flick_library.hpp` reproduce la biblioteca **exactamente**. Los `.cam` y `.kills` son pickles de Python: ábrelos solo si vienen de este repositorio. Los videos no están aquí por tamaño y porque son de otras personas.

## Probar el exe en Linux (`tools/wine`)
`fake_game.cpp` imita a KovaaK's (mismo nombre, mismas direcciones, run de 60 s y botón REPLAY); `stamp.py` le pone la fecha de compilación que Hydrogen espera. `wt31.sh` prueba instalar sobre una versión anterior y `go.sh` juega runs. Tienen rutas fijas a `/tmp/kz`: son un ejemplo que hay que adaptar.
- Wine fallaba con "free(): invalid pointer" hasta arrancarlo con el entorno limpio (`env -i …`, ver `w.sh`).
- Espera a que la primera copia haya abierto su ventana antes de lanzar la segunda, o no la reconoce.
