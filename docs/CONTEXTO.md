# Contexto

## Qué se busca
El usuario quiere que la forma de jugar sea **coherente con el score** que sale: que la velocidad del flick, el microajuste, la espera antes del clic, el ritmo y los misses sean los de una persona que saca ese score, tanto a la vista como en los números. "Blatant" es su palabra para lo que no encaja.

- **KovaaK's 1w6ts**: entre **1870 y 1890** puntos (score goal 1880).
- **Exact Aiming** (aim400kg): 40 000 a 41 000. Por defecto, objetivo 40 500 ± 200.
- **Tracking Medium**: por defecto 6130. **Strafe Tracking**: por defecto 5300.

En todos los modos se elige un **score** y de él salen los demás valores. El antiguo parámetro "skill" ya no se usa.

## Su equipo
- 86 cm/360 en KovaaK's. Graba con OBS a 1080p60. El juego le va a unos 240 fps o menos mientras graba.
- Tecla por defecto: `T` en toggle. El toggle se apaga cuando termina el escenario.

## Lo que pidió y sigue en pie
- Un solo exe que pregunta: navegador o KovaaK's. Los dos menús tienen el mismo aspecto.
- Al abrir, busca otra instalación: cierra ese proceso, borra su carpeta y conserva teclas y parámetros.
- `score limit`: si el score se pasa, para y pulsa la tecla que reinicia la run.
- `stats limit`: mide la run en vivo y la para si se sale demasiado de lo que hace una persona con ese score. Desde la 3.1 cuenta errores (5 permitidos) y tiene un margen (10 %), porque al principio paraba demasiado.
- `auto replay`: al acabar una Challenge espera en los resultados, pulsa REPLAY y sigue.
- `shown name`: dibuja otro nombre encima del suyo, solo en su pantalla.
- De KovaaK's se quitaron el "legit aim" y el "aim assist" clásico: solo queda AI flicking.

## Quejas repetidas y su causa real
| Lo que dijo | Lo que era |
|---|---|
| "El cursor no se mueve como en el video" | El camino tiene que ser el flick grabado entero, no una curva calculada |
| "Ya no se saca el score goal" (2.6) | El límite de ritmo se medía en tiempo pedido, no en tiempo real |
| "El click time es demasiado rápido" | Casi siempre es el **frenado y el microajuste en targets cercanos**, no la espera ya dentro del target |
| "Los microajustes son muy exactos" | La primera parada caía sobre el target; las personas suelen quedarse cortas y corrigen |
| "Va muy rápido para ese score" | Ráfagas: el mejor tramo de 5 s y los kills de menos de 170 ms |

## Pendiente
- **La 3.1 no está comprobada con una grabación nueva** en el juego real, solo en el simulador y con el juego falso en Wine.
- **`board_guard.hpp` no está conectado.** Sabe leer si "Don't submit any scores to Leaderboard" está activado, pero `main.cpp` no lo usa, así que nada impide jugar una Challenge con el envío activado. Lo sano es conectarlo.
- KovaaK's se actualiza y cambian sus direcciones: `src/kvk_offsets.hpp` solo vale para la versión con `build_timestamp 0x6b1afa62`.
- Solo hay flicks grabados de un escenario de KovaaK's. Para otro hacen falta VODs de ese escenario.
