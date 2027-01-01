# Exact Aiming 3.3 · Curvatura y frenada

En el TOP 1 la distancia entre blancos ayuda a estimar la curvatura relativa. Para estimar cuánto queda por mover al final, la señal más útil de esta partida es el margen al borde en la primera frenada. Ambos controles están en **Browser → AI flicking → Exact Aiming → Recorded → Movement**. Úsalo en práctica libre sin enviar resultados.

## Qué cambia

- **Path control** mide el desvío transversal de cada toma. Interpola los cuatro intervalos de distancia y considera la velocidad lateral de entrada y los primeros dos fotogramas del recorrido previsto. Amplifica la parte ancha de un arco moderado, conserva los dos lóbulos de una doble curva y atenúa quiebros y picos de velocidad aislados en recorridos casi rectos. Deja intacta una recta perfecta. La dirección del siguiente blanco ya participa en la selección de la toma.
- **Adaptive braking** busca el primer mínimo de velocidad tras el impulso en la malla de 240 Hz. Una vez por recorrido, comprueba el error observado y toma el menor radio entre el actual y el previsto al terminar. Incluye una reserva por el desplazamiento hasta la primera muestra editable. Con margen reduce el tramo restante gradualmente y desplaza su punto final. Junto al borde o fuera mantiene el destino y reduce parte del rodeo si lo hay, sin eliminar la vuelta tras pasarse. Conserva la corrección completa si faltan al menos 25 px. No cambia el momento programado del clic.
- Los dos valores empiezan al 100 %. Poner ambos a 0 % recupera la 3.2 manteniendo el resto de ajustes. **Micro-adjustment control** sigue regulando la escala de la toma según el radio. Se respetan las preferencias guardadas. Quedan fuera del ajuste la apertura inicial, las trayectorias de fallo programadas, los desplazamientos inferiores a 40 px CSS, Custom, Tracking y KovaaK's. Si falta un mínimo fiable, se conserva el remate grabado.

## Mediciones de la referencia

De 331 intervalos del TOP 1 se comparan 309. Se descartan el inicio, lecturas ambiguas, intervalos con fallo, separaciones inferiores a 40 px y trayectos que superan el doble de la separación. Hay 300 con frenada identificable. A 60 fps se busca después del pico el primer mínimo local de velocidad suavizada que no supera el 18 % del pico. Se excluye la última muestra del recorrido posterior para reducir contaminación de la salida siguiente. Difiere del criterio inicial de la [3.2](EXACT-AIMING.md).

El desvío es la distancia perpendicular máxima respecto a la recta entre la salida y la frenada, o el final cuando el impulso es continuo. El porcentaje usa la separación entre centros. Los píxeles de la segunda captura se multiplican por 1,10 para comparar los campos.

| Separación (px) | Casos | Desvío mediano (px) | Mediana relativa | Percentil 90 |
|---|---:|---:|---:|---:|
| 40 a menos de 150 | 54 | 4,28 | 4,57 % | 7,80 % |
| 150 a menos de 350 | 119 | 8,08 | 3,34 % | 7,27 % |
| 350 a menos de 550 | 85 | 12,32 | 2,85 % | 5,40 % |
| Desde 550 | 51 | 14,88 | 1,97 % | 4,43 % |

Hay 34 dobles curvas con excursiones a ambos lados mayores que el máximo entre 3 px y el 1,2 % de la separación. Entre el resto hay 101 arcos por encima del mayor de 3 px y el 4 %, y 174 trayectos casi rectos. En 55 de 58 salidas con más de 3 px por cuadro de deriva transversal, el desvío dominante tiene el mismo signo. Ambas medidas usan parte del mismo trazo. La correlación de Spearman con el desvío relativo es −0,34 para la distancia, +0,26 para esa deriva, −0,08 para el giro posterior y −0,07 para el radio final. Estas asociaciones no identifican la intención del jugador.

## Comparación offline

Se aislaron las trayectorias de la 3.2 y la 3.3 con seis semillas por secuencia. En cada par se usaron los mismos centros, radios estimados, semilla, posición y enlace de entrada de la 3.2. Se simularon 16 ms de enlace, velocidad del 102 %, suavidad de 1,042 y lectura del error sobre la trayectoria ideal a 240 Hz. Para medir se redondearon las posiciones y se muestrearon a 60 Hz. Cada versión se agrupa por su propia frenada. Son repeticiones de las mismas geometrías, no partidas independientes ni una prueba de Windows.

| Medida | TOP 1 real | 31/12 real | 3.2 → 3.3 con centros del 31/12 | 3.2 → 3.3 con centros del TOP 1 |
|---|---:|---:|---:|---:|
| Trayectorias | 309 | 288 | 1 728 por versión | 1 854 por versión |
| Desvío relativo mediano | 3,11 % | 2,88 % | 2,55 → 2,81 % | 2,90 → 3,22 % |
| Curvas desde el 8 % | 16 | 12 | 33 → 44 | 70 → 113 |
| Casi rectas irregulares | 13 | 27 | 85 → 78 | 65 → 44 |
| Recorrido dentro por más de 2 px | 3,7 px | 8,9 px | 5,99 → 3,65 px | 5,16 → 3,33 px |
| Nueva aceleración en ese grupo | 10 % | 30 % | 24,8 → 7,2 % | 24,9 → 10,9 % |
| Borde ±2 px | 9,7 px | 11,2 px | 9,99 → 9,24 px | 9,65 → 9,06 px |
| Fuera entre 2 y 10 px | 13,6 px | 16,0 px | 13,58 → 12,75 px | 13,75 → 13,23 px |
| Fuera entre 10 y 25 px | 21,9 px | 26,1 px | 25,17 → 25,16 px | 24,14 → 23,89 px |

