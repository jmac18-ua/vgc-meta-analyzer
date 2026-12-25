# Análisis de interfaz, jugabilidad y uso

25 de diciembre de 2026. Se hizo jugando una partida completa de M-C, corrigiéndola y pasando por todos los apartados, en una copia de la aplicación a 1280×900 en modo oscuro. «Jugar», la vista previa y «Copiloto» se vieron también a 430 px de ancho. Es una revisión propia, sin otros jugadores ni lector de pantalla. Las tareas resultantes están en el [plan de trabajo](tareas-vgc.md).

## Lo que más estorba hoy

| Prioridad | Problema observado | Qué cambiar | Tarea |
|---:|---|---|---|
| 1 | Los botones de ataque empiezan a 788 px y acaban a 1.335 en una ventana de 900. En cada turno hay que bajar y volver a subir | Campo y acciones a la vista a la vez. El equipo de la IA pasa a la columna derecha, que está casi vacía | 42 |
| 2 | El campo dice «Sol · Viento afín tuyo», sin turnos restantes. Tampoco muestra subidas de estadísticas, orden de velocidad ni PS exactos y objeto propios | Mostrar esos datos junto a cada Pokémon. El copiloto ya calcula la velocidad y el simulador conoce los turnos | 43 |
| 3 | Elegir equipo es una lista nativa de unos 200 nombres, sin buscar ni ver los seis Pokémon | Buscador con los seis iconos, último equipo recordado y favoritos arriba | 44 |
| 4 | Al corregir hay 13 decisiones iguales y nada indica dónde se torció la partida | Resaltar los KO, los cambios bruscos y las decisiones marcadas, y abrir en la primera | 45 |

## Jugabilidad

- **El rival propuesto es el más débil.** «Jugar» propone la red para poder corregirla, pero pierde contra la IA por reglas unas cuatro de cada cinco partidas. Conviene decirlo al elegir rival: red para enseñar, reglas para un reto mayor.
- **Cada partida empieza de cero.** No hay marcador, historial de victorias ni series al mejor de tres, aunque buena parte de lo capturado es BO3. Tarea 46.
- **Los turnos pasan de golpe.** La transcripción trae los daños, pero en un cuadro pequeño. Un resumen de una línea por acción encima de los botones evitaría buscarla. Tarea 42.
- **Vista previa pobre.** Del rival se ven los nombres. Falta avisar de amenazas para tu equipo y permitir la hoja abierta, que es como se juega en torneos. Tarea 46.

## Detalles de uso

- En un cambio obligado aparece un puesto «No tiene que hacer nada» que solo ocupa sitio. Tarea 42.
- Los movimientos están en inglés y sin descripción al pasar el ratón o tocar. Tarea 43.
- No hay atajos de teclado para elegir ataque, objetivo y confirmar. Tarea 42.
- «Enseñar» mide 1.946 px y deja cerrado «Los dos equipos y el daño», que es lo más útil para decidir. Tarea 45.
- Metajuego pone cinco filtros y tres paneles cerrados antes de los datos. De M-D hay 29 partidas y la última captura es del 17/12. Tarea 47.

## Ya corregido en esta entrega

- **Tarea 42, el mismo día.** El combate cabe en una pantalla, con atajos de teclado, el último turno a la vista y sin el puesto vacío de los cambios obligados. Las medidas y los problemas de arriba describen la versión anterior.
- El copiloto estaba escondido como cuarta herramienta de «Mis equipos», con instrucciones técnicas y solo para Reg. G. Ahora tiene apartado propio, tres pasos de conexión, ventana estrecha para ponerla al lado de Showdown y sirve para Reg. G, M-C y M-D.
- «Mis equipos» se abría siempre en Reg. G. Ahora usa el reglamento más reciente con red.
- M-D aparece como reglamento practicable, con un aviso de que sus equipos son provisionales.

## Lo que ya funciona bien

Inicio, el final de partida (corregir, revancha o salir), las tarjetas propias de la vista previa y el flujo de corrección se entienden sin ayuda. No conviene rehacerlos.
