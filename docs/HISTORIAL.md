# Historial

| Versión | Qué cambió |
|---|---|
| `.ps1` | Empezó como un script de PowerShell con Node y Playwright, solo para el navegador. Aparte, `kvk_aim.exe` para KovaaK's |
| 2.0-2.5 | Un solo exe con las dos partes y el mismo menú. Cluster, primer flick, elección de target. Runs de 1900 y 1902 en la biblioteca |
| 2.6 | Score redondeado a lo que el juego puede dar, menos misses, límite de velocidad. **Rompió el score goal**: salían 1780-1840 |
| 2.7 | Lo arregla: el límite de ritmo se mide en tiempo real, y aprende cuánto tarda un shot en ese PC |
| 2.8 | Espera un momento sobre el target antes del clic |
| 2.9 | Estilo "careful" (VOD de 1880), video reparado. Clics que ya no se quedan fuera del borde. Cuenta los misses que añade el PC |
| 3.0 | Estilo "steady" (VOD de 1821) para 1810-1894. Más lento, primera parada menos exacta. `stats limit`, `micro adjust`, `click wait`, `kvk_aim_runs.csv` |
| 3.1 | Biblioteca rehecha: los cinco jugadores igual, de kill a kill y sin el ruido de la medida. Ley de tiempo con dirección vertical. Mano limitada a +4,5 %. Lo aprendido del PC se guarda. `stats limit` por score goal, con margen y errores. `auto replay`. Tecla `T` en toggle |
| 3.2 | Browser, Exact Aiming grabado. Control de amplitud del microajuste, continuidad de velocidad al cambiar el siguiente blanco y radio recalculado al alargar un movimiento. El build actualiza los scripts del navegador. [Medición y pruebas](EXACT-AIMING.md) |
| 3.3 | Browser, Exact Aiming grabado. Curvatura en función de distancia y entrada lateral. Frenada adaptada al margen observado y al radio previsto. [Análisis de las trayectorias](EXACT-AIMING-33.md) |
| 3.4 | Browser, Exact Aiming grabado. Ritmo según la puntuación, errores según la dificultad y reconsideración tras un fallo al borde con alternativa estable. [Mediciones y límites](EXACT-AIMING-34.md) |

## Runs reales medidas en 1w6ts
- 2.8: 1861,28 · 1870,82
- 2.9: 1880,46 · 1880,82 · 1880,46 · 1880,05 (demasiado iguales; por eso el spread pasó de 4 a 7)
- 3.0: 1871 · 1880 · 1860 · 1850

## Cosas que se probaron y no funcionaron
- Quedarse totalmente quieto antes del clic: más misses. Va mejor seguir a poca velocidad.
- Restar la forma de la mira en la detección de targets: peor que taparla.
- Parar la run a la primera estadística fuera de límite: paraba demasiadas.
- Bajar la velocidad sin mirar el ritmo: el score no llega. Todo cambio de tiempo hay que pagarlo en otra parte del flick.