En la referencia, la correlación entre el recorrido tras frenar y el error al borde es 0,78. Con los centros del TOP 1 siguen sobrando algunos arcos cortos intensos (14,8 % frente a 9,3 % en distancias menores de 150 px). La frecuencia de rectas irregulares queda baja en esa secuencia y la corrección entre 10 y 25 px fuera del borde sigue larga. El cambio conserva la vuelta necesaria en vez de forzar una distancia fija. La prueba no modela la latencia del ratón, los clics ni el efecto acumulado de enlazar una partida completa.

## Índice de los casos destacados

Se marcan los 16 desvíos del 8 % o más y los 13 recorridos casi rectos con irregularidad. De estos últimos, 10 cambian de dirección 10° o más entre dos pasos de al menos 8 px y el 30 % del pico. En otros tres, un paso tras el arranque alcanza el 45 % del pico y supera en al menos un 40 % el promedio de sus vecinos. Los tres son saltos de menos de 50 px, sensibles al redondeo y al muestreo. Los tiempos en segundos van del inicio del intervalo al cambio de blanco. El radio se mide al frenar.

| Acierto | Tiempo (s) | Separación (px) | Radio (px) | Desvío | Señal observada | Llegada |
|---:|---:|---:|---:|---:|---|---|
| 24 | 10,88–11,30 | 745,6 | 6,0 | 10,78 % | Máximo al 60 % del tiempo hasta frenar | Pasado |
| 34 | 14,77–15,23 | 491,6 | 6,0 | 9,25 % | Máximo al 50 % del tiempo hasta frenar | Corto |
| 47 | 19,77–20,10 | 255,5 | 6,0 | 3,70 % | Giro de 11,8° | Dentro |
| 51 | 21,15–21,47 | 229,1 | 8,0 | 9,38 % | Máximo al 44 % del tiempo hasta frenar | Lateral |
| 79 | 31,30–31,65 | 343,5 | 7,0 | 13,29 % | Deriva inicial de 5,2 px/cuadro | Pasado |
| 83 | 32,73–33,05 | 216,8 | 11,0 | 8,57 % | Máximo al 60 % del tiempo hasta frenar | Dentro |
| 87 | 33,97–34,25 | 48,3 | 9,0 | 4,10 % | Pico ×1,45 | Corto |
| 104 | 39,35–39,65 | 124,0 | 9,0 | 1,31 % | Giro de 10,3° | Dentro |
| 107 | 40,35–40,65 | 152,4 | 5,0 | 2,75 % | Giro de 15,3° | Corto |
| 121 | 44,78–45,08 | 168,4 | 10,0 | 8,85 % | Deriva inicial de 4,0 px/cuadro | Dentro |
| 122 | 45,07–45,38 | 179,5 | 10,0 | 8,48 % | Máximo al 60 % del tiempo hasta frenar | Pasado |
| 148 | 53,18–53,47 | 174,3 | 13,0 | 10,03 % | Deriva inicial de 4,7 px/cuadro | Dentro |
| 168 | 59,10–59,42 | 114,2 | 5,0 | 8,18 % | Deriva inicial de 3,4 px/cuadro | Corto |
| 169 | 59,40–59,75 | 368,7 | 13,0 | 2,46 % | Giro de 12,3° | Lateral |
| 175 | 61,10–61,38 | 78,8 | 20,0 | 9,39 % | Máximo al 57 % del tiempo hasta frenar | Dentro |
| 176 | 61,37–61,70 | 374,1 | 15,0 | 3,66 % | Giro de 11,7° | Dentro |
| 195 | 66,90–67,07 | 48,3 | 11,0 | 4,94 % | Pico ×1,60 | Dentro |
| 212 | 71,68–71,92 | 124,2 | 11,0 | 3,71 % | Giro de 12,5° | Corto |
| 218 | 73,83–73,97 | 44,2 | 29,0 | 9,65 % | Máximo al 67 % del tiempo hasta frenar | Dentro |
| 226 | 76,00–76,25 | 135,8 | 13,0 | 9,01 % | Máximo al 56 % del tiempo hasta frenar | Dentro |
| 238 | 79,15–79,32 | 161,5 | 32,0 | 13,68 % | Deriva inicial de 7,3 px/cuadro | Continuo |
| 266 | 86,00–86,22 | 149,6 | 20,0 | 1,57 % | Giro de 11,9° | Dentro |
| 267 | 86,20–86,52 | 405,5 | 12,0 | 1,65 % | Giro de 10,9° | Lateral |
| 273 | 87,68–87,83 | 99,6 | 15,0 | 3,41 % | Giro de 11,3° | Continuo |
| 274 | 87,82–88,07 | 243,1 | 23,0 | 8,11 % | Máximo al 45 % del tiempo hasta frenar | Dentro |
| 284 | 90,30–90,48 | 90,2 | 15,0 | 8,63 % | Doble curva | Continuo |
| 322 | 99,63–99,85 | 136,1 | 15,0 | 3,11 % | Giro de 15,3° | Dentro |
| 329 | 101,35–101,48 | 49,2 | 16,0 | 2,70 % | Pico ×1,48 | Dentro |
| 330 | 101,47–101,63 | 232,2 | 28,0 | 9,11 % | Deriva inicial de 6,7 px/cuadro | Dentro |
