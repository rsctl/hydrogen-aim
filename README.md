# Hydrogen

Programa de Windows (un solo `.exe`) que juega solo en aim trainers, moviendo el ratón con flicks grabados de personas reales. Tiene dos partes:

- **Browser**: entrenadores web, sobre todo aim400kg.com (Exact Aiming, Tracking Medium, Strafe Tracking).
- **KovaaK's**: "AI flicking" para el escenario *1wall 6targets small* (1w6ts).

Versión actual: **3.1**. Repositorio privado.

| Si quieres… | Lee |
|---|---|
| Continuar el proyecto con una IA | [`CLAUDE.md`](CLAUDE.md) (o `AGENTS.md`), que es el punto de entrada |
| Saber qué quiere el usuario y qué está decidido | [`docs/CONTEXTO.md`](docs/CONTEXTO.md) |
| Entender el código | [`docs/ARQUITECTURA.md`](docs/ARQUITECTURA.md) |
| Ver cómo juegan las personas grabadas | [`docs/MEDIDAS.md`](docs/MEDIDAS.md) |
| Medir un video, simular o probar | [`docs/HERRAMIENTAS.md`](docs/HERRAMIENTAS.md) |
| Saber qué cambió y qué falló antes | [`docs/HISTORIAL.md`](docs/HISTORIAL.md) |

## Compilar

Linux: `apt install mingw-w64` y `src/build.sh`. Visual Studio 2022: los pasos están en `src/build.txt`.

## Carpetas

- `src/`: código fuente completo. `engine.tar.xz` es el motor del navegador ya empaquetado; su código está en `src/engine/app`.
- `tools/analysis/`: de un video a sus números, y los datos ya medidos de los cinco jugadores.
- `tools/sim/`: simulador del escenario, para saber qué score sale sin abrir el juego.
- `tools/wine/`: un juego falso para probar el `.exe` en Linux.

Cada versión de la 2.5 a la 3.1 es un commit (`git log --oneline`). Para ver qué cambió de la 3.0 a la 3.1: `git diff 0196754 b564343 -- src`.
