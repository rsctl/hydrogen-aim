# Medidas de 1wall 6targets small

## Hechos del escenario
- **score = 10 · kills² / shots**, 60 segundos. Cada shot de más vale unos +10 y cada miss unos −20. Para 1880: 191 de 194, 190 de 192, 188 de 188…
- Radio del target ~0,42-0,43°. El target nuevo aparece en el fotograma siguiente al kill. Siempre hay 6.
- Focal a 1920 px: 763,7. Centro: (959,5; 539,5) en pantalla completa; Y 522,7 si la ventana tiene barra.

## Los cinco jugadores
| Score | Kills / shots | Estilo |
|---|---|---|
| 1800,85 | 184 / 188 | Se pasa del target, vuelve y para |
| 1821,30 | 187 / 192 | El más tranquilo: se queda corto y corrige. Video de 360p a 30 fps |
| 1880,46 | 191 / 194 | Primer golpe explosivo que acaba sobre el target. 86 cm/360 |
| 1900,81 | 194 / 198 | Se queda 0,6-1° corto, se desliza y dispara en marcha |
| 1902,40 | 197 / 204 | Como el anterior, más extremo |

Medido igual para todos con `tools/analysis/deep.py`. Cerca: menos de 8°, medio: 8-18°, lejos: más de 18°. La última columna es la media de cuatro runs reales de Hydrogen 3.0.

| | 1800 | 1821 | 1880 | 1900 | 1902 | Hydrogen 3.0 |
|---|---|---|---|---|---|---|
| Pico cerca (°/s) | 66 | 58 | 73 | 69 | 59 | 67 |
| Pico medio | 136 | 130 | 144 | 128 | 126 | 148 |
| Pico lejos | 221 | 227 | 240 | 225 | 243 | 251 |
| Primera parada → kill, cerca (ms) | 117 | 108 | 100 | 117 | 108 | 117 |
| Primera parada → kill, medio | 125 | 125 | 117 | 117 | 117 | 123 |
| Primera parada → kill, lejos | 142 | 133 | 142 | 142 | 142 | 150 |
| Dentro del target, medio (ms) | 58 | 42 | 67 | 33 | 25 | 56 |
| Casi quieto, medio (ms) | 146 | 142 | 142 | 133 | 125 | 143 |
| Velocidad en el clic, medio (°/s) | 5,7 | 7,8 | 4,5 | 7,4 | 11,2 | 4,5 |
| Corto (−) o pasado (+), lejos (°) | 0,60 | −0,56 | −0,01 | −0,68 | −1,22 | −0,57 |
| Para dentro a la primera, medio (%) | 30 | 17 | 32 | 14 | 7 | 10 |
| Impulsos por flick, lejos | 1,6 | 1,8 | 1,6 | 1,9 | 1,8 | 2,3 |
| Máximo en 5 s (kills/s) | 3,4 | 3,4 | 3,6 | 3,8 | 3,8 | 3,6 |
| Elige el más cercano (%) | 77 | 81 | 87 | 83 | 83 | 77 |

Tras un miss, casi todos hacen una pausa de 130-200 ms y siguen con otro target; el de 1821 vuelve al fallado en ~1 s (4 de 5 veces). Una persona apenas baja de 200 ms entre dos kills.

## Cuidado al medir (errores ya cometidos)
- **Compara a la misma frecuencia.** A 30 por segundo los picos salen más bajos que a 60 o 240. Las tablas de versiones viejas usan otras varas y no se pueden mezclar.
- **Fotogramas repetidos.** La VOD de 1880 tiene tramos a 30 fps: el siguiente salto parecía un flick un 10-20 % más explosivo. `repair` y el filtro lo arreglan.
- **El ruido de la medida** (~0,02°) copiado al motor hacía temblar la mano. Por eso la biblioteca se genera ya filtrada.
- **Los kills se sacan del sonido** del hit (los misses no suenan) o del target nuevo. Con la mira encima, el target desaparece de la detección antes de morir.
