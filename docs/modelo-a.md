# Archivo histórico · Modelo A · Captura y metajuego

> Desde el 17/12/2026 se trabaja con un único agente. Consulta el [plan de trabajo único](tareas-vgc.md) para conocer el estado vigente. Los encargos, límites de edición, solicitudes de coordinación y estados de ejecución que siguen son históricos. Conservamos los procedimientos y resultados como referencia.

## 17/12/2026 · Segunda entrega a B y objetivo de 1.000 partidas

**Descargas en pausa por entrenamiento de B.** El usuario avisó de que B está entrenando o va a empezar. La consulta de WSL devolvió acceso denegado y la lista de procesos solo muestra los visibles en la sesión. No asumir que B está libre por la ausencia de procesos. La interfaz de chats no permitió contactar con B. El reparto para BO3 queda propuesto en el [contrato](datos-v1.md) y comprobado con su importador local.

| Reglamento | Válidas | BO1 | BO3 | Dos hojas | Dos Elo | Dos hojas y dos Elo | Grupos |
|---|---:|---:|---:|---:|---:|---:|---:|
| M-C | 33 | 4 | 29 | 29 (87,9 %) | 4 (12,1 %) | 0 | 18 |
| M-D | 14 | 4 | 10 | 11 (78,6 %) | 14 (100 %) | 11 | 10 |

Cada sala cuenta una vez. No hay salas con una sola hoja o un solo Elo en esta muestra. Se excluyen 12 salas anteriores sin cronología. Las 25 nuevas salas de M-C y 6 de M-D son BO3. El primer rechazo por 20/100r se corrigió, se reencoló tras copiar el cursor y se importó una vez. El contador de rechazos registra intentos. El historial conserva los PS originales. Los JSONL normalizan los sufijos g, y, r. Se conservan las copias previas a cada lote en data/replays/backups.

### Archivos comprobados por A

- `data/exports/vgc-replay-1-gen9championsvgc2026regmc-1797508237934.jsonl` produjo 58 decisiones de selección, 479 de turno y 85 de cambio.
- `data/exports/vgc-replay-1-gen9championsvgc2026regmd-1797508238299.jsonl` produjo 22 de selección, 154 de turno y 38 de cambio.

Se ejecutó `python -B -m vgc_ai.data.replays <archivo>` por separado con VGC_FORMAT igual al reglamento base y OPENBLAS_NUM_THREADS=1. Ningún descarte por conversión. Siete salas sin hojas no producen decisiones. La compatibilidad de lectura no acredita la precisión de las acciones deducidas. La muestra M-C con hojas aún no permite ponderar por Elo. No concatenar exportaciones acumulativas ni usar las etiquetas de resultado como entradas.

Pasaron la compilación y seis pruebas de tests/meta/dataset.test.cjs, incluidas las dos exportaciones, privacidad, empate, puntuaciones ausentes, variantes, cursores y deduplicación. La parada preventiva se activó con 753 MiB y 614 MiB libres. La pausa persistente se probó con cero solicitudes. A no ha entrenado ni generado NPZ.

### Próxima ventana de recopilación

Solo después de confirmar el fin del entrenamiento de B, retirar la pausa con `npm.cmd run data:resume`. No inicia descargas. Para volver a bloquearlas usar `npm.cmd run data:pause`. La reserva independiente data/.training de B también impide descargar. El control de procesos es una precaución adicional.

```powershell
npm.cmd run replays:goal -- gen9championsvgc2026regmc 1000 1 2026-12-01
npm.cmd run data:coverage -- gen9championsvgc2026regmc
npm.cmd run data:games -- gen9championsvgc2026regmc
```

Faltan 967 válidas de M-C. Probar primero las publicadas antes del 1 de diciembre UTC para buscar BO3 con Elo. El intento de consultar esa página se detuvo por memoria. La disponibilidad de Elo en noviembre sigue por comprobar. El corte abre un cursor independiente. El objetivo es global por reglamento y cuenta solo salas exportables. Cada ejecución solicita uno o dos lotes de hasta 25 partidas con copia previa, prioriza BO3 y pasa a BO1 si se agota BO3. Revisar la cobertura entre ejecuciones. Para completar el lote interrumpido de M-D usar `npm.cmd run replays:goal -- gen9championsvgc2026regmd 20 1`. No hay un proceso programado.

## 17/12/2026 · Primera entrega de datos competitivos

