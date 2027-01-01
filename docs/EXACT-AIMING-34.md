# Exact Aiming 3.4 · Ritmo y decisiones

Para práctica libre, sin enviar puntuaciones. Los dos controles de **Browser → AI flicking → Exact Aiming → Recorded → Movement** empiezan al 100 %. Con ambos a cero se recupera el comportamiento 3.3. Se conservan las preferencias y el estado de Auto click. Tracking, Custom, la apertura y KovaaK's quedan fuera del ajuste.

## Qué se midió

Se aplicó el [criterio de 3.3](EXACT-AIMING-33.md) a cuatro partidas a 60 fps. Las cifras del marcador corresponden a la última lectura visible. Las tres capturas nuevas se reiniciaron con tiempo restante. Un fotograma equivale a 16,7 ms.

| Medida | Referencia | A | B | C |
|---|---:|---:|---:|---:|
| Puntos | 42612 | 39683 | 40095 | 39882 |
| Aciertos | 331 | 315 | 316 | 309 |
| Fallos | 8 | 17 | 15 | 12 |
| Extra por acierto | 29,95 | 28,68 | 29,26 | 31,01 |
| Intervalos comparables | 309 | 288 | 288 | 289 |
| Inicio medio del impulso en ms | 19,7 | 15,2 | 12,7 | 16,3 |
| Desvío mediano relativo en % | 3,11 | 3,26 | 2,87 | 3,10 |
| Rectas irregulares sobre todos en % | 4,21 | 7,99 | 5,90 | 5,54 |
| Curvas de al menos 8 % en % | 5,18 | 2,78 | 4,51 | 4,15 |
| Intervalos con otra aproximación | 9 | 6 | 8 | 7 |
| Idas y vueltas claras | 2 | 0 | 0 | 0 |

La diferencia mediana del pico de tres muestras en pares de recorrido semejante es de −0,28, −2,93 y −2,34 px por fotograma frente a la referencia. Se emparejaron sin reemplazo por distancia, radio, fase, dirección y giro. Se retuvieron 103, 107 y 116 pares con razón de distancias hasta 1,10, radio a menos de 3 px o igual y fase a menos de 15 s o igual. Las capturas incluyen variación de dispositivo y muestreo.

En 1:32,83–1:33,57 el trazo se separa 80,9 px de la cuerda antes de frenar. Se observan dos fallos, un acercamiento a un vecino a 93,5 px y el regreso al primer blanco. Otra ida y vuelta ocurre en 1:12,17–1:12,98. Son observaciones de posición. La intención del jugador sigue siendo una hipótesis.

## Qué cambia

- **Score cadence** estima cuántos aciertos caben con la meta configurada, los fallos previstos y el extra de referencia. Para una meta de 40000 con 12 fallos se estiman 312,4 aciertos en 100 s. La diferencia con 331 modula cuánto inicio de la toma se conserva y amortigua los aumentos de velocidad por encima de 103 % si el recorrido o el reintento son difíciles. Refuerza la suavización de picos aislados en rectas. Respeta el ajuste manual y se desactiva con la meta a cero, con By score apagado o desde 42612.
- **Target decisions** pondera los errores de práctica con alcance, radio previsto, contracción, velocidad de entrada y competencia. El presupuesto de errores deja de acumular presión al final. El error puede ser anticipado, corto o pasado. Conserva muestreo probabilístico y variación de las tomas. Solo apoya una curva existente hacia el lado de una alternativa compatible con la entrada lateral.
- Una alternativa estable durante 33 ms puede justificar una salida tras un intento al borde. Se exige que los centros estén separados de 38 a 230 px CSS, radios compatibles y evidencia direccional. Se frena antes del otro borde y se corrige hacia el blanco activo a partir de la posición observada. Se cancela si cambia uno de los blancos. No se manda otro clic durante la excursión. Hay como máximo una por blanco con cinco segundos de separación. Son parámetros de simulación, no tiempos cognitivos inferidos del vídeo.

## Verificación

Ejecutar `node --test tools/browser/exact.test.js` y `python3 tools/browser/test_pack.py`. La prueba de movimiento usa la geometría del primer ejemplo, más cancelación, zoom, aislamiento y controles apagados. La compilación regenera el motor empaquetado.

Prueba A/B local con 865 geometrías de las tres partidas, misma semilla por par, sin clics ni enlace entre tomas, radio constante y salida anterior 16 ms antes. Con objetivo 40000, el comienzo medio estimado a 60 Hz pasa de 13,01 a 16,65 ms. Con un déficit sintético de 1400 puntos y factor de ritmo inicial 1,055, el pico medio pasa de 69,64 a 68,42 px por muestra y la duración prevista de 267,85 a 272,14 ms. Los controles a cero reproducen las cuatro métricas de 3.3 en las 865 geometrías sin déficit. Esta prueba no predice una puntuación completa. Falta validación de la nueva versión en el juego real.
