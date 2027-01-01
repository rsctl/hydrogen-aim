# Hydrogen

Programa de Windows (un solo `.exe`) que juega solo en aim trainers, moviendo el ratón con flicks grabados de personas reales. Tiene dos partes:

- **Browser**: entrenadores web, sobre todo aim400kg.com (Exact Aiming, Tracking Medium, Strafe Tracking).
- **KovaaK's**: "AI flicking" para el escenario *1wall 6targets small* (1w6ts).

La versión actual es **3.4**. Repositorio privado.

| Si quieres… | Lee |
|---|---|
| Continuar el proyecto con una IA | [`CLAUDE.md`](CLAUDE.md) (o `AGENTS.md`), que es el punto de entrada |
| Saber qué quiere el usuario y qué está decidido | [`docs/CONTEXTO.md`](docs/CONTEXTO.md) |
| Entender el código | [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) |
| Ver cómo juegan las personas grabadas | [`docs/MEDIDAS.md`](docs/MEDIDAS.md) |
| Medir un video, simular o probar | [`docs/HERRAMIENTAS.md`](docs/HERRAMIENTAS.md) |
| Saber qué cambió y qué falló antes | [`docs/HISTORIAL.md`](docs/HISTORIAL.md) |

## Ritmo y decisiones de Exact Aiming

La [versión 3.4](docs/EXACT-AIMING-34.md) incorpora **Score cadence** y **Target decisions** en Movement para Exact Aiming grabado. Pon ambos a cero para recuperar la 3.3. Solo para práctica sin enviar puntuaciones.

## Microajustes de Exact Aiming

En Browser, elige **AI flicking**, **Exact Aiming** y el movimiento grabado. En **Aiming → Movement**, `Micro-adjustment control` empieza en 100 %. Bájalo para conservar más amplitud en las correcciones de los blancos grandes. El 0 % recupera la escala anterior. Los cambios de dirección siguen enlazándose de forma continua.

En la 3.3, `Path control` ajusta la curvatura y `Adaptive braking` reduce el recorrido sobrante según el margen al frenar. Ambos empiezan al 100 %. Con ambos al 0 % y el resto de los controles iguales se recupera el recorrido de la 3.2. Usa práctica libre sin enviar resultados al ranking. Consulta las [mediciones de la 3.3](docs/EXACT-AIMING-33.md).

Para probar sin abrir el navegador, ejecuta `node --test tools/browser/exact.test.js` y `python3 tools/browser/test_pack.py`. Las mediciones están en [Exact Aiming](docs/EXACT-AIMING.md).

## Compilar

En Linux instala MinGW y Python 3.9+ y ejecuta `src/build.sh`. En Visual Studio 2022 sigue los pasos de `src/build.txt`. Antes de compilar los recursos se debe ejecutar `src/pack_engine.py` para incorporar el código actual.

## Carpetas

- `src/`: código fuente completo. `engine.tar.xz` aporta el entorno de Windows. El empaquetador toma los scripts de `src/engine/app` y genera `engine.build.tar.xz`.
- `tools/analysis/`: de un video a sus números, y los datos ya medidos de los cinco jugadores.
- `tools/sim/`: simulador del escenario, para saber qué score sale sin abrir el juego.
- `tools/wine/`: un juego falso para probar el `.exe` en Linux.

Para revisar la 3.4 desde la 3.3, usa `git diff 185dda7 HEAD -- src`.