Prioridad 25–31 del [plan común](tareas-vgc.md). Se documentó el [contrato v1](datos-v1.md) antes de escribir los eventos. Se conserva como extensión opcional de observations.details a la espera de la revisión de B. No se ha modificado su código.

### Smogon

Índice consultado en [Smogon Stats](https://www.smogon.com/stats/), archivos chaos de septiembre a noviembre. Agosto no mostraba M-C ni M-D. El índice terminaba en noviembre y diciembre devolvía 404. M-D queda pendiente. Los cuatro cortes 0, 1500, 1630 y 1760 de cada celda comparten total de batallas. No sumarlos entre sí ni confundir agregados con repeticiones individuales.

| Mes | M-C | M-C BO3 |
|---|---:|---:|
| 2026-09 | 1 631 943 | 223 477 |
| 2026-10 | 1 649 648 | 262 609 |
| 2026-11 | 1 063 949 | 169 838 |

En data/vgc.db hay 24 muestras nuevas y las dos anteriores de Reg. G y M-A. Los JSON se guardan en data/smogon. smogon_sources enlaza cada muestra nueva con su URL y SHA-256. Se contrastaron los 281 registros de uso y recuento de la primera carga manual con el archivo antes de registrar su huella. Las demás usan el importador transaccional y la normalización de Store de B. La consulta BO3 del panel usa la referencia con sufijo bo3.

### Historial y calidad

| Reglamento | Salas nuevas | Turnos | Eventos | Movimientos | Ambas hojas | Ejemplos |
|---|---:|---:|---:|---:|---:|---:|
| M-C | 4 | 23 | 423 | 70 | 0 | 41 |
| M-C BO3 | 4 | 73 | 863 | 194 | 4 | 144 |
| M-D | 4 | 29 | 531 | 91 | 1 | 55 |
| M-D BO3 | 4 | 27 | 498 | 74 | 4 | 48 |
| Total | 16 | 152 | 2 315 | 429 | 9 | 288 |

Las 16 salas públicas de [Showdown](https://replay.pokemonshowdown.com/) pasaron los controles. Hay 28 salas en total, 27 con observaciones y 12 antiguas sin cronología. La hora de una repetición es la de publicación UTC. La captura local usa la hora de registro. La muestra es pequeña, autoseleccionada y sin Elo registrado en las cuatro M-C BO3. No representa toda la clasificación. El informe cuenta líneas por tipo de evento, incluidas entradas iniciales en switch. Una habilidad también puede revelarse en una anotación de otro evento. Los tipos desconocidos se omiten.

La admisión comprueba identidad pública, formato, fecha, dobles, resultado único, seis especies por lado, cuatro posiciones iniciales, turnos consecutivos, PS, movimientos y hojas de seis miembros si aparecen. Se rechazan repeticiones con split o contraseña. La captura local descarta la rama privada. El historial anterior se conserva sin reconstrucciones retrospectivas. Solo los registros v1 válidos se exportan. No se ha ampliado el circuito remoto SQS.

### Operación en PowerShell

Usar Node con node:sqlite y Python del proyecto. VGC_PYTHON permite indicar el ejecutable. Ejecutar cada línea por separado según la necesidad. Detener antes el capturador local. Los nuevos trabajos comparten exclusión por directorio de datos, independiente del capturador y del simulador.

```powershell
npm.cmd run build
npm.cmd run stats:list
npm.cmd run stats:update -- 4 2026-09
npm.cmd run stats:update -- 4 2026-12 gen9championsvgc2026regmd
npm.cmd run stats:coverage
npm.cmd run replays -- gen9championsvgc2026regmd 5 resume
npm.cmd run replays -- gen9championsvgc2026regmdbo3 5 latest
npm.cmd run data:status
npm.cmd run data:stop
npm.cmd run data:coverage
npm.cmd run data:export -- gen9championsvgc2026regmd
```

Smogon consulta hasta doce meses recientes desde el mínimo indicado. Omite las claves existentes por formato exacto, mes y corte. Lote por defecto de cuatro archivos, máximo doce. Para M-D BO3 usar el sufijo bo3 o quitar el filtro para consultar ambos. No se programa ninguna descarga periódica.

Repeticiones admite hasta 25 descargas y dos páginas por lote. resume continúa el cursor del archivo por formato y base. latest vuelve a consultar la cabecera sin borrar la posición histórica. Si se corta latest, repetir latest y se omitirán las salas guardadas. Se conserva el cursor en data/replays, incluidos los recuentos de rechazo. Un fallo transitorio deja pendiente la sala. Si se restaura una base anterior, conservar aparte el cursor y reiniciar la búsqueda para esa base. La paginación por fecha puede omitir empates en el límite de página.

Una petición cada vez, espera de tres segundos, pausa persistente ante 429 o errores de servidor y respeto de Retry-After. Máximo de 60 solicitudes o 256 MiB por lote, 24 MiB por archivo de estadísticas y 2 MiB por repetición. Parada preventiva por debajo de 768 MiB libres de RAM, por encima de 220 MiB de RSS de Node o con menos de 512 MiB de disco. Son comprobaciones periódicas, sin límite duro sobre Python. La parada puede esperar al final de la transacción o copia. Reservar espacio adicional para una copia completa de la base, que ya ocupa unos 824 MiB. No se eliminan copias automáticamente.

La exportación sin formato incluye todas las salas válidas. Escribe un archivo nuevo en data/exports de hasta 256 MiB. Validarlo con scripts/check-tracker.cjs y la ruta impresa. VGC_DATA_DIR cambia la raíz de trabajo de estos comandos y VGC_HISTORY_DB tiene preferencia para el historial. No cambiar de raíz entre inicio y parada.

### Verificación y copias

- Antes de las escrituras se verificaron data/backups/pre-dataset-20261217.sqlite y data/backups/pre-dataset-20261217.db. Cada lote posterior creó copias en data/replays/backups o data/backups. Comparación SQL EXCEPT sin pérdidas en battles, observations, snapshots ni team_pool. quick_check correcto y 24 huellas verificadas.
- Compilación TypeScript del servidor, compilación web con tsc -b y empaquetado con build-panel.cjs correctos. Pasaron 28 pruebas con `node --test --test-concurrency=1 tests/meta/*.test.cjs tests/auto.test.cjs dist/tests/p0.test.js`. Las cuatro pruebas de dataset se repitieron tras añadir stats:coverage. Cubren privacidad, hojas tardías, cambios futuros, interrupción HTTP simulada, duplicados, copia y conservación de cortes y equipos.
- Parada preventiva real al bajar la memoria disponible a 397 MiB. Se cambió la descarga de estadísticas a escritura por bloques. Se verificaron estado y parada con un trabajo sin red. Al cierre estaban detenidos el importador y el capturador. No se ha entrenado, desplegado ni ejecutado la suite completa.
- Pendientes de B la revisión del contrato, de las formas y de la equivalencia del estado. La práctica de M-C y M-D depende todavía de 02c.

## Encargo anterior · 04b

1. Revisa `src/history.ts`, `scripts/auto-collector.cjs` y la selección de `VGC_HISTORY_DB`. Conserva los cambios locales preexistentes.
2. Implementa copia coherente de SQLite, comprobación de integridad y restauración en un destino nuevo. No sobrescribas el historial real. Prueba primero con una base temporal, con y sin tabla de observaciones.
3. Comprueba los identificadores, resultados, equipos y observaciones por sala. Simula escrituras en la base temporal durante la copia y comprueba que la instantánea restaurada es consistente.
4. Registra el consumo de memoria del proceso y la RAM libre cuando corresponda. Si no se observa la pausa real, mantén pendiente esa comprobación. Documenta los comandos de copia y recuperación.

## Después

- 06a y 05b. Comprueba el cambio de oscuro a claro, Elo, navegación, filtros, teclado, pantallas estrechas, compilación y reproducción. Coordina la integración con B después de sus pruebas aisladas.
- 04a, 06b, 07, 08 y 17–19. Continúa con fiabilidad y análisis. Tu área incluye equipos observados. Para abrir una composición en el editor, acuerda con B el formato de borrador.
- 23 y 24 quedan aplazadas. Evita abrir infraestructura pesada mientras B prueba el simulador.

## Registro de entrega

Añade una entrada por tarea con fecha, identificador, archivos, comprobaciones, resultados, limitaciones y peticiones a B. Actualiza la lista común tras integrar y verificar.

### 16/12/2026 · 04b · Historial

Verificados `scripts/history-copy.cjs`, `scripts/auto-collector.cjs` y `tests/meta/history.test.cjs`. Comandos documentados en README. La restauración temporal y las copias existentes en `data/backups/20261216.sqlite` y `data/recovery/20261216.sqlite` coinciden con las 12 salas y 11 observaciones del original. Integridad correcta y mismo contenido por sala. Las pruebas incluyen escritura concurrente con y sin observaciones. El capturador arrancó con 54 MiB de proceso y 1233 MiB libres. La resolución de Showdown falló con ENOTFOUND. Pausa y reanudación solo simuladas. Pendiente observarlas en una sesión real si se dan las condiciones.

### 16/12/2026 · 05b, 06a, 09b y 20 · Integración

Verificados los módulos del editor y biblioteca, sus estilos y las pruebas de B en el empaquetador y la suite comunes. Corregida en `tests/p0.test.ts` la lectura del puerto cuando llegan juntas varias líneas. Pasaron 43 pruebas de Node sin omisiones, TypeScript de React y el empaquetado local. Con `VGC_HISTORY_DB=data/showdown.sqlite`, `node tests/meta/panel.cjs` trabajó sobre una copia y terminó una práctica con un equipo editado y guardado en el turno 8. Historial idéntico byte a byte, 9 salas del filtro predeterminado. Sin peticiones adicionales a B.

Quedan abiertos el clon limpio, Windows con Vite (falta el módulo nativo de Rolldown), Python y ONNX. Ampliado `tests/meta/browser.cjs` para 360 y 1280 px. Falta ejecutar la revisión visual y de teclado. No se pudo instalar Playwright por falta de resolución DNS y el navegador integrado no conectó al servidor temporal.

### 16/12/2026 · 06b, 07, 08, 17 y 18 · Metajuego

En `src/meta.ts`, `vgc-frontend/src/Analysis.tsx`, `Showdown.tsx` y `showdown.css` se corrigieron cobertura sin actividad, desempates, selección de referencia por mes y corte, resumen de filtros, lectura de selecciones locales y foco al abrir una composición. El orden permite ponderar el límite inferior de Wilson. README describe los cálculos y la sustitución de selecciones.

`tests/meta/analysis.test.cjs`, `periods.test.cjs` y `smogon.test.cjs` comprueban renderizado de porcentajes y ausencias, periodos UTC con día bisiesto, cobertura, deduplicación, BO3 y cortes independientes. No hay identificador de serie fiable. Se cuentan salas. Quedan por comprobar en navegador la navegación a composiciones, el guardado y el restablecimiento del orden. Sin cambios solicitados a B.

### 16/12/2026 · Integración de A con B · 02b, 06a, 09b, 10, 11b, 12, 20 y 21

- `vgc-frontend/build-panel.cjs` incluye los componentes TSX de `src/assistant/` automáticamente. Se verificaron TeamEditor, TeamLibrary, DamageCalc y TeamChat. Durante la integración B incorporó PracticeReview. Se integró también sin editar los archivos de B. El patrón de `npm test` incluye todas las pruebas de `tests/ai/`.
- `npm test` dio 66 aprobadas, cero fallos y cero omisiones con ejecución secuencial. El servidor y React pasaron TypeScript. El servidor local usó el paquete independiente de Vite.
- `tests/meta/browser.cjs` se ejecutó en Chrome de Windows con Playwright 1.65.2 procedente de la caché local de npm. Se revisaron capturas y navegación a 360 y 1280 px, ambos temas tras recargar, ocho comprobaciones de contraste de texto por tema con mínimo 4,5 a 1, apertura con Intro, cierre con Escape, devolución del foco, filtro sin resultados y regreso al panel. Las tablas anchas se desplazan dentro del contenedor.
- En escritorio se calculó Moonblast contra Incineroar. El constructor devolvió dos alternativas para espacio raro, se abrió una en el editor, se guardó y se recuperó desde la biblioteca. Reg. G y Champions M-A recuperaron vista previa, equipo, primer turno y registro al volver al asistente. Se comprobó la revancha y se simuló de nuevo una decisión de Reg. G en la revisión. Durante una ejecución se detuvo la prueba de práctica por memoria. Se repitió por separado sin forzar presión de RAM.
- `tests/meta/panel.cjs` completó prácticas con equipos editados y guardados en ambos reglamentos. En la última ejecución terminaron en los turnos 8 y 6. Se compararon las estadísticas y el archivo SQLite completo byte a byte sobre copia del historial. Las 9 salas del filtro inicial son un subconjunto de las 12 salas. La primera ejecución con el nuevo archivo de revisiones creó dos entradas de prueba. Tras comprobar sus fechas y que eran las únicas, se apartaron del directorio de datos. `scripts/test-state.cjs`, `tests/meta/browser.cjs` y `tests/meta/panel.cjs` aíslan equipos y revisiones en rutas temporales.
- Para repetir en un entorno con colecciones y Playwright instalados, ejecutar `npm run test:panel`. Se puede indicar la ruta del ejecutable de Chrome en `VGC_CHROME`. Para tomar capturas se puede definir `VGC_SCREENSHOTS`. No se inició ningún entrenamiento.

### 16/12/2026 · 07, 08, 17 y 18

- `src/observations.ts` reconoce el anuncio público de Showdown de tipo bestof en la captura automática. Solo conserva el identificador público y el número de juego, sin HTML ni nombres de jugadores. `src/meta.ts` y `vgc-frontend/src/Analysis.tsx` separan los resultados por sala de los marcadores de serie. Las salas antiguas no se agrupan por similitud.
- `tests/meta/periods.test.cjs` cubre inversión de lados, duplicados, equipos idénticos, formatos incorrectos, anuncios contradictorios, enlaces privados, chat y filtros que excluyen el inicio. La comprobación de protocolo usa ejemplos del simulador instalado. La red no permitió observar un anuncio real. `tests/meta/analysis.test.cjs` cubre porcentajes y presentación del resultado.
- Chrome comprobó tríos, composición desde la ficha, 50 puntos por victorias frente a 9,5 por límite inferior de Wilson con una victoria de dos, restablecimiento, dos selecciones independientes tras recargar y orden por Elo. La comprobación de tendencias incluye periodos UTC equivalentes con el 29 de febrero.

### 16/12/2026 · 19 · Imágenes

`scripts/sprite-ids.cjs` genera `vgc-frontend/src/sprite-ids.json` desde el Dex instalado. Contiene 1417 identificadores, sin archivos gráficos. `PokemonSprite.tsx` usa carga diferida y conserva el nombre con símbolo alternativo en caso de error. Integrado en Showdown, Analysis, App, Teams y PokemonDetailsModal. Se verificaron las rutas de Charizard Mega X e Y, Urshifu Rapid Strike y Flutter Mane en el [directorio de Showdown](https://play.pokemonshowdown.com/sprites/gen5/). El navegador usó una respuesta PNG de prueba y un fallo para Ho-Oh. La petición real desde este entorno devolvió ENOTFOUND. El [Smogon Sprite Project](https://www.smogon.com/forums/threads/smogon-sprite-project.3647722/) permite uso sin ánimo de lucro de sus propias obras. No se ha acreditado un permiso general para redistribuir todo el catálogo.

### 16/12/2026 · 04a, 04b y 05b · Límites del entorno

- 04a. `npm run test:ttl` encontró 1727 MiB libres. Docker Desktop no tenía disponible el motor Linux. Tampoco había token de LocalStack en el entorno. No se creó ningún contenedor. Falta observar la eliminación efectiva y la conservación del registro terminado.
- 04b. Nuevo intento del capturador con una sala y base en memoria. Proceso de 59 MiB, 1743 MiB libres al iniciar y 1757 al detener. Dos errores DNS de Showdown y parada limpia. Los umbrales de 768 y 896 MiB se verificaron con lecturas simuladas. Falta sesión conectada.
- 05b. Se reprodujeron los dos lotes de 200 equipos en una copia temporal de los fuentes Python con una base nueva y el simulador instalado. Ambos lotes coincidieron con los locales. Pasaron 14 pruebas Python de datos, P0 y Champions y 18 del simulador. Se usó Python de Windows con módulos Python puros del entorno existente. WSL devolvió acceso denegado. No se ejecutaron PyTorch ni ONNX. Sigue faltando el binario de Rolldown para Windows 1.0.0-rc.15 requerido por Vite.
- La CI prepara ambas colecciones antes de las pruebas, verifica SHA-256 de Smogon y comprueba el índice de formas. No se ejecutó el flujo remoto. La escritura de `.git/index.lock` fue denegada al intentar añadir `vgc_ai/resources/dex-gen9championsvgc2026regma.json`. El archivo existe y no está ignorado. Quedan la incorporación a Git y la prueba desde un clon limpio. No se han preparado ni publicado cambios de B.
- Prioridad para B en 02c. Tras actualizar el simulador, avisar a A para regenerar el índice de formas y repetir la integración por reglamento. No hay que registrar por separado nuevos componentes TSX de primer nivel de la carpeta del asistente.
