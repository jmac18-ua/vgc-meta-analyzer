# 🏆 VGC Meta Analyzer (v1.0)

Una plataforma analítica de código abierto diseñada para rastrear, analizar y visualizar el metajuego competitivo de Pokémon VGC. Ingiere batallas en tiempo real desde Pokémon Showdown para generar estadísticas puras de uso, win rate y composiciones de equipos basadas en el Elo de los jugadores.

## Construcción y evolución de la IA

La [guía de construcción de la IA de VGC](docs/ia-vgc.md) explica las decisiones técnicas, los experimentos, sus limitaciones y cómo aplicar el método a otro campo. Cada modificación de la IA debe actualizar la guía y su registro de cambios en la misma entrega. Consulta las [instrucciones del proyecto](AGENTS.md).

## Datos competitivos locales

El [plan de trabajo único](docs/tareas-vgc.md) reúne las prioridades, el estado del piloto de Champions y los criterios de cierre. Las guías anteriores se conservan como referencia histórica.

Consulta la [guía de importación y copias](docs/modelo-a.md) y el [contrato para imitación parcial](docs/datos-v1.md). Compila con `npm run build` antes de importar repeticiones. Para auditar las dos bases locales, ejecuta por separado `npm run stats:coverage` y `npm run data:coverage`. No requieren red. Los lotes se lanzan manualmente y se pueden detener con `npm run data:stop`.

## ✨ Características Principales

* **Ingesta en Tiempo Real:** Se conecta al WebSocket oficial de Showdown para capturar y reconstruir logs de batallas en directo.
* **Procesamiento de Datos Asíncrono:** Utiliza AWS SQS para encolar los logs y un Worker *Stateful* en Node.js que reconstruye las partidas línea a línea.
* **Filtros Competitivos:** Permite visualizar los datos segmentados por formato oficial (Bo3) y nivel de habilidad (Elo Medio, Alto, Top Tier).
* **Análisis de Equipos:** Identifica y agrupa las combinaciones de 6 Pokémon más efectivas del formato actual.
* **Dashboard Interactivo:** Frontend construido con React y Tailwind CSS, incluyendo soporte nativo para Modo Oscuro.

## 🏗️ Arquitectura Técnica

El proyecto está diseñado con una arquitectura de microservicios orientada a eventos, simulando un entorno cloud real usando LocalStack:

1. **Ingestor (WebSocket):** Escucha formatos específicos y envía los logs a una cola SQS.
2. **Cola de Mensajes (AWS SQS):** Actúa como buffer para evitar saturar la base de datos durante picos de batallas.
3. **Worker (Node.js):** Extrae mensajes, consolida la vista previa y el resultado en DynamoDB por sala y revisión y calcula métricas (Ganador, Formato, Elo).
4. **Base de Datos (Amazon DynamoDB):** Almacena las partidas estructuradas en formato NoSQL para lecturas rápidas.
5. **API REST (Express):** Filtra y agrega los datos crudos de la base de datos bajo demanda.
6. **Frontend (React + Vite):** Consume la API y renderiza las estadísticas al usuario final.

## Instalación y comprobación local

Usa Node 22.13 o posterior y Python 3.10 o posterior. Instala las dependencias en el mismo sistema que ejecutará la aplicación. Los binarios de Vite y PyTorch no son intercambiables entre Windows y WSL.

```sh
npm ci
npm ci --prefix sim
npm ci --prefix vgc-frontend
npm run build --prefix vgc-frontend
python -m pip install -e ".[serve,cluster,dev,train]" fakeredis pyyaml
```

