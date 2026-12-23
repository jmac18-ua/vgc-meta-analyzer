# VGC · Plan de trabajo único

Revisión del 18 de diciembre de 2026. **Consolidación, segundo piloto, evaluación y rival experimental M-C completados. Siguiente fase de IA en 32a.** Una sola persona o agente se ocupa del proyecto completo, desde la captura hasta el panel y la evaluación.

## Cómo continuar

**Requisito permanente de documentación de IA.** Cada modificación de la IA debe incluir en la misma entrega la actualización de la [guía de construcción](ia-vgc.md) y una entrada fechada en su [registro de cambios](ia-vgc.md#registro-de-cambios). Antes de cerrar la tarea, comprobar que explica el motivo, el funcionamiento, la evidencia, los límites y el aprendizaje reutilizable. Se aplica también a experimentos y cambios de modelo. Véase [AGENTS.md](../AGENTS.md).

- Esta es la única lista activa. Trabajar en una tarea cada vez, siguiendo las prioridades y dependencias de este documento. Queda retirado el reparto por archivos entre modelos. Las antiguas [notas de datos](modelo-a.md) y [notas de IA](modelo-b.md) conservan las pruebas y decisiones históricas.
- Al cerrar una tarea, conservar su ID, marcarla y registrar fecha, pruebas, resultado y limitaciones aquí. Si queda una parte pendiente, darle un criterio de cierre propio.
- Comprobar memoria y estado antes de iniciar procesos. Alternar importación, captura, simulación intensiva y entrenamiento. Usar pruebas en serie y bases temporales. Mantener las copias del historial y los modelos publicados.
- Consultar `npm run data:status` y `npm run capture:status`. Antes de entrenar usar `npm run data:pause` y confirmar la parada. Cuando termine cualquier entrenamiento y haya memoria, `npm run data:resume` permite reanudar las descargas. No retirar manualmente las reservas de procesos.

## Estado de la aplicación

| Reglamento | Equipos locales | Crear y practicar | Red neuronal |
|---|---:|---|---|
| Reg. G | 200 | Sí | Disponible con ONNX nativo en Windows |
| Champions M-A | 200 | Sí | Sin modelo publicado |
| Champions M-C | 200 | Sí | ONNX experimental opcional. Rival por reglas predeterminado |
| Champions M-D | 0 | Simulador y validador disponibles. Faltan datos y colección | Sin modelo publicado |

El constructor conversacional aplica reglas a equipos existentes. El copiloto se ha probado en prácticas y con servidor privado. Falta validar la conexión con el cliente oficial en una partida privada permitida.

| Historial | Salas totales | Cronología válida | Ambas hojas | Ambas hojas y ambos Elo | Decisiones reconstruidas |
|---|---:|---:|---:|---:|---:|
| M-C, incluido BO3 | 1.003 | 1.000 | 996 | 838 | 12.942 |
| M-D, incluido BO3 | 29 | 20 | 17 | 17 | 268 |
| Total | 1.032 | 1.020 | 1.013 | 855 | 13.210 |

Último corte auditado. Las 12 salas anteriores sin cronología siguen en el análisis del meta. Siete salas válidas carecen de hojas. Las decisiones incluyen acciones parcialmente desconocidas y excluyen las salas en reserva. Hay 26 muestras agregadas de Smogon, 24 de ellas de M-C y M-C BO3 entre septiembre y noviembre. Los cortes de Elo de un mismo periodo se solapan.

### Comprobación de 29 y 31 · 17/12/2026

Se usaron 12 combates por reglamento con sim/sample-replays.cjs, semillas iniciales 21 para Reg. G y 3 para M-C. La referencia privada se guarda solo en truth del simulador. Se contrastaron directamente los tokens de observación de los activos propios en los turnos reconstruidos. Coincidieron especie, habilidad, estado y PS con margen de dos puntos porcentuales en 322 activos de Reg. G y 376 de M-C. Los controles detectaron y permitieron corregir los componentes de As One, las formas de Terapagos y Floette y una acción impuesta por Encore.

| Acción etiquetada sobre el total de referencia | Reg. G | M-C |
|---|---:|---:|
| Parejas iniciales | 24/24 | 24/24 |
| Ataques con objetivo compatible | 226/320 | 291/398 |
| Cambios voluntarios y sustituciones | 48/102 | 35/85 |
| Mecánica especial, incluida en ataques | 20/24 | 15/18 |

Todas las etiquetas anteriores coincidieron en esta muestra. Un objetivo redirigido desde un hueco vacío se admite si el original no era elegible en la máscara. El resultado no garantiza que se recupere el objetivo original. La cobertura de cambios es baja porque se excluyen entradas de reservas no vistas. En registros reales con la hoja posterior a teampreview se omite la selección. Los tests alteran la continuación, las hojas y los metadatos y comprueban observaciones y máscaras. Las muestras de prueba congeladas son pequeñas. No comparar sus porcentajes con la tasa de victoria de una partida.

### Cierre de 27a · 17/12/2026

Se alcanzaron 1.000 salas válidas de M-C en 452 grupos, 448 de ellos series vinculadas con ambas hojas. 842 salas cuentan con los dos Elo. La muestra está sesgada hacia BO3 y fechas próximas al fin de mes. Por mes de publicación UTC hay 300 de septiembre, 300 de octubre, 367 de noviembre y 33 de diciembre. Las cuatro BO1 no aportan decisiones por falta de hojas. No extrapolar los porcentajes a toda la clasificación.

| Conjunto M-C | Salas | Grupos | Hojas y Elo completos | Decisiones utilizables | Con primera acción conocida |
|---|---:|---:|---:|---:|---:|
| Entrenamiento | 711 | 324 | 598 | 10.719 | 8.913 |
| Validación | 149 | 63 | 134 | 2.134 | 1.780 |
| Prueba fija | 10 | 6 | 0 | 89 | 66 |
| Reserva sin convertir | 130 | 59 | 106 | — | — |

No hay grupos compartidos ni cronologías idénticas. Las 10 salas de prueba coinciden con las originales. Ninguna permite evaluar a la vez por Elo y hojas, por lo que la prueba fija no respalda conclusiones por nivel competitivo. Conservarla y definir por separado una prueba complementaria con series reservadas antes de consultar sus resultados. Cuatro decisiones de entrenamiento conservaron solo la parte compatible con sus máscaras. El piloto condiciona la segunda acción a la primera. Si esta falta, la fila puede contribuir al valor, pero no a la política.

La exportación local es `data/exports/vgc-replay-1-gen9championsvgc2026regmc-1797545310295.jsonl`. Sus archivos adjuntos añaden los sufijos `.split.json` y `.audit.json`. Contienen las particiones, los recuentos y las huellas SHA-256. El lector JSONL procesa una sala cada vez. La auditoría tardó 14,03 s con un pico de 42,7 MiB en Python. No incluye la acumulación de tensores del entrenamiento. Última verificación con 29 pruebas de Python en test_replays.py y test_sim.py y 6 de Node en tests/meta/dataset.test.cjs.

Se verificó la copia final `data/backups/mc1000-20261217.sqlite` con 1.032 salas y 1.031 observaciones. Integridad y claves externas correctas, sin pérdida de filas frente a la copia de 983 válidas. Importador y capturador detenidos. Descargas en pausa. Los cursores permiten continuar sin repetir salas.

### Piloto de M-C del 17/12/2026

El informe local `checkpoints/pilot-gen9championsvgc2026regmc-20261217/report.json` y el archivo `pilot.pt` confirman una ejecución de ocho épocas. Se usó una exportación anterior de 8 salas, con dos series con hojas, una para entrenar y otra para evaluar. De 3.510 decisiones de entrenamiento, 3.461 eran simuladas y 49 reales. El piloto ganó 6 de 40 partidas contra el heurístico (15 %), con 0 acciones rechazadas en 341 decisiones. Esta prueba demuestra que el proceso funciona. Mantener el rival por reglas hasta disponer de una mejora reproducible.

## P0 · Datos fiables y entrenamiento reproducible

- [x] **29. Validar la reconstrucción**. 17/12. Se eliminaron la anticipación de reservas y hojas tardías y la persistencia de estimaciones sintéticas. Se verificaron objetivos, habilidades, formas, Encore y máscaras. Pasaron 28 pruebas de test_replays.py y test_sim.py. Véase el [contrato](datos-v1.md).
- [x] **31. Fijar la evaluación**. 17/12. Se congelaron manifiestos .jsonl.split.json en data/exports para M-C (21/2/10 salas de entrenamiento, validación y prueba) y M-D (10/1/3). El piloto consume solo entrenamiento y validación reales. Se comprobaron estabilidad, exclusión BO3 sin vínculo y rechazo de duplicados. Las dos series del primer piloto M-C quedan fuera de prueba. Muestras pequeñas, sin garantía de diversidad.
- [x] **27a. Ampliar M-C por lotes**. 17/12. Se alcanzaron 1.000 de 1.000 salas válidas con copias verificadas y lotes de hasta 25. M-D alcanza 20 salas y 14 grupos, 11 con hojas. Véase el cierre de 27a.
- [x] **05b. Proteger y reproducir el estado actual**. 18/12. [Recuperación](recuperacion.md). El índice original denegó escritura. Se conservó el historial y un commit de 220 archivos en un repositorio local independiente, sin publicar. Paquete Git verificado y clonado. npm ci en raíz, sim y web, compilación de servidor, Vite y panel, datos regenerados y prácticas de Reg. G y M-A en Windows. En el clon pasaron 28 pruebas de Python y se omitió M-C sin el simulador adicional. En el árbol principal pasaron las 29, incluidas las de M-C, y 100 de Node con tres opcionales omitidas. ONNX de Reg. G terminó la partida sin rechazos. Se verificaron tres bases y 119 archivos de copia en total. Restauración aislada de 1.032 salas y 1.031 detalles con la huella original. No se ejecutó el flujo remoto de CI ni se hizo una copia externa.
- [ ] **25b. Obtener estadísticas M-D**. Consultar la disponibilidad sin mezclar periodos, cortes ni reglamentos. Importar cuando exista una referencia compatible y verificar procedencia e integridad. Esta espera no bloquea M-C.
- [ ] **02c. Completar M-D**. La instalación aislada y el soporte de M-C están listos. Tras 25b, generar 200 equipos legales de M-D, probar editor, constructor, calculadora y combates completos, conservar las revisiones anteriores y habilitar el reglamento en el panel.

## P1 · Crear equipos, practicar y recibir asistencia

- [x] **32. Segundo piloto M-C**. 18/12. [Informe y comandos](evaluacion-mc2.md). Entrenamiento secuencial con 10.719 decisiones reales y 3.533 simuladas por variante. El peso real de 35 % ganó por NLL media de validación (1,586 frente a 1,618 con 70 %). Hay sobreajuste y el 100 % de decisiones reales procede de BO3. La prueba se abrió después de seleccionar la red. NLL de 1,736 frente a 2,134 del primer piloto, con solo cuatro series útiles. Las 130 salas en reserva siguen sin utilizar. Se preservaron los pesos previos y se verificó la copia posterior de 14 archivos.
- [x] **16. Evaluación del segundo piloto**. 18/12. 800 partidas completas en cinco cruces, tres arquetipos, dos semillas, lados y equipos alternados. Cero rechazos. La segunda red ganó 105/160 al primer piloto, 41/160 al heurístico y 27/160 a MCTS. El primero ganó 11/160 y 13/160 respectivamente contra esos dos rivales. Mejora frente al heurístico de 18,75 puntos (IC 95 % por parejas de +8,75 a +28,13). El intervalo de mejora frente a MCTS incluye el cero. Véanse latencias, memoria y desglose en el informe.
- [x] **11d. Servir el modelo de Champions M-C**. 18/12. ONNX local opcional en prácticas, con verificación de formato, vocabulario, Pokédex, grafos y salidas. Se rechazó el modelo de Reg. G al solicitar M-C. Las 1.423 decisiones de las 160 partidas repetidas contra el heurístico coincidieron con PyTorch. Prácticas de ambos reglamentos y selección por API verificadas. El heurístico sigue siendo el predeterminado. Servidor, web y panel compilados. Pasaron 43 pruebas de Python. En Node pasaron 100 de 104, tres de servidor privado quedaron omitidas y se corrigió una referencia de prueba fuera de ámbito. Las siete del bloque afectado pasaron al repetirlo. No se comprobó visualmente el navegador.
- [x] **34. Enseñar a la IA**. 23/12. Apartado del panel para jugar contra la red, marcar fallos y corregirlos al terminar. Archivo permanente en `data/teaching.sqlite`, exportación con `npm run teach:export` y opción `--teach` en el piloto. Pruebas de Node y Python superadas y recorrido completo en M-C. [Diseño y límites](ia-vgc.md#enseñar-con-partidas-propias).
- [ ] **34a. Entrenar con correcciones**. Reunir correcciones de partidas de M-C con varias parejas de equipos, también en la parte reservada. Ajustar el segundo piloto con `--init` y `--teach` y comparar con la misma red ajustada sin correcciones. Adoptar solo si mejora en partidas contra el heurístico y no empeora contra la versión anterior.
- [ ] **32a. Ajuste con profesor MCTS**. Preparado con --init, 200 iteraciones y validación estable. Se comprobó la carga de pesos y la generación de 15 decisiones en un combate sin entrenar. Antes de ejecutar, estimar consumo, prefijar parada temprana y una evaluación adicional independiente con hojas y Elo. Medir Viento Afín y buscar datos BO1 utilizables. Mantener el piloto elegido y el heurístico disponibles.
- [ ] **10b. Mejorar la creación asistida**. Consultar el meta filtrado y la calculadora. Proponer sets más allá de la colección, conservar restricciones y explicar alternativas. Validar cada propuesta, permitir deshacer y probar el equipo guardado. Evaluar un modelo de lenguaje para interpretar peticiones.
- [ ] **22. Completar las pruebas de fiabilidad**. Revisar [hallazgos de arquitectura](revision-arquitectura.md) frente a [resultados](resultados.md). Verificar seguimiento, recuperación de entrenamiento, versiones de observaciones y fallos de inferencia. Documentar las limitaciones que sigan vigentes.
- [ ] **13. Integrar el copiloto con el cliente oficial**. Validar en una sala privada permitida la lectura autorizada de la petición del jugador, sin credenciales almacenadas. Ofrecer hasta tres acciones legales y descartar sugerencias antiguas al cambiar de turno. Elección manual.
- [ ] **14. Explicaciones en directo**. Incorporar hojas abiertas, objetivos, prioridades, cambios y rangos de daño. Distinguir datos públicos, hipótesis y estimaciones. Comprobar resultados con el simulador y separar frecuencia de elección de probabilidad de ganar.
- [ ] **15. Validar el uso real permitido**. Comprobar ambos lados, BO3, temporizador, reconexión y rechazo de acciones. Suspender sugerencias si el estado es dudoso. Mantener el bloqueo de partidas puntuadas y ofrecer revisión posterior cuando la asistencia esté prohibida.

## P2 · Experiencia de uso y mantenimiento

- [x] **33. Rediseñar la interfaz de IA**. 23/12. Cinco apartados con dirección propia (Inicio, Jugar, Enseñar a la IA, Mis equipos y Metajuego). Combate con campo, PS, estados, clima y botones por movimiento, corrección con el mismo selector y modo oscuro. Comprobado en el panel con una partida completa de M-C contra la red y una corrección guardada, a unos 1.200 y 390 px y sin desbordamiento horizontal. **Límites.** La prueba de navegador se adaptó, pero no se ha ejecutado porque Playwright no está instalado. El teclado y el contraste no se han medido en las vistas nuevas. El editor, la calculadora y el copiloto heredan los estilos sin rediseño propio. Los nombres de movimientos y objetos siguen en inglés.
- [ ] **19. Verificar imágenes**. Comprobar recursos reales, permisos, variantes y alternativa accesible ante fallos de carga.
- [ ] **04b. Verificar la protección de memoria en vivo**. Las copias y restauración están probadas. Registrar pausa por debajo de 768 MiB y reanudación a 896 MiB durante una sesión conectada si se dan las condiciones. No forzar falta de memoria.
- [ ] **04a. Caducidad en LocalStack**. Con un entorno temporal, comprobar eliminación efectiva de registros incompletos y conservación de partidas terminadas. Independiente del historial SQLite.

## Aplazadas

- [ ] **23. Despliegue y fuentes adicionales**. Revisar infraestructura, servicios, permisos, persistencia y restauración. Valorar equipos de torneos verificados.
- [ ] **24. Funciones sociales y torneos**. Decidir el alcance de usuarios, chat, entrenadores y torneos antes de diseñarlos.

## Entregas completadas

- [x] **11c. Rival neuronal de Reg. G**. Inferencia ONNX en Windows, selección del agente y comprobaciones de compatibilidad. La extensión a Champions se sigue en 11d.
- [x] **32a. Primer piloto M-C**. Entrenamiento y evaluación experimentales documentados arriba.
- [x] **01. Centralizar el reglamento**. Se comparte el registro de formatos y se comprueba la compatibilidad. Reg. G y M-C tienen modelos neuronales separados. M-A y M-C permiten construcción y práctica por reglas.
- [x] **02a. Validar equipos de Reg. G**. Se corrigieron las especies base repetidas. Los 200 equipos regenerados pasaron la validación de Showdown.
- [x] **02b. Habilitar Champions M-A para construir y practicar**. 200 equipos validados, 66 puntos, formas duplicadas, megaevolución y partidas completas comprobadas. Sin entrenamiento neuronal.
- [x] **03. Unificar el cálculo del meta**. Paginación de DynamoDB, filtros comunes, empates y Elo probados. El panel local distingue los equipos de vista previa, los observados en campo y las salidas completas.
- [x] **04. Recuperar capturas y evitar duplicados**. Se comprobaron reenvíos, fallos de escritura, recuperación de conexión, Elo tardío y persistencia. Véanse las evidencias del anexo.
- [x] **05a. Separar compilaciones**. TypeScript del servidor y React comprobados. El panel local arranca con `npm run panel` sin los binarios nativos de Vite.
- [x] **06. Conectar las fichas al historial y a Smogon local**. Express consulta SQLite y la referencia de Smogon por especie. La ficha identifica el mes, corte, reglamento y tamaño de la muestra y avisa si pertenece a otro formato.
- [x] **06a. Revisar la interfaz de principio a fin**. Probar en pantalla estrecha y de escritorio, con ratón y teclado. Verificar contraste, persistencia del tema al recargar, cierre de fichas, filtros conservados, ausencia de datos y retorno del asistente al panel. Completar una práctica y comprobar que no altera el historial público.
- [x] **06b. Comparar fuentes**. Añadir la clasificación ponderada de Smogon por periodo y reglamento junto al uso observado. Mostrar las selecciones aplicadas, incluidas fechas y Elo. Mantener independientes corte de Smogon y Elo medio. Si faltan datos compatibles, indicar la ausencia.
- [x] **07. Tendencias y cobertura**. Comparar periodos equivalentes en puntos porcentuales con sus recuentos. Identificar partidas sin observaciones, selecciones de cuatro desconocidas y series BO3 solo cuando se puedan vincular. Distinguir resultados por sala y por serie.
- [x] **08. Composiciones e incertidumbre**. Ampliar las parejas a tríos y equipos de seis. Abrir la composición desde una ficha conservando filtros, mostrar muestra e incertidumbre de victorias y distinguir los sets conocidos de los inferidos.
- [x] **09a. Seleccionar y exportar equipos**. Se pueden fijar especies, elegir estrategia, recorrer propuestas y copiar el texto del equipo.
- [x] **09b. Crear un editor compartido**. Importar texto de Showdown, editar sets y guardar versiones locales. Validar por campo y reglamento. Verificar que exportar y volver a importar conserva los datos competitivos y que se puede practicar con la versión guardada.
- [x] **10. Construir en conversación**. Conservar el equipo parcial, estilo, amenazas y restricciones. Generar dos alternativas legales con explicaciones de sinergia, velocidad y daño. Permitir aceptar, rechazar y deshacer. Probar la petición «mantén estos dos y mejora el cruce contra lluvia».
- [x] **11a. Abrir una práctica contra un rival por reglas**. React usa `/api/practice` y `sim/practice.cjs`. Se verificaron la selección inicial, turnos, final de partida y abandono.
- [x] **11b. Mejorar la práctica**. Añadir revancha con el mismo equipo y recuperación tras recargar. Probar acciones inválidas, pérdida de conexión y caducidad. Comprobar que el cliente solo recibe información visible para el jugador.
- [x] **12. Añadir revisión posterior.** Guardar el registro por turnos y permitir comparar la jugada propia con alternativas legales usando solo lo conocido en ese momento. **Aceptación** — se puede repetir un turno con la misma semilla y probar otra línea sin modificar la partida guardada.
- [x] **17. Guardar equipos destacados por Elo y BO3**. Permitir elegir los primeros X equipos observados por Elo y guardar una selección BO3 separada. Mostrar filtro, fecha, criterio de orden, tratamiento de empates y Elo desconocido. Evitar duplicados y distinguir una sala de una serie.
- [x] **18. Personalizar la clasificación**. Permitir ponderar uso, victorias y otros criterios disponibles, explicar la puntuación y restablecer el orden original. Mostrar el tamaño de muestra.
- [x] **20. Biblioteca de equipos propios**. Crear una pantalla para listar, abrir, duplicar y versionar los equipos guardados por el editor 09b. Recuperarlos al reiniciar y enviarlos a práctica tras validar el reglamento.
- [x] **21. Integrar la calculadora de daño**. Atacante, defensor, campo, movimiento y rangos comprobados con el simulador. Se reutiliza en 10. La incorporación al futuro copiloto se verifica en 14.
- [x] **25a. Smogon M-C**. Se incorporaron 24 cortes mensuales con procedencia y huella verificadas. Las variantes BO3 tienen identificador propio.
- [x] **26. Actualización incremental**. Catálogo, lotes acotados, copia y conservación de periodos y equipos.
- [x] **27. Repeticiones públicas**. Importador con pausa, cursor persistente por periodo, deduplicación, control de recursos y copias.
- [x] **28. Eventos y hojas abiertas**. Registro v1 de repeticiones y capturador local. 40 salas con ambas hojas. Las doce salas anteriores conservan sus resúmenes.
- [x] **30. Validación y exportación parcial**. Cobertura por formato, incidencias, eventos y ejemplos. JSONL separado por lado y turno con agrupación de series identificadas. El piloto posterior utilizó partidas completas.
- [x] **30a. Exportación vgc-replay/1**. Importador de Python probado con 47 salas de ambos reglamentos y modalidades. 836 decisiones. Exportación parcial conservada.

## Registro de revisión

17/12/2026 · Se verificaron los dos JSONL más recientes con el importador Python y pasaron 21 pruebas seleccionadas de datos, constructor, simulador de Champions y sesiones de práctica. No se repitió el entrenamiento ni la suite completa.

## Anexo · Evidencias de la primera sesión y pruebas de captura

### Evidencia de captura · P0-04

- [x] **Partida individual.** En la ejecución de `npm run test:live` de la sala `battle-gen9championsvgc2026regmdbo3-2728984703` se observaron los turnos 1 y 2, dos equipos de seis y una victoria. El registro no determina quién ganó la serie BO3.
- [x] **Almacenamiento temporal.** Tras finalizar la partida, el worker procesó los mensajes de SQS. La lectura de DynamoDB confirmó los dos equipos y el resultado en la revisión 2 del mismo registro. La prueba eliminó el contenedor temporal al salir y no incorporó la partida al histórico del panel.
- [x] **Recuperación simulada.** El capturador conserva las salas activas aunque desaparezcan del listado tras una desconexión. Las pruebas verifican la reconexión, la vista previa repetida, el resultado y una sola partida en la API.
- [x] **Captura continua en vivo.** En `battle-gen9championsvgc2026regmd-2728989920` se guardaron ambas plantillas en el turno 1, se interrumpió la conexión del espectador y se recuperó la misma sala. La vista previa repetida mantuvo los equipos y la caducidad. Tras el turno 8, DynamoDB devolvió una victoria y un único registro en revisión 3 sin caducidad.
- [x] **Persistencia local con servicios simulados.** Una partida completa se conserva al cerrar el capturador y abrir la API en otro proceso. Los reenvíos conservan una sola fila por sala. Las pruebas temporales anteriores no alimentan el histórico.
- [x] **Primera captura persistente real.** Al reabrir SQLite se confirmó una partida de Reg M-D con dos equipos de seis, resultado y Elo de ambos jugadores. La agregación para ese reglamento contó 12 apariciones.

### Capturador automático local

- [x] Inicio y parada bajo demanda, consulta de estado, una instancia por historial y cierre sin servicio residente.
- [x] Rotación de formatos, límite de dos salas, reconexión y guardado en SQLite sin Docker. Comprobados con servidor simulado.
- [x] Registro por lado de salidas, especies visibles y movimientos observados para las próximas capturas automáticas.
- [x] Sesión real del 14/12/2026 con hasta dos salas y 45–51 MiB de RAM del proceso en las lecturas registradas. El historial pasó de 1 a 10 partidas completas. La parada preventiva descartó dos salas sin resultado. Se añadió después el registro de RAM libre y la pausa de búsqueda por memoria.
- [x] Mostrar estas observaciones en el panel y distinguir tamaño de muestra de vista previa y de participación efectiva. Ejecutar `npm run panel`.

## Anexo · Diagnóstico anterior a las correcciones

Los resultados de esta sección corresponden al estado inicial. El fallo de 44 equipos se corrigió en 02a. El ejemplo de validación consulta la colección actual.

React consulta Express y las partidas de DynamoDB. Python usa estadísticas mensuales de Smogon, genera equipos y expone una política de combate por WebSocket. La web todavía no conecta estas capacidades. La política elige acciones y el generador combina frecuencias. Crear equipos en conversación requiere una capa que conserve las decisiones del usuario y consulte esas herramientas.

| Comprobación local | Resultado | Consecuencia |
|---|---|---|
| Base SQLite y archivo de Smogon | Reg G, octubre de 2026, corte 1760, 1.864 partidas | Es una referencia histórica. No describe Champions. |
| Validador de Showdown instalado sobre los 200 equipos de data/pool.json | 156 válidos en Reg G. Los 44 rechazados incumplen Species Clause, por ejemplo por dos formas de Ogerpon. | El 22 % falla incluso en el formato de origen. |
| Mismos equipos en Champions Reg M-A y su variante BO3 | 0 válidos en cada formato. Entre los errores hay Pokémon prohibidos y límites de puntos de estadísticas. | Hace falta generar equipos específicos y adaptar las mecánicas. |
| TypeScript sin emitir archivos | Pasa el proyecto de la aplicación React. Falla la configuración raíz, que también incluye archivos del frontend. | Separar configuraciones y corregir importaciones y valores posiblemente indefinidos. |
| Pruebas Python | El Python de Windows no tiene pytest y WSL denegó el acceso. | No se ha repetido la suite ni verificado el servicio en vivo en esta revisión. |

Para repetir la validación desde la raíz con las dependencias de sim instaladas, ejecutar en Node.js el siguiente código.

```js
const { TeamValidator, Teams } = require('./sim/node_modules/pokemon-showdown')
const data = require('./data/pool.json')
const pool = data.teams ?? data
for (const id of ['gen9vgc2024regg', 'gen9championsvgc2026regma', 'gen9championsvgc2026regmabo3']) {
  const validator = TeamValidator.get(id)
  const errors = pool.map(([, team]) => validator.validateTeam(Teams.unpack(team))).filter(Boolean)
  console.log(id, pool.length - errors.length, 'válidos de', pool.length,
    errors.filter(e => e.join(' ').includes('Species Clause')).length, 'con especies repetidas')
}
```
