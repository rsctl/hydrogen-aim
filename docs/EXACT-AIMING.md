# Exact Aiming en Browser, versión 3.2

El cambio afecta al modo grabado de Exact Aiming en práctica libre. Conserva los desvíos, las pausas y los retrocesos de cada toma. El modelo paramétrico, Custom y el movimiento de apertura de Tracking quedan fuera del ajuste.

## Qué se midió

Se usaron los dos vídeos a 1080p60. De la referencia de 42 612 se tomó el intervalo de 2 a 103 s y de la segunda grabación la partida completa entre 67 y 168 s. Se excluyeron los intentos cortados. Se siguió la punta de la flecha blanca y se buscaron desapariciones de blancos verdes cerca del cursor. La desaparición es una aproximación al final del movimiento, con una resolución de 16,7 ms por fotograma. La captura no permite conocer el instante físico del clic.

Las distancias están en píxeles de la referencia. Se aplicó un factor de 1,10 a la segunda grabación por la diferencia de tamaño del campo. Se compararon tramos de 8 a 35 fotogramas con al menos 40 px entre centros. Tras el pico de velocidad se buscó el primer mínimo local inferior al 15 % del pico, al menos dos muestras después. Se sumaron las distancias entre posiciones desde ese mínimo hasta el último fotograma anterior a la desaparición. Si no apareció ese mínimo se asignó cero. La métrica incluye el movimiento lateral y los retornos.

| Radio estimado | Referencia | Hydrogen grabado | Simulación 3.1 | Simulación 3.2 |
|---|---:|---:|---:|---:|
| Menos de 11 px | 16,6 | 15,8 | 13,5 | 13,5 |
| De 11 a menos de 20 px | 15,6 | 22,2 | 18,2 | 16,3 |
| Desde 20 px | 17,1 | 30,1 | 26,2 | 21,1 |
| **Mediana global en px** | **16,4** | **21,0** | **17,8** | **16,0** |

Las grabaciones aportaron 310 y 306 tramos útiles. Por ejemplo, se ve la corrección lateral entre 48,850 y 48,950 s en la referencia y entre 124,367 y 124,517 s en la segunda grabación. Son dos situaciones similares de partidas distintas.

Las dos columnas simuladas usan la misma secuencia de centros detectados en la segunda grabación y seis semillas, con 305 tramos por semilla al requerir el blanco siguiente. Se muestreó el reproductor de trayectorias a 60 Hz con velocidad 102 %, suavidad 1,042 y un enlace de 16 ms. Se estimó el radio de partida con el 78 % del radio final y se fijó la predicción al radio final observado. La simulación aísla el movimiento grabado. Omite la latencia de Windows, los cambios de ritmo de la partida y las decisiones de clic. La diferencia en blancos grandes disminuye pero todavía queda margen. La mediana global por sí sola no representa todos los tamaños.

## Cambios en el motor

- Se limita la escala de la trayectoria alrededor del punto final. La transición empieza a 7 px CSS de radio y termina a 19. A escala 1 y control al 100 %, el límite final es 0,90 veces la amplitud grabada. Un trazo que ya es menor conserva su escala. El control no añade temblor ni cambia la dispersión elegida para el clic.
- Al cambiar el próximo blanco se conserva la posición y la tangente del trazo en curso. La compensación se anula antes del final o justo al alcanzarlo, incluso si vuelve a cambiar la previsión.
- Al recalcular la llegada se proyecta el radio solamente durante el tiempo restante. Si el límite de velocidad obliga a alargar el movimiento se vuelve a calcular el radio.

## Comprobación

Desde la raíz del repositorio, con Node 22 y Python 3.9 o posterior, ejecuta las pruebas sin ningún navegador conectado.

```sh
node --test tools/browser/exact.test.js
python3 tools/browser/test_pack.py
```

La prueba de empaquetado usa los scripts del repositorio y un entorno de ejecución simulado. El build toma el entorno real de `src/engine.tar.xz` y genera `src/engine.build.tar.xz`. El ejecutable incorpora el archivo generado. En Windows queda pendiente comprobar la actualización sobre la 3.1 y repetir la captura en práctica libre con los mismos ajustes y zoom, sin enviar puntuaciones.