En un clon nuevo, genera las dos colecciones antes de las pruebas. Reg. G usa la muestra incluida. Para M-A descarga [Smogon de junio de 2026](https://www.smogon.com/stats/2026-06/chaos/gen9championsvgc2026regma-1760.json) en `data/smogon/gen9championsvgc2026regma-1760-2026-06.json`. La CI comprueba su SHA-256. El proceso actualiza la base y reemplaza las colecciones. `VGC_POOL` solo cambia la ruta de Reg. G.

```sh
python -m vgc_ai.data.etl --file tests/fixtures/chaos.json --month 2026-10 --pool 200
python -m vgc_ai.data.etl --format gen9championsvgc2026regma --month 2026-06 --cutoff 1760 --file data/smogon/gen9championsvgc2026regma-1760-2026-06.json --pool 200
npm test
python -m pytest -q tests/test_data.py tests/test_p0.py tests/test_champions.py tests/test_sim.py
npm install --no-save playwright@1.56.1
npx playwright install chromium
npm run test:panel
```

### Selección de reglas

`vgc_ai/resources/formats.json` define los formatos disponibles. Usa el mismo `VGC_FORMAT` en todos los procesos y reinícialos al cambiarlo. `VGC_STATS_FORMAT` se conserva como alternativa. `VGC_STATS_CUTOFF` vale 1760 por defecto y `VGC_MONTH` permite fijar un mes de Smogon. El corte de Smogon y el Elo medio de la partida observada son filtros diferentes.

| VGC_FORMAT | Capacidades |
|---|---|
| gen9vgc2024regg | Referencia histórica predeterminada. Generación, simulación y entrenamiento. La disponibilidad de salas públicas depende del servidor. |
| gen9championsvgc2026regma | Captura, estadísticas, editor, construcción y práctica con megapiedras y 66 puntos. Rival por reglas. |
| gen9championsvgc2026regmc | Captura, BO3, estadísticas, construcción y práctica con rival por reglas. Simulador fijado en 71f3f31. |
| gen9championsvgc2026regmd | Captura, BO3 y simulador. Pendiente de estadísticas y colección para habilitar la práctica. |

Para recuperar el proyecto, verificar los datos y reproducir los experimentos en Windows, consulta la [guía de recuperación](docs/recuperacion.md).

Los archivos antiguos con una lista sin metadatos requieren regeneración. El archivo nuevo incluye fuente, reglamento, mes, corte y equipos. El servidor de inferencia requiere `format.txt` junto a los grafos. Para un checkpoint de Reg G conocido se puede ejecutar `python -m vgc_ai.serve.export_onnx --run run2 --out models/regg` y configurar `VGC_MODEL_DIR=models/regg`. La exportación no vuelve a entrenar la red.

### Panel de metajuego de Showdown

Ejecuta `npm run panel` en la raíz y abre [el panel local](http://127.0.0.1:3000/). Pulsa Ctrl+C en esa terminal para cerrar el servidor. El panel lee el mismo historial SQLite que el capturador y funciona aunque esté detenido. Usa **Actualizar** para aplicar filtros o incorporar nuevas partidas. No necesita Docker, Vite en ejecución ni conexión a Showdown.

El panel agrupa BO1 y BO3 del mismo reglamento y permite separarlos. Cada sala cuenta una vez. Los filtros de fechas incluyen ambos días en UTC. El Elo mínimo se aplica a la media de los valores disponibles por sala. Con un mínimo positivo se excluyen las salas sin Elo.

El uso de Pokémon y parejas se calcula sobre los dos equipos de cada partida. En combate y Movimientos usan los equipos con al menos un Pokémon observado en campo. Salidas requiere dos iniciales conocidos. Cada movimiento de cada especie cuenta una vez por equipo. La tasa de victoria divide victorias entre apariciones, incluidos empates. El aviso por debajo de 30 partidas es orientativo. La muestra pública local no representa necesariamente toda la clasificación.

### Comparar y guardar resultados

En **Cobertura y tendencias**, elige inicio y fin y pulsa **Actualizar**. La comparación usa los mismos filtros en los días inmediatamente anteriores, con igual duración en UTC. El cambio se expresa en puntos porcentuales. La selección de cuatro se considera conocida solo si se vieron cuatro especies distintas de la vista previa. El capturador automático vincula salas BO3 únicamente con el anuncio público de la serie. Para declarar ganador exige partidas consecutivas desde la primera, equipos distinguibles y dos victorias dentro del filtro. Las capturas anteriores sin identificador siguen contando por sala.

En **Uso ponderado de Smogon y uso observado**, el mes y el corte pertenecen a la referencia de Smogon del reglamento activo. No cambian el Elo ni las fechas de las salas locales. En **Equipos destacados por Elo** se pueden guardar de 1 a 100 composiciones por selección. El navegador conserva una selección general y otra exclusiva de BO3 en la misma dirección y puerto. Sustituir una selección reemplaza la anterior de esa categoría, incluso al cambiar de reglamento.

Abre una ficha y pulsa una composición para ver sus seis especies con los filtros aplicados. En **Orden** puedes ponderar uso y victorias. La opción de límite inferior usa el extremo inferior del intervalo de Wilson del 95 % para la parte de victorias. El intervalo es orientativo porque las apariciones pueden estar relacionadas.

### Fichas y asistente local

Pulsa una especie para consultar los movimientos y compañeros observados con los filtros activos. Las referencias de EVs, naturalezas, objetos, habilidades y teratipos proceden de la muestra de Smogon en `data/vgc.db`. Si solo hay una referencia de Reg. G para una especie de Champions, se muestra aparte con su reglamento y periodo. La preferencia de modo oscuro se guarda en el navegador.

La aplicación tiene cinco apartados: **Inicio**, **Jugar**, **Enseñar a la IA**, **Mis equipos** y **Metajuego**.

En **Jugar**, elige Reg. G, Champions M-A o M-C según las colecciones instaladas. Se propone la red neuronal en los reglamentos que la tienen, porque sus fallos se pueden corregir. En M-C es el [segundo piloto experimental](docs/evaluacion-mc2.md) y requiere sus pesos locales. La IA por reglas sigue siendo más fuerte en M-C y se elige en **Rival**. En **Mis equipos** puedes editar una propuesta, construir conversando, calcular daño y guardar versiones en la biblioteca. La práctica requiere las dependencias de `sim`. Selecciona cuatro Pokémon en orden y confirma las acciones de cada turno. Al recargar, vuelve a **Jugar** en el mismo navegador para recuperar la partida. La sesión caduca tras diez minutos de inactividad o al reiniciar el servidor. La revancha mantiene ambos equipos. Las revisiones se guardan en `data/practice-reviews.json` o en `VGC_REVIEWS`, separadas del historial público.

Durante la partida puedes pulsar **Marcar fallo de la IA**. Al terminar, en **Enseñar a la IA** eliges qué debería haber hecho en cada turno. Las partidas y correcciones se guardan sin límite en `data/teaching.sqlite`. La red no cambia al instante. `npm run teach:export` prepara los datos y la [guía de IA](docs/ia-vgc.md#enseñar-con-partidas-propias) explica cómo entrenar y evaluar una versión nueva.

Las imágenes se solicitan al [directorio de Pokémon Showdown](https://play.pokemonshowdown.com/sprites/gen5/) bajo demanda, sin enviar la URL del panel como referencia. El servidor externo recibe el identificador de la especie y forma. Se conserva el nombre y aparece un símbolo local si falla la imagen. El [Smogon Sprite Project](https://www.smogon.com/forums/threads/smogon-sprite-project.3647722/) permite el uso sin ánimo de lucro de sus propias obras. Este permiso no cubre automáticamente el resto del catálogo. No se distribuyen archivos gráficos en el repositorio. Antes de publicar o usar comercialmente hay que revisar los derechos individuales. Tras actualizar el simulador, ejecuta `node scripts/sprite-ids.cjs` para regenerar el índice de formas.

Solo se permite una práctica simultánea. El simulador se abre bajo demanda con al menos 768 MiB disponibles y se cierra al abandonar, al finalizar o a los diez minutos sin jugadas. Las prácticas quedan fuera de las estadísticas públicas.

### Captura automática sin Docker

En Windows abre **Iniciar-captura.cmd** con doble clic y deja su ventana abierta. Para detenerlo, escribe **q** y pulsa **Intro**, pulsa **Ctrl+C** o abre **Detener-captura.cmd**. Escribe **s** y pulsa **Intro** para ver el estado. No se instala ningún servicio ni se inicia al encender el ordenador.

| Desde PowerShell en la raíz | Función |
|---|---|
| `npm run capture:auto` | Compila e inicia el capturador en primer plano. |
| `npm run capture:status` | Consulta desde otra terminal las salas, los contadores, la RAM del proceso, la RAM libre del equipo y si la búsqueda está en pausa. |
| `npm run capture:stop` | Cierra el capturador de este historial desde otra terminal, incluso durante una reconexión. |
| `npm run history` | Muestra el total almacenado por formato, incluidas las sesiones anteriores. |

La parada cancela las búsquedas y reconexiones, cierra el WebSocket y libera SQLite. Conserva todas las partidas completas y descarta las que aún no tienen resultado. Al reiniciar busca salas públicas de nuevo y omite las ya guardadas. Si personalizas `VGC_HISTORY_DB`, usa la misma ruta en la terminal de control.

- Una conexión observa hasta dos salas a la vez. Cada 30 segundos, si hay hueco, consulta formatos VGC anunciados por Showdown, incluidas las variantes BO3. Reg M-D y su variante BO3 sirven de respaldo. Se admite una sola instancia por historial.
- Para limitar la siguiente sesión, ejecuta `$env:VGC_MAX_ROOMS = '1'` en PowerShell antes de `npm run capture:auto`. Para fijar solo Reg M-D y su BO3, usa `$env:VGC_FORMAT = 'gen9championsvgc2026regmd'`. Sin `VGC_FORMAT` ni `VGC_STATS_FORMAT` el capturador rota por los formatos públicos detectados. El panel conserva su propio filtro.
- Tras compilar, necesita 768 MiB libres para arrancar. Cada cinco segundos comprueba la memoria. Si baja de 768 MiB libres, pausa la búsqueda de nuevas salas y sigue observando las abiertas. Reanuda la búsqueda al recuperar 896 MiB libres para evitar pausas repetidas.
- Si quedan menos de 512 MiB libres o el proceso supera 150 MiB de RAM residente, se detiene e indica el motivo y ambas medidas. Conserva las partidas guardadas y descarta las que siguen incompletas. Para volver a capturar, ejecuta `npm run capture:auto`. La RAM del proceso excluye la terminal, npm y la compilación inicial.
- La tabla `observations` se enlaza con `battles` por sala y conserva las salidas visibles, las especies reveladas y los movimientos observados por lado. Las posiciones desconocidas quedan vacías. Son observaciones públicas que pueden verse afectadas por disfraces o transformaciones. No se infieren Pokémon que no aparecieron ni se guardan chats, nombres de usuario o apodos. Las partidas anteriores no se rellenan retroactivamente.

### Historial local sin Docker

Con las dependencias de la raíz instaladas, ejecuta `npm run capture:one` para observar una partida pública VGC durante un máximo de diez minutos. El comando usa la detección de salas de Showdown y da prioridad a Reg M-D. No necesita LocalStack ni su token. Comprueba el formato que aparece en la salida. Si no recibe el resultado y los dos equipos de seis, no incorpora la partida.

El historial de Showdown se guarda en `data/showdown.sqlite` (ruta configurable con `VGC_HISTORY_DB`), separado de `data/vgc.db` y excluido de Git. Cada sala aporta una sola partida. Se conservan el identificador público, formato, modalidad, hora UTC de registro, especies de ambos equipos, lado ganador o empate y Elo disponible. No se guardan en SQLite los nombres de los jugadores, el chat ni el registro bruto. En BO3 cada partida cuenta por separado.

- `npm run history` muestra los totales por formato al abrir la base desde otro proceso.
- `npm run api:history` sirve el historial local en el puerto 3000 con el mismo contrato que `npm run api`. Usa un solo servidor a la vez. Para consultar Champions Reg M-D en PowerShell, ejecuta `$env:VGC_FORMAT = 'gen9championsvgc2026regmd'` antes de iniciar la API. El valor predeterminado del proyecto es Reg G.
- El worker habitual también archiva las partidas completas antes de confirmar el mensaje en SQS. Los comandos `test:live` y `test:recovery` siguen aislados y no añaden filas al historial.

En algunas versiones de Node aparece un aviso experimental de SQLite. La comprobación de guardado termina con `OK. Partida guardada y verificada`.

### Copia y restauración del historial de Showdown

Desde la raíz, elige nombres de destino nuevos para cada ejecución. El primer comando toma una instantánea del historial activo, incluido el configurado con `VGC_HISTORY_DB`. El segundo la restaura en otra ruta.

```powershell
npm run history:backup -- data/backups/sesion-01.sqlite
npm run history:restore -- data/backups/sesion-01.sqlite data/recovery/sesion-01.sqlite
```

Comprueba que coincidan `rooms`, `details` y `sha256` en ambas salidas. Se comprueban integridad, referencias y contenido ordenado por sala. La restauración rechaza el destino activo y los archivos existentes. Para consultar la copia sin cambiar la configuración de otras sesiones, abre una terminal nueva, define `$env:VGC_HISTORY_DB = 'data/recovery/sesion-01.sqlite'` y ejecuta `npm run history`. La copia no incluye los equipos propios ni la base de Smogon.

### Prueba de captura con recursos limitados

Ejecuta `npm run test:showdown` para comprobar la conexión y buscar una sala pública VGC. No abre Docker, no pide credenciales y no entra en partidas. Consulta la muestra general y, si falta VGC, solicita hasta seis formatos de búsqueda anunciados por Showdown o configurados como respaldo. Presenta el identificador de la sala y los recuentos por consulta. La muestra general no es el total de partidas del servidor.

`npm run test:live` incluye la misma búsqueda. Si no encuentra una sala, termina antes de pedir el token o crear el contenedor. Si la encuentra, observa solo esa sala, con prioridad para Champions Reg M-D. Puede comprobar otro formato VGC activo exclusivamente en el contenedor temporal. El panel, el entrenamiento y la captura habitual mantienen su configuración independiente. La URL oficial se define en `vgc_ai/resources/formats.json`.

Con Docker Desktop abierto y la imagen `localstack/localstack:latest` ya instalada, ejecuta `npm run test:live` desde la raíz. El comando necesita conexión a Showdown y acceso al motor Docker. No descarga imágenes. Comprueba que queden 1536 MiB libres antes de iniciar el contenedor. Si la memoria baja de 512 MiB durante la prueba, la interrumpe.

En la [consola de LocalStack](https://app.localstack.cloud), abre **Auth Tokens** y copia el **Developer Token**. Si la variable de entorno `LOCALSTACK_AUTH_TOKEN` está vacía, `npm run test:live` te lo pedirá en la terminal con entrada oculta. Pégalo y pulsa Intro. Una respuesta vacía cancela la prueba antes de crear el contenedor. El script no guarda el token en archivos ni lo pasa al proceso de captura. Docker lo recibe como variable de entorno del contenedor temporal.

Ante un fallo, la prueba muestra el estado, el código de salida y `OOMKilled` antes de eliminar el contenedor. Si `OOMKilled=true`, Docker confirma falta de memoria. No compartas credenciales ni registros sin revisarlos.

La prueba reserva hasta diez minutos para observar una sola sala por WebSocket, sin arrancar el contenedor. Muestra los turnos y las reconexiones. Guarda los mensajes de vista previa y resultado en una carpeta temporal sin enviar todavía nada a SQS. Si vence el plazo sin victoria o empate, la partida queda sin verificar y el contenedor no arranca.

Al recibir un resultado válido y dos equipos de seis, el capturador se cierra. Se comprueba de nuevo la memoria libre y se inicia LocalStack con 512 MiB y media CPU durante un máximo de tres minutos para procesar los mensajes. La prueba exige confirmación en SQS y una lectura consistente de la partida completa en DynamoDB. El contenedor y los mensajes temporales se eliminan al terminar. Este modo comprueba la captura y el almacenamiento en dos fases. La ingesta habitual sigue enviando mensajes durante la partida.

### Desconexión durante una partida

Con Docker Desktop abierto, ejecuta `npm run test:recovery` desde la raíz. Es una prueba independiente de `test:live`. Utiliza una sala pública, un contenedor temporal limitado a 512 MiB y media CPU, y un máximo de tres minutos de LocalStack, incluido el arranque. No requiere abrir el panel ni entrenar la IA.

1. El capturador envía la vista previa a SQS durante la partida. El worker guarda los dos equipos, confirma el mensaje y lee la fecha de caducidad provisional en DynamoDB.
2. El script interrumpe una vez su propia conexión de espectador. Tras cinco segundos intenta volver a entrar en la misma sala. Es normal ver el código 1006 en este paso.
3. Tras recibir otra vista previa y el resultado, verifica que la tabla aislada contiene un solo registro con los mismos equipos, una revisión posterior y sin caducidad. La prueba termina con `OK. Captura continua recuperada sin duplicar la partida.`

Si la partida ya terminó al entrar o sigue abierta al vencer el plazo, la prueba no confirma el recorrido completo. La fecha provisional se comprueba sin esperar las 24 horas necesarias para que un registro incompleto sea elegible para eliminación. El contenedor y sus datos se eliminan al salir.

### Captura de partidas y panel

Para la captura hace falta LocalStack. Con Docker en marcha, ejecuta desde la raíz lo siguiente.

```sh
docker compose up -d
npm run setup
```

Abre cuatro terminales en la raíz y ejecuta `npm run ingestor`, `npm run worker`, `npm run api` y `npm run dev`. El último inicia la web en `vgc-frontend`. La API Express escucha en el puerto 3000 y FastAPI en el 8000. Se pueden configurar `SHOWDOWN_WS_URL`, `LOCALSTACK_URL`, `VGC_QUEUE` y `VGC_OUTBOX`.

El ingestor consulta salas cada 30 segundos y mantiene hasta 24 abiertas. Guarda los mensajes pendientes en `data/outbox` hasta su envío. Usa una instancia por directorio. El worker combina eventos por sala, admite reentregas y confirma después de escribir. `npm run setup` activa la caducidad de registros incompletos a las 24 horas. Las partidas sin resultado o sin dos equipos de seis no se publican.

El uso se calcula por equipo de vista previa, con dos equipos por partida filtrada. Los empates cuentan como apariciones sin victoria. El Elo es la media de los valores conocidos. El filtro cero incluye Elo desconocido. Los equipos necesitan tres apariciones para mostrarse. El panel solo muestra Showdown y no agrega estadísticas de Smogon.

RoadMap Próximas Versiones
* Integración de sprites y modelado 3D de Pokémon
* Exportación/Importación directa de equipos en formato Pokepaste.
* Sistema de usuarios, coaching y creación de torneos.



---

# 🤖 VGC AI — IA competitiva (planificación `docs/planificación.md`)

La simulación y el entrenamiento local se pueden ejecutar sin Docker (ver `docs/decisiones.md` §0).
Despliegue (local y producción): [`docs/despliegue.md`](docs/despliegue.md) · Decisiones justificadas: [`docs/decisiones.md`](docs/decisiones.md) · Resultados medidos y desviaciones: [`docs/resultados.md`](docs/resultados.md).

## Puesta en marcha

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install --index-url https://download.pytorch.org/whl/cpu torch
pip install -e ".[serve,cluster,dev]" fakeredis pyyaml
npm ci --prefix sim                       # simulador oficial de Pokémon Showdown

python -m vgc_ai.data.etl                 # Fase 1: descarga Smogon -> SQLite, genera pool de equipos
pytest -q                                 # toda la suite (usa el simulador real)
```

| Fase | Comando |
| :--- | :--- |
| 1. Datos / API del meta | `python -m vgc_ai.data.etl` · `uvicorn --factory vgc_ai.data.api:app` |
| 2. Simulación headless | `python scripts/bench_sim.py --games 1000 --procs 2` |
| 3. Agentes baseline | `python -m vgc_ai.agents.bench heuristic random --games 1000` (también `mcts`) |
| 4. Self-play distribuido | `python -m vgc_ai.dist.launcher --workers 1 2` (local) · `deploy/` (Redis Streams, Docker, K8s) |
| 5. Entrenamiento | `python -m vgc_ai.train.run_local --run run1 --workers 2` · evaluar: `python -m vgc_ai.train.evaluate --run run1` |
| 6. Inferencia | `python -m vgc_ai.serve.export_onnx --run run1` · `uvicorn --factory vgc_ai.serve.server:create_app --port 8001` |

Estructura: `sim/` (puente Node↔Showdown), `vgc_ai/{data,sim,agents,dist,train,serve}`, `deploy/` (Docker, Compose, K8s, Prometheus, Grafana), `tests/`.
