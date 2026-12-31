# Arquitectura

C++20 y Dear ImGui (Direct3D 11). `main.cpp` incluye todo lo demás; los `*_core.hpp` no dependen de Windows y se pueden compilar en Linux.

## Común
| Archivo | Qué hace |
|---|---|
| `main.cpp` | Ventana encima del juego, hilo del ratón, une todas las piezas de KovaaK's |
| `selector.hpp` | Primera ventana: browser o KovaaK's |
| `home_folder.hpp` | Instalación: cierra y borra la anterior, conserva ajustes y `kvk_aim_runs.csv` |

## KovaaK's
| Archivo | Qué hace |
|---|---|
| `kvk_offsets.hpp`, `kvk_reader.hpp` | Direcciones y lectura de cámara, targets y modo (Unreal 4.26) |
| `sens_core.hpp`, `motion_core.hpp` | Grados por cuenta de ratón y resto que no cabe en una cuenta entera |
| `aim_core.hpp` | De lo leído a ángulos; reconoce cuándo un target es nuevo |
| **`flick_core.hpp`** | **El motor**: elige target, elige flick grabado, lo adapta, dispara, lleva el ritmo hacia el score |
| `flick_library.hpp` | 826 flicks y 5 primeros flicks de cinco runs humanas (generado) |
| `run_core.hpp` | Kills y shots como los cuenta el juego |
| `stats_core.hpp` | Mide la run en vivo; `expect(goal)` dice cómo es una run de ese score |
| `replay_core.hpp` | Encuentra y pulsa REPLAY |
| `game_keys.hpp` | Lee de `Input.ini` la tecla de reiniciar |
| `board_guard.hpp` | Lee si el envío de scores está desactivado. **Sin conectar** |
| `settings.hpp`, `menu.hpp` | Ajustes (`kvk_aim.ini`, con migraciones por `engine`) y menú |

### Cómo funciona el motor (`flick_core.hpp`)
Se llama a `see()` con cada fotograma del juego y a `tick()` cada milisegundo. Ángulos en grados, x a la derecha, y arriba.

1. **`choose`**: puntúa cada target por distancia, giro, vertical, si tiene otro al lado y si acaba de aparecer, con duda aleatoria. Los pesos están en `style_t`, sacados de ajustar un modelo logit a cada jugador. El más cercano gana un 77-87 % de las veces.
2. **`start`**: busca en la biblioteca flicks parecidos (distancia, dirección, velocidad de entrada), los gira y escala, y decide cuánto duran con la **ley de tiempo**: `base + slope·ln(D/0,86 + 1) + far·max(0, D−28) + upright·sin²(dir)`.
3. **`path`**: el camino. Escala el error de la primera parada con `micro`, y al final lleva la mira al punto del clic.
4. **Clic**: cuando el flick grabado llega a su kill, y solo si la mira está dentro. Si no, corrige. Adelanta el botón lo que el juego tarda en mostrar el kill (`kill_delay_`, medido).
5. **`tempo`**: calcula cuántos shots faltan para el score y acelera o frena. La mano nunca va más de un **4,5 %** más rápida que la grabada; si no llega, cede el score.
6. **Misses**: unos pocos planeados por run, repartidos. Aprende cuántos añade el PC por su cuenta (`memory_t`, guardado entre runs) y planea menos.

Estilos (`styles[]`): classic (1800), glide (1900 y 1902), careful (1880), steady (1821). Con "by score": menos de 1810 classic, hasta 1894 steady, desde 1895 glide.

## Browser
| Archivo | Qué hace |
|---|---|
| `browser_run.hpp`, `browser_menu.hpp`, `browser_helpers.hpp` | Ventana, menú, círculo y marcadores |
| `browser_engine.hpp`, `browser_mode.hpp` | Descomprime y arranca el motor; cierra uno anterior |
| `engine/app/host.js` | Ajustes y configs; habla con el exe con un JSON por línea |
| `engine/app/tracker.js` | Abre el navegador (playwright-core), lee la página y mueve el ratón (koffi) |
| `engine/app/defs.js` | **Todas las opciones**: textos, valores por defecto, `migrate()` |
| `engine/app/flick-model.js`, `flick-replay.js`, `flick-library.js` | Exact Aiming, con flicks del TOP 1 (42612) |
| `engine/app/video-trace.js`, `trace-presets.js` | Tracking Medium |
| `engine/app/strafe-model.js` | Strafe Tracking |
