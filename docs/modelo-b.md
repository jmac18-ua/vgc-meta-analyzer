# Archivo histórico · Modelo B · Equipos, simulación e IA

> Desde el 17/12/2026 se trabaja con un único agente. Consulta el [plan de trabajo único](tareas-vgc.md) para conocer el estado vigente. Los encargos, límites de edición, solicitudes de coordinación y estados de ejecución que siguen son históricos. Conservamos los procedimientos y resultados como referencia.

## Primer encargo · 09b

1. Revisa `vgc-frontend/src/Assistant.tsx`, `src/assistant.ts`, `sim/validate.js` y `sim/practice.cjs`. Conserva el flujo que permite elegir un equipo de la colección.
2. Importa texto de Showdown y permite editar especie, objeto, habilidad, naturaleza, EVs, IVs, movimientos, nivel y teratipo. Valida con el reglamento seleccionado y relaciona cada error con el miembro y campo afectados.
3. Comprueba que importar, editar, exportar y reimportar conserva el equipo. Incluye una prueba de rechazo de formas repetidas y otra de compatibilidad con los equipos existentes. Guarda versiones propias fuera del historial público.
4. Prueba el envío del equipo validado a una práctica local. Mantén compatible el inicio por índice. Usa pruebas específicas en `tests/ai/` y `node --test tests/practice.test.cjs`. Indica si alguna se omite. Solicita a A la integración de módulos nuevos en el empaquetador.

## Después

- 20, 02b, 10, 11b y 21. Biblioteca, Champions, construcción conversacional, práctica y calculadora. Colabora en 05b y 06a dentro de tu zona.
- 11c, 12, 16 y 22. Modelo, revisión de partidas, evaluación y fiabilidad. Evita iniciar entrenamiento pesado mientras se verifica el panel.
- 13–15. Prepara la asistencia en entornos permitidos. Mantén la elección de jugadas en manos del usuario.

## Registro de entrega

Añade una entrada por tarea con fecha, identificador, archivos, comprobaciones, resultados, limitaciones y peticiones a A. Conserva el documento común y los archivos de A en modo de solo lectura.

### 16/12/2026 · 09b · Editor compartido de equipos

**Archivos**
- `sim/teams.cjs` (nuevo). Importa texto o formato empaquetado de Showdown, normaliza los sets con los nombres oficiales, exporta y valida con el reglamento elegido de `vgc_ai/resources/formats.json`. Cada aviso lleva `member` (índice o `null` si es del equipo), `field` (`species`, `item`, `ability`, `nature`, `evs`, `ivs`, `moves`, `level`, `teraType` o `team`) y, si procede, `index` del movimiento o `stat`. Las reglas de equipo se asignan a los miembros implicados: Species Clause a la especie de cada forma repetida, Item Clause al objeto. Se ejecuta como proceso corto (`--max-old-space-size=160`, ≈100–160 MiB, ≈0,5 s), uno a la vez, para no cargar el Dex en la API.
- `src/ai/teams.ts` (nuevo). Lanza el validador y guarda versiones en `VGC_OWN_TEAMS` (por defecto `data/own-teams.json`, escritura atómica). Rechaza rutas `.db`/`.sqlite` para no tocar el historial público. Hasta 200 equipos y 50 versiones por equipo. Las versiones con errores se guardan como borrador.
- `src/assistant.ts`. Rutas nuevas y ampliación compatible de `POST /api/practice`. `GET /api/reference` y `GET /api/teams-local` no cambian.
- `vgc-frontend/src/assistant/TeamEditor.tsx` y `vgc-frontend/src/assistant/editor.css` (nuevos). Editor con importación, reglamento, especie, objeto, habilidad, naturaleza, nivel, teratipo, cuatro movimientos, EVs con total e IVs. Errores junto al campo (`aria-invalid` y `aria-describedby`) y avisos del equipo arriba. Guardar versión, abrir equipos guardados, exportar y practicar con la versión guardada.
- `vgc-frontend/src/Assistant.tsx`. Se conserva el flujo de propuestas. Añade «Importar o crear un equipo propio» y «Editar este equipo». El editor se oculta durante la práctica y conserva su estado al volver.
- Pruebas: `tests/ai/teams.test.cjs`, `tests/ai/own-teams.test.cjs` (nuevas) y un caso nuevo en `tests/practice.test.cjs`.

**Contrato nuevo (zona B)**

| Ruta | Petición | Respuesta |
|---|---|---|
| `GET /api/own-teams/formats` | — | `[{id:"gen9vgc2024regg",practice:true},…]` |
| `POST /api/own-teams/parse` | `{format, text}` o `{format, packed}` o `{format, team:[sets]}` | `{format, team, text, packed, issues, valid, practice}` |
| `GET /api/own-teams` | — | `[{id, name, format, created, updated, versions, latest:{version, saved, valid}}]` |
| `GET /api/own-teams/:id` | — | `{id, name, format, created, updated, versions:[{version, saved, format, packed, valid, issues}]}` |
| `POST /api/own-teams` | `{id?, name, format, text | team}` | Igual que `parse` más `saved:{id, name, version:{…}}` |
| `POST /api/practice` | Nuevo `{own:{id, version?}}`. `{index}` sigue igual | Misma respuesta de partida. 400 si la versión tiene errores, no es de Reg. G o no tiene seis; 404 si no existe |

Ejemplo de aviso: `{"member":1,"field":"species","message":"You are limited to one of each Pokémon by Species Clause. (You have more than one Ogerpon)"}`. Los mensajes del validador de Showdown llegan en inglés; los de comprobación propia, en español.

**Comprobaciones**
- `node --test tests/ai/teams.test.cjs` · 5/5. Los 200 equipos de `data/pool.json` pasan sin avisos y conservan el empaquetado (compatibilidad). Importar, editar todos los campos, exportar y reimportar da los mismos datos competitivos y el mismo empaquetado. Formas repetidas de Ogerpon rechazadas en la especie de los miembros 1 y 2. Errores asociados a objeto, movimiento con índice, nivel, teratipo, IV por estadística, EVs, habilidad e Item Clause. Reglamento desconocido rechazado y Champions valida con sus propias reglas.
- `node --test tests/ai/own-teams.test.cjs` · 1/1. API transpilada en memoria con el TypeScript instalado (sin escribir en `dist/`) y almacén temporal. Borrador inválido guardado como v1 y rechazado en práctica, v2 válida, lista, detalle, 404/400, persistencia leída por otro almacén, práctica con la versión guardada hasta el turno 1, rechazo de una segunda práctica simultánea y práctica por índice. Si hay menos de 768 MiB libres, las prácticas se omiten con un diagnóstico; en la ejecución registrada no se omitió ninguna.
- `node --test tests/practice.test.cjs` · 2/2. Equipo importado, editado y reimportado jugado en el simulador; un equipo con formas repetidas no llega a la partida.
- `tsc --noEmit` del servidor y de `vgc-frontend/tsconfig.app.json` sin errores. No se ejecutó `npm test`, `npm run build` ni `npm run panel` (exclusivos de A).
- Empaquetado comprobado con una copia de `build-panel.cjs` en una carpeta temporal, con el registro pedido abajo.
- Revisión en navegador con un servidor temporal propio (puerto 3107, solo rutas de B, almacén temporal, lanzado cuando no había otro servidor de A activo y cerrado al terminar). Importar con formas repetidas muestra el aviso de tamaño arriba, Species Clause en la especie de ambos Ogerpon y «Splash» en el movimiento 3. «Editar este equipo» → guardar v1 → «Practicar con esta versión» abre la vista previa; al abandonar se vuelve al editor con su estado. Se corrigió el ancho de EVs y naturaleza. No se revisó el tema oscuro ni pantalla estrecha (06a).

**Limitaciones**
- Sin listas de sugerencias de especies, objetos o movimientos en el cliente: el nombre se valida en el servidor. La biblioteca completa (duplicar, recorrer versiones) es la tarea 20.
- Los índices de movimientos vacíos se compactan al validar.
- Showdown exige IVs de evento en algunas formas (por ejemplo Ogerpon con máscara); el aviso aparece en IVs.
- La práctica sigue limitada a Reg. G y a seis Pokémon. Champions solo valida (02b).

**Peticiones a A**
1. Registrar el componente en `vgc-frontend/build-panel.cjs`. Hasta entonces `npm run panel` fallará al cargar el asistente, porque `Assistant.tsx` ya lo importa:
   ```js
   for (const name of ['Assistant','Showdown','assistant/TeamEditor']) {
   ```
   La clave resultante es `./assistant/TeamEditor`, que coincide con `require("./assistant/TeamEditor")` del módulo transpilado.
2. Añadir los estilos acotados al panel y a Vite:
   ```js
   fs.writeFileSync(path.join(out,'panel.css'),read('src/showdown.css')+'\n'+read('src/assistant/editor.css'));
   ```
   y en `vgc-frontend/src/main.tsx` (o donde se importe `showdown.css`): `import './assistant/editor.css'`.
3. Incluir `tests/ai/teams.test.cjs` y `tests/ai/own-teams.test.cjs` en `npm test` cuando convenga. `.gitignore` ya excluye `/data/`, donde queda `own-teams.json`.
4. En 06a, comprobar que practicar con un equipo propio no altera el historial público.

### 16/12/2026 · 20 · Biblioteca de equipos propios

**Archivos**
- `src/ai/teams.ts`. `TeamStore.duplicate(id, version?)` crea un equipo «Copia de …» a partir de la última versión o de una concreta. La copia conserva el reglamento y el estado de validación.
- `src/assistant.ts`. Nueva ruta `POST /api/own-teams/:id/duplicate` con `{version?}`. Devuelve `{id, name, version:{version, saved, format, packed, valid, issues}}`. Responde 400 si la versión no es entera o no existe, o si el equipo no existe.
- `vgc-frontend/src/assistant/TeamLibrary.tsx` (nuevo). La pantalla «Mis equipos» muestra el reglamento, el número de versiones, la fecha y el estado de cada equipo. Permite abrir la última versión o una concreta en el editor, duplicar, crear un equipo nuevo y practicar con la última versión válida de Reg. G. Cada versión muestra sus especies.
- `vgc-frontend/src/assistant/TeamEditor.tsx`. `Draft.own` abre una versión guardada. Si se abre una versión anterior, avisa de que al guardar se crea una versión nueva. El botón de cierre vuelve a la pantalla anterior.
- `vgc-frontend/src/Assistant.tsx`. Nuevo enlace «Mis equipos guardados →». La biblioteca se oculta durante la práctica y vuelve a mostrarse al terminar.
- `vgc-frontend/src/assistant/editor.css`. Estilos de lista y versiones acotados a `.vgc-editor`.
- `tests/ai/library.test.cjs` (nuevo).

**Comprobaciones**
- `node --test tests/ai/library.test.cjs` · 2/2. Comprueba las versiones 1–3 con un borrador inválido y la recuperación desde otro almacén sobre el mismo archivo, como tras un reinicio. Verifica el duplicado de la última versión y de la v1 sin cambiar el original, los errores por versión o equipo inexistentes y el recorte a 50 versiones sin reutilizar números ni dejar temporales. También cubre la ruta HTTP de duplicado.
- Ejecución conjunta de `tests/ai/*.test.cjs` y `tests/practice.test.cjs` con `--test-concurrency=1`: 10/10, sin omisiones.
- `tsc --noEmit` del servidor y del frontend sin errores.
- Revisión en el navegador con el servidor temporal, cuando no había ningún servidor de A activo: el listado y el duplicado aparecen al momento, el listado de versiones muestra las especies y «Abrir esta versión» carga los seis miembros en el editor con «Guardar nueva versión».

**Limitaciones**
- No se pueden borrar ni renombrar equipos fuera del editor. Borrar no formaba parte del criterio y se dejó fuera por ser irreversible.
- La práctica desde la biblioteca vuelve a validar en el simulador. La disponibilidad del botón depende del estado guardado y del reglamento; el límite de seis Pokémon lo comprueba el servidor.

**Peticiones a A** (sustituyen al punto 1 de 09b)
1. En `vgc-frontend/build-panel.cjs`:
   ```js
   for (const name of ['Assistant','Showdown','assistant/TeamEditor','assistant/TeamLibrary']) {
   ```
   Se comprobó con una copia del empaquetador en una carpeta temporal, que generó un `panel.js` de 609 KiB.
2. Los estilos siguen en un único archivo, `src/assistant/editor.css`, como se indica en 09b.
3. Al integrar, añadir `tests/ai/library.test.cjs` junto a las otras dos pruebas de `tests/ai/`.

## Pendientes prioritarios de B

- **M-D**: construir, practicar y su colección en cuanto haya estadísticas de uso de Smogon (`data/smogon/gen9championsvgc2026regmd-*.json`). El simulador ya lo admite (02c).
- **Entrenamiento de Champions (M-C)**: primero la prueba pequeña descrita en «Formato de partidas reales y diseño del entrenamiento». Antes de cualquier entrenamiento largo hay que informar al usuario de recursos, duración y metodología.
- **Asistente en directo**: leer las hojas abiertas (`|showteam|`) del rival, predecir sus conjuntos y explicar con la calculadora (14 en directo).
- **Constructor**: consultar las estadísticas reales del meta, proponer fuera de la colección y analizar debilidades. También evaluar un modelo de lenguaje sobre las herramientas del proyecto.

## Peticiones abiertas a A (resumen al 17/12/2026)

Recoge las de cada entrega. Si alguna ya está hecha, basta con tacharla aquí.

1. Añadir `'assistant/DamageCalc','assistant/TeamChat','assistant/PracticeReview','assistant/Copilot','assistant/LivePanel'` a la lista de módulos de `vgc-frontend/build-panel.cjs`, que ya tiene `'Assistant','Analysis','Showdown','assistant/TeamEditor','assistant/TeamLibrary'`. Sin ellas, `npm run panel` no carga el asistente porque `Assistant.tsx` ya las importa.
2. No hace falta tocar `npm test`: su patrón `tests/ai/*.test.cjs` ya recoge `calc`, `builder`, `practice-session`, `review`, `neural`, `copilot` y `live`. Los ayudantes de `tests/ai/helpers/` no son pruebas. Todas las de B juntas dan 47 pasadas y 7 omitidas de 54 con `node --test --test-concurrency=1 tests/ai/*.test.cjs tests/practice.test.cjs`. Las 7 omitidas son opcionales: el modelo real (`VGC_TEST_NEURAL=1`) arranca Python o WSL, y el servidor privado de Showdown (`VGC_TEST_SHOWDOWN=1`) usa unos 150 MB y los puertos 8130–8132. Python: 62/62. Las pruebas HTTP de práctica se omiten con un aviso si hay menos de 900 MiB libres. Las peticiones «añadir … a `npm test`» de las entregas 10, 11b, 12 y 21 quedan cubiertas por este punto.
3. Incluir en el control de versiones `vgc_ai/resources/dex-gen9championsvgc2026regma.json`, `dex-gen9championsvgc2026regmc.json`, `dex-gen9championsvgc2026regmd.json` y `data/pools/gen9championsvgc2026regmc.json`. Marcar 02c como hecha en la lista común.
4. En 06a, comprobar:
   - el selector de reglamento y una práctica de M-A;
   - que recargar la pestaña recupera la práctica (ya no la abandona);
   - una revisión posterior con su línea alternativa (12);
   - el selector «Red neuronal» (11c), teniendo en cuenta el consumo de WSL que se describe en 11c;
   - el copiloto de la práctica y el panel «Copiloto en partidas reales» (13–15).
5. Opcional: reflejar en `revision-arquitectura.md` el estado de A7, A8, A11 y A12 y el hallazgo de `-copyboost` (detalle en 22).
6. CI y Docker: antes de las pruebas, `node sim/install-showdown.cjs master-71f3f31` (descarga con su sha256, `npm ci` de 135 MB y `node build` de unos 11 s). Sin ella, las pruebas de M-C se omiten solas. `sim/vendor/` ya se ignora con su propio `.gitignore`, sin tocar el de la raíz.
7. Opcional: documentar en el README el conector del copiloto y su regla de uso (detalle en 13–15).
8. Exportar las partidas públicas en el formato `vgc-replay/1` (detalle en «Formato de partidas reales»). Avisar a B cuando haya instantáneas de uso de M-D.

### 16/12/2026 · 02b · Champions Reg. M-A para construir y practicar

Decisión del usuario: habilitar M-A con el simulador instalado, conservar Reg. G, separar datos y modelos por reglamento, preparar la ampliación a M-C y M-D, no entrenar modelos todavía y dejar como prioridad la actualización del simulador (02c).

**Arquitectura por reglamento**
- `vgc_ai/resources/formats.json` es el registro único, compartido con Python. Cada reglamento declara `label`, `ai` (modelo neuronal), `build`, `practice`, `pool`, `stats`, `mechanics` (`tera`, `mega`, `statPoints`, `teamSize`) y `pending`. Reg. G no cambia de valores (`ai: true`, `data/pool.json`). M-A: `ai: false`, `data/pools/gen9championsvgc2026regma.json`, estadísticas de 2026-06 con corte 1760. M-C y M-D: `build: false` con el motivo pendiente. A solo lee `default`, `showdownUrl` y `rooms`, que se conservan.
- Python. `config.rule`, `config.mechanics`, `config.require_build` (construcción, independiente de `require_ai`) y `config.pool_path` (`VGC_POOL` solo sustituye la colección por defecto). `dex.load(fmt)` lee `dex-<formato>.json`, y todas las llamadas del mismo reglamento comparten el mismo objeto. `dex.json` es idéntico byte a byte. `SetSampler` omite el teratipo y usa un reparto de 66 puntos si faltan spreads. También convierte cada forma Mega de las estadísticas en su especie base con la megapiedra. `PokemonSet.pack` no escribe teratipo si no hay. El ETL exporta a la colección de cada reglamento.
- Node. `sim/build_dex.js <formato>` genera el Pokédex del mod; la salida sin argumento no cambia. `sim/validate.js` resuelve especies con el Dex del reglamento. `sim/teams.cjs` aplica las mecánicas: descarta el teratipo, limita los puntos a 0–32 y comprueba las reglas de Showdown (66 en total, IVs a 31). Devuelve `mechanics` y rechaza los reglamentos pendientes con su motivo. `sim/practice.cjs` recibe `format`, valida con ese reglamento, ofrece megaevolución al jugador y a la IA (una por turno) y añade `format` a la respuesta.
- API. Nuevo `src/ai/formats.ts`. `GET /api/teams-local` sin parámetro responde exactamente igual (Reg. G). Con `?format=<id>` devuelve la colección de ese reglamento, con 400 si es desconocido y 503 si no hay colección. `POST /api/practice` acepta `{index, format}`, y `{own}` usa el reglamento guardado y su tamaño de equipo. `GET /api/own-teams/formats` añade `label`, `build`, `ai`, `mechanics`, `teams` y `pending`; `practice` exige colección disponible.
- Interfaz. Selector de reglamento en las propuestas, sin teratipo en Champions y práctica con el reglamento elegido. El editor oculta el teratipo y los IVs en Champions, muestra «Puntos de estadística · x/66» y desactiva los reglamentos pendientes con su motivo. La biblioteca habilita la práctica según la lista de reglamentos. No hay módulos de React nuevos.

**Datos**
- Estadísticas de Smogon `gen9championsvgc2026regma-1760` de 2026-06, con 1.479.658 partidas, en `data/smogon/`. Se cargaron como snapshot 6 de `data/vgc.db` junto al de Reg. G, sin modificarlo. Copia previa en `data/backups/vgc.pre-02b.db`, con integridad correcta.
- `python -m vgc_ai.data.etl --format gen9championsvgc2026regma --cutoff 1760 --month 2026-06 --file data/smogon/gen9championsvgc2026regma-1760-2026-06.json` generó 200 equipos en unos 6 s: 46 especies, cinco estilos y megapiedras. Todos son válidos en Showdown.

**Comprobaciones**
- `node --test tests/ai/champions.test.cjs` · 5/5:
  - registro y Reg. G intacto;
  - 200 equipos válidos con Species Clause, sin teratipo, ≤32 por estadística y ≤66 en total;
  - el editor marca exceso de puntos por estadística y total, IVs, formas repetidas de Charizard, reexportación idéntica y rechazo de M-C con su motivo;
  - dos partidas completas de M-A, una con megaevolución registrada, y una de Reg. G sin megas; equipo de Reg. G rechazado en M-A;
  - API: lista, `teams-local` por defecto idéntico al archivo, M-A, 400/503, práctica de M-A con equipo propio y por índice hasta el turno 1.
- Ejecución conjunta de `tests/ai/*.test.cjs` y `tests/practice.test.cjs`: 15/15, sin omisiones.
- Python con WSL: `tests/test_data.py`, `test_p0.py` y el nuevo `test_champions.py`, 14/14; `test_sim.py` y `test_serve.py`, 22/22. No se ejecutó `test_train.py`, que entrena. Ninguna prueba se omitió y WSL se detuvo al terminar.
- `tsc --noEmit` del servidor y del frontend sin errores.
- Navegador con el servidor temporal: selector «Champions Reg. M-A», propuestas sin teratipo y editor con la nota de reglas, puntos 66/66 y sin IVs ni teratipo. No se lanzó una práctica desde la interfaz porque quedaban menos de 768 MiB libres; la API la cubre.

**Limitaciones**
- La IA rival de M-A es la de reglas. No hay modelo neuronal ni entrenamiento para Champions (`ai: false`), y el vocabulario del modelo de Reg. G no cambia.
- Algunos mensajes del validador siguen en inglés. Las propuestas muestran los objetos con su identificador, igual que en Reg. G.
- Para M-C y M-D, ver 02c.

**Peticiones a A**
1. Añadir `tests/ai/champions.test.cjs` a `npm test` y `tests/test_champions.py` a la suite de Python en 05b.
2. Incorporar a Git `vgc_ai/resources/dex-gen9championsvgc2026regma.json`. Si el clon limpio debe generar la colección de M-A sin conexión, conservar fuera de Git, o documentar cómo descargar, el archivo de `data/smogon/`.
3. Registrar 02c en la lista común como tarea prioritaria de B y marcar 02b para M-A si los criterios te parecen cumplidos.
4. En 06a, comprobar el selector de reglamento y una práctica de M-A en el panel integrado. No hay módulos nuevos que registrar.

### 16/12/2026 · 21 · Calculadora de daño

Se adelantó a 10 porque la construcción en conversación reutiliza el cálculo para explicar el daño.

**Archivos**
- `sim/calc.cjs` (nuevo). Monta un combate de dobles del reglamento con atacante y defensor, deja el campo neutro (sin Intimidación ni climas de entrada) y llama a `battle.actions.getDamage` con las 16 tiradas fijadas, con y sin crítico. Aplica modificadores (−6 a +6), estado, PS actuales, megaevolución (rechazada si el objeto no lo permite), teracristal (rechazado en Champions), clima, campo, área contra dos objetivos, Refuerzo, Reflejo, Pantalla de luz, Velo aurora y Compañerismo. Devuelve tiradas, críticos, porcentaje, PS, probabilidad exacta de derrotar en 1–4 golpes, estadísticas, clima y campo efectivos (por ejemplo, la Sequía de Mega-Charizard Y) y supuestos en español.
- `src/ai/teams.ts`. `simTool(script, input)` generaliza el proceso corto (uno a la vez, 160 MiB, 256 MiB libres). `teamTool` y el nuevo `calcTool` lo usan.
- `src/assistant.ts`. `POST /api/calc` con `{format, attacker:{text|set|packed, boosts, status, tera, mega}, defender:{…, hp}, move, field}`, límite de 16 KB y 400 si los datos no son válidos.
- `vgc-frontend/src/assistant/DamageCalc.tsx` (nuevo). Reglamento, sets pegados, movimiento tomado del set, modificadores relevantes, estado, PS, Tera o Mega según el reglamento, clima, campo y protecciones. Muestra el rango en PS y %, la probabilidad de derrota, el crítico y, en un desplegable, las tiradas, estadísticas y supuestos. Acepta un `preset` para abrirse desde otras pantallas.
- `vgc-frontend/src/Assistant.tsx`. Enlace «Calculadora de daño →» con el reglamento elegido. `editor.css`: casillas y resultado.
- `tests/ai/calc.test.cjs` (nuevo).

**Comprobaciones**
- `node --test tests/ai/calc.test.cjs` · 3/3. El daño de turnos reales del simulador con 12 semillas cae siempre en las tiradas normales o críticas: Moonblast a un objetivo, Dazzling Gleam en área contra dos y Heat Wave de Mega-Charizard Y en M-A. Se descuentan los fallos de precisión, el daño residual de quemaduras y el tope de PS al debilitar. También se comprueban modificadores, Pantalla de luz en dobles, Tera del mismo tipo, PS parciales, inmunidad, lluvia, Sequía de la mega, rechazos (Tera en Champions, M-C pendiente, movimiento o modificador inválido) y la ruta HTTP.
- `tsc --noEmit` del servidor y del frontend sin errores.

**Limitaciones**
- Solo un atacante contra un defensor, sin el aliado salvo Compañerismo y Refuerzo. Sin daño fijo de varios golpes por separado: los multigolpe siguen lo que devuelve `getDamage` por impacto.
- Los sets desconocidos del rival se tienen que pegar. 10 y 14 los tomarán de las estadísticas.

**Peticiones a A**
1. Registrar el componente en `vgc-frontend/build-panel.cjs`:
   ```js
   for (const name of ['Assistant','Analysis','Showdown','assistant/TeamEditor','assistant/TeamLibrary','assistant/DamageCalc']) {
   ```
   Hasta entonces `npm run panel` no carga el asistente, porque `Assistant.tsx` ya lo importa.
2. Añadir `tests/ai/calc.test.cjs` a `npm test`.

### 16/12/2026 · 10 · Construcción en conversación

**Archivos**
- `sim/builder.cjs` (nuevo). Interpreta peticiones en español y conserva el estado entre mensajes. Ese estado incluye el equipo, los fijados, el estilo, las amenazas, las exclusiones, los rechazados y la preferencia de velocidad.
  - Peticiones que entiende:
    - mantener («mantén estos dos», «mantén Charizard»; «estos» son los miembros marcados);
    - excluir («sin X», «quita X»);
    - amenazas («contra lluvia/sol/arena/nieve/espacio raro/viento afín/una especie»);
    - estilo («equipo de sol», «estilo espacio raro»);
    - velocidad («más rápido» o «más lento»);
    - reinicio («olvida las restricciones»).
  - Con un equipo completo cambia los dos miembros no fijados que peor cubren la amenaza y no vuelve a meterlos. Con un equipo parcial o vacío lo completa.
  - Elige candidatos de la colección del reglamento por sinergia (apariciones conjuntas), cruce con la amenaza (resistencias, presión ofensiva, cambio de clima, control y prioridad) y encaje con el estilo. Penaliza acumular la misma debilidad. Comprueba la legalidad conjunta de cada incorporación con el validador: restringidos, cláusulas de especie y de objeto, y eventos.
  - Devuelve dos alternativas distintas, cada una con lo que entra y lo que sale, la puntuación de cruce antes y después, y explicaciones:
    - sinergia: el papel de cada añadido y las resistencias del equipo frente a los tipos de la amenaza;
    - velocidad: velocidades a nivel 50, control, prioridad y si el equipo supera al más rápido de la amenaza;
    - daño: cálculos de la 21 en ambos sentidos con el clima de la amenaza y megaevolución si el set la permite.
  - Limpia el estado recibido del cliente, rechaza equipos ilegales o ilegibles y reglamentos pendientes, y avisa si los seis miembros están fijados.
- `src/ai/teams.ts`. `buildTool`, sobre el mismo proceso corto que la 21.
- `src/assistant.ts`. `POST /api/build` con `{format, state, message, selected}`, límite de 32 KB y petición de hasta 500 caracteres.
- `vgc-frontend/src/assistant/TeamChat.tsx` (nuevo). La conversación:
  - equipo actual en chips: pulsar marca «estos» y la doble pulsación fija o suelta;
  - las restricciones vigentes y dos tarjetas con «Por qué», el texto para Showdown y los botones Aceptar, Rechazar y Editar;
  - Deshacer (historial de 30 pasos), Empezar de cero, Abrir en el editor y ejemplos.
  - Rechazar añade los nuevos miembros a «evitar»; aceptar sustituye el equipo actual. Después de aceptar, la tarjeta queda marcada y sin botones.
- `vgc-frontend/src/Assistant.tsx`. «Construir conversando →» y «Mejorar conversando» en cada propuesta, que parte de ese equipo. «Editar» abre el editor de la 09b.
- `editor.css`: estilos de la conversación. También se corrige la alineación de las casillas de la 21.
- `tests/ai/builder.test.cjs` (nuevo).

**Comprobaciones**
- `node --test tests/ai/builder.test.cjs` · 5/5:
  - la petición de referencia «mantén estos dos y mejora el cruce contra lluvia» devuelve dos alternativas legales en Reg. G que conservan los dos marcados y cambian dos miembros sin devolverlos; la puntuación contra lluvia mejora y hay explicaciones de sinergia, velocidad y daño;
  - las restricciones se acumulan entre mensajes y se respetan exclusiones y rechazos;
  - en M-A, sol con Charizard fijado da alternativas legales, sin Tera y con un miembro de sol;
  - los errores se entienden;
  - la ruta HTTP funciona.
- Todas las pruebas de B juntas (`tests/ai/*.test.cjs` y `tests/practice.test.cjs`) · 23/23. `tsc --noEmit` del servidor y del frontend sin errores.
- Navegador, con el servidor temporal de solo rutas de B en 127.0.0.1 y ya cerrado:
  - petición de referencia con dos chips marcados;
  - aceptar y deshacer (vuelve al equipo y a las restricciones anteriores);
  - M-A sol con Charizard, rechazar la primera y pedir «otra propuesta contra espacio raro»: conserva Charizard y el estilo y evita a Torkoal;
  - la calculadora de la 21: Moonblast de Flutter Mane a Amoonguss, 65–77 PS.
- Unos 1 s y menos de 90 MiB por petición en el proceso corto.

**Limitaciones**
- El lenguaje se interpreta con reglas y no con un modelo. Una petición sin nada reconocible propone mejoras con las restricciones vigentes y lo dice («No identifiqué cambios concretos…»). Una especie que no está en la colección del reglamento no se puede fijar por nombre.
- Los sets propuestos son los de la colección, no se optimizan. M-A tiene pocos equipos de sol y de lluvia, así que el encaje con el estilo depende sobre todo de habilidades y tipos.
- La conversación vive en la página: se pierde al recargar, salvo si el equipo se guarda con «Editar».

**Peticiones a A** (sustituyen la lista de la 21)
1. Registrar en `vgc-frontend/build-panel.cjs` los dos componentes nuevos:
   ```js
   for (const name of ['Assistant','Analysis','Showdown','assistant/TeamEditor','assistant/TeamLibrary','assistant/DamageCalc','assistant/TeamChat']) {
   ```
   Hasta entonces `npm run panel` no carga el asistente.
2. Añadir `tests/ai/calc.test.cjs` y `tests/ai/builder.test.cjs` a `npm test`.

### 16/12/2026 · 11b · Mejorar la práctica

**Archivos**
- `sim/practice.cjs`:
  - **Paso de acción (`step`).** Avanza con cada acción aceptada. Una acción que llega con un paso antiguo (un reenvío tras perder la respuesta) no se aplica otra vez: devuelve el estado actual con `stale`.
  - **Consulta sin avanzar (`peek`)** para recuperar la partida.
  - **Información visible.** El rival se describe con lo que publica Showdown:
    - en la vista previa, las líneas `|poke|` del canal del jugador (formas ocultas como `Urshifu-*`; antes se enviaba el nombre real);
    - en combate, el porcentaje compartido de `getHealth().shared` (con el redondeo de Champions) y el disfraz de Ilusión.
    - El registro sigue saliendo del canal del jugador.
  - Rechaza acciones en partidas terminadas.
- `src/assistant.ts`:
  - **Recuperación.** `{session, resume}` recupera la partida.
  - **Revancha.** `{session, rematch}` repite el mismo equipo contra el mismo rival. Funciona durante la partida, al terminar, al abandonar y después de caducar o de un cierre; los equipos se guardan en el servidor y nunca los envía el cliente.
  - **Sustitución.** Una práctica nueva sustituye a la activa solo si la pide quien tiene su sesión; sin la sesión sigue devolviendo 409.
  - **Caducidad.** Configurable con `VGC_PRACTICE_IDLE_MS` (10 min por defecto).
  - **Cierre del simulador.** Si el proceso de práctica se cierra, la sesión se invalida.
  - Las respuestas 410 explican el motivo (inactividad, cierre del simulador, abandono o fin) e indican si se puede pedir la revancha. `stop` sin partida activa responde `{ended:true}`.
- `vgc-frontend/src/Assistant.tsx`:
  - Guarda la sesión en `localStorage` y la recupera al cargar. Ya no abandona la partida al cerrar o recargar la página: la partida caduca sola.
  - Envía `step` con cada acción y, si se pierde la conexión, conserva la partida y explica que se puede reintentar sin duplicar.
  - Ofrece «Revancha con el mismo equipo» al terminar la partida, después de abandonarla o cuando caduca.
  - Conserva la selección si la acción fue rechazada.
- `editor.css`: clase de acciones compartida. La de la biblioteca sigue como estaba.
- `tests/ai/practice-session.test.cjs` (nuevo).

**Comprobaciones**
- `node --test tests/ai/practice-session.test.cjs` · 4/4:
  - **Acciones inválidas** (longitud, rango, duplicados, tipos, texto y combinación que rechaza el simulador): no cambian ni el paso ni el turno, y después se puede jugar. El reenvío y la consulta no avanzan.
  - **Información visible:**
    - el rival no revela objetos, habilidades, movimientos no usados ni EVs;
    - en la vista previa solo aparecen las especies públicas;
    - en combate solo aparecen los dos activos con vida en %;
    - Zoroark-Hisui se muestra con su disfraz.
  - **HTTP:** recuperación, reintento sin duplicar, 410 con otra sesión, 409 sin sesión, revancha a mitad de partida (mismo equipo y rival; la sesión anterior deja de valer), abandono, 410 con `rematch` y revancha posterior.
  - **Caducidad y cierre:** con 400 ms de inactividad se cierra el proceso; un cierre forzado del simulador devuelve 410 con el motivo, y después se puede practicar de nuevo.
- Todas las pruebas de B juntas · 27/27. `tsc --noEmit` del servidor y del frontend sin errores.
- Navegador, con el servidor temporal de B ya cerrado:
  - recargar en la vista previa y a mitad de combate recupera la misma partida, con el mismo turno y registro;
  - abandonar muestra «Revancha con el mismo equipo»;
  - la revancha empieza contra el mismo rival;
  - al abandonar se borra la sesión guardada.
- No quedan procesos de práctica abiertos.

**Limitaciones**
- Una sola práctica por servidor, como antes. La recuperación funciona en el mismo navegador mientras la partida no caduque.
- Si el servidor se reinicia, la partida se pierde y la revancha deja de estar disponible.

**Peticiones a A**
1. Añadir `tests/ai/practice-session.test.cjs` a `npm test`.
2. En la verificación del panel (06a), tener en cuenta que cerrar o recargar la pestaña ya no abandona la práctica. Se recupera al volver y caduca a los 10 minutos.

### 17/12/2026 · 12 · Revisión posterior de prácticas

**Archivos**
- `sim/practice.cjs`:
  - **Clase `Game`.** Registra la semilla y los comandos de los dos lados en el orden aplicado (`record()`). `Game.replay(teams, record, stop)` reproduce exactamente la partida hasta antes de la decisión `stop` del jugador (0 = vista previa).
  - En las opciones del jugador, el rival aparece con su disfraz de Ilusión.
  - El relato de la partida añade la teracristalización y los turnos perdidos (`|cant|`: retroceso, sueño, parálisis, Mofa…).
- `sim/review.cjs` (nuevo):
  - **`timeline`.** Una entrada por decisión con lo que el jugador veía y lo que eligió.
  - **`analyze`.** Señala errores con lo que se sabía en ese momento: Fake Out fuera del primer turno, protegerse dos veces seguidas, atacar a un objetivo inmune, dañar al aliado y alternativas con mucho más daño esperado. Para el rival supone el set más habitual de la colección o, si no aparece, uno neutro, y lo declara.
  - **`branch`.** Repite el turno con la misma semilla y otra elección. El rival repite su acción original si sigue siendo legal o decide la IA por reglas, y se indica cuál de los dos jugó.
- `src/ai/reviews.ts` (nuevo):
  - Almacén en `data/practice-reviews.json`, ignorado por Git. Guarda las 30 prácticas más recientes con escritura atómica.
  - `reviewTool` ejecuta las consultas en un proceso corto.
- `src/assistant.ts`:
  - Guarda la práctica al terminar, abandonar, caducar o cerrarse el simulador, si tiene al menos un turno.
  - Rutas `GET /api/reviews`, `GET /api/reviews/:id`, `POST /api/reviews/:id/analyze`, `POST /api/reviews/:id/branch` y `DELETE /api/reviews/:id`.
  - El registro y los equipos no salen del servidor.
- `vgc-frontend/src/assistant/PracticeReview.tsx` (nuevo):
  - Lista de prácticas y pasos de cada una.
  - Para cada paso: lo que veías, qué pasó, «Analizar esta decisión» y «Probar otra línea».
  - La línea alternativa se compara con la original y se puede continuar turno a turno.
- `Assistant.tsx`: «Revisar esta partida», «Revisar la partida» y «Revisar prácticas →».
- `editor.css`: estilos `.vgc-review`.
- `sim/builder.cjs`: exporta `loadPool` e `index`, que usan los sets supuestos.
- `tests/ai/review.test.cjs` (nuevo).

**Comprobaciones**
- `node --test tests/ai/review.test.cjs` · 5/5:
  - reproducción exacta de 5 partidas aleatorias de Reg. G y 5 de M-A;
  - línea temporal sin información oculta;
  - **aceptación de 12:** repetir un turno con la elección original da exactamente el mismo registro y estado, otra elección cambia la partida, y el archivo guardado conserva el mismo hash;
  - análisis: error seguro, supuestos declarados y daño de las alternativas;
  - API completa (guardado, lista sin registro, detalle, análisis, rama, borrado y 404).
- Tiempos: línea temporal 58 ms, análisis 226 ms, rama 68 ms.
- Navegador, con el servidor temporal ya cerrado y sin errores de consola:
  - lista, detalle y análisis con supuestos;
  - Fake Out sobre Calyrex en lugar de Drain Punch muestra «Calyrex no se mueve (retrocede)» y cómo queda la vida de cada uno;
  - «Jugar el siguiente turno» continúa la línea.

**Limitaciones**
- El análisis no conoce la acción real del rival ni sus sets: usa supuestos y los declara. El daño esperado no es una probabilidad de ganar.
- En la rama, la IA por reglas sustituye al rival si su acción original ya no es legal. En las prácticas contra la red neuronal, la rama también usa la IA por reglas.

**Peticiones a A**
1. Añadir `'assistant/PracticeReview'` a la lista de `build-panel.cjs` (resumen abajo).
2. En 06a, revisar una práctica guardada y probar una línea alternativa.

### 17/12/2026 · 22 · Fiabilidad del seguimiento de estado

**Método.** `vgc_ai/sim/verify.py` (nuevo) juega partidas con el puente y, tras cada decisión, compara el tracker de cada jugador con el estado interno de Showdown, que devuelve la nueva orden de diagnóstico `truth` de `sim/bridge.js`. Compara:
- especie y forma de los activos;
- PS: exactos los propios, el porcentaje público los del rival;
- estado, cambios de características y teracristal;
- clima, campo, Espacio Raro y condiciones de lado.

Lo del rival se compara con lo que el jugador puede ver; el disfraz de Ilusión incluido. Antes de usarlo se comprobó que detecta fallos inyectados de forma, PS, cambios, clima y lado.

**Resultados (Reg. G)**

| Ejecución | Partidas | Comprobaciones | Discrepancias | Rechazos |
| :--- | ---: | ---: | :--- | ---: |
| aleatorio, semilla 1 | 40 | 542 | 0 | 0 |
| heurístico, semilla 2 | 200 | 1.547 | 0 | 0 |
| aleatorio, semilla 3 | 400 | 5.478 | **48 → 0** tras la corrección | 0 |

**Hallazgo nuevo (R, corregido).** *Psych Up* envía `-copyboost` y el tracker no lo procesaba: copiaba mal los cambios de características. Tampoco procesaba `-swapboost` (Heart, Power y Guard Swap), `-invertboost` (Topsy-Turvy) ni `-clearpositiveboost` (Spectral Thief). Se añadieron los cuatro a `vgc_ai/sim/tracker.py`, con una prueba unitaria. run1 y run2 se entrenaron sin esta corrección; afecta a pocos sets del pool.

**Estado de los hallazgos de `revision-arquitectura.md`**

| ID | Estado | Cubierto por |
| :--- | :--- | :--- |
| C2 formas del rival | Corregido; 0 duplicados y 0 discrepancias de forma en 640 partidas | `test_opponent_*`, `test_tracker_matches_simulator_state` |
| A1 *Commander* · A2 *Ally Switch* · A3 · A4 | Corregidos | una prueba por caso en `tests/test_sim.py` |
| A20 rechazos | 0 en 640 partidas. Queda el caso legítimo de *Imprison*, que la petición no avisa | `test_rejected_choice_does_not_cascade` |
| A5 volátiles | **Abierto.** En 400 partidas aleatorias, sin modelar: Mofa 375, Otra Vez 145, Drenadoras 81, Canto Mortal 63, Anulación 28, Sustituto 8. Tampoco cuenta los turnos de clima y campo | recuento de `verify.py` |
| A7 versión de observación | **Corregido hacia delante** (ver 11c). Los checkpoints antiguos no guardan su vocabulario; para run1 y run2 se comprobó que `dex.json` (24/11) es anterior a los dos entrenamientos y que los embeddings coinciden | `compat.verify`, `tests/test_serve.py` |
| A8 reanudación | **Abierto** (confirmado leyendo `ppo.py:169` y `run_local.py:47`). Solo se guardan los pesos y los pasos: al reanudar se pierden Adam, el Elo y las ventanas de winrate. No se corrige sin entrenar | — |
| A11 rechazo en sesión o bot | **Corregido.** `Session` devuelve `rejected`, con la sugerencia rehecha si llega una petición nueva; el bot responde con ella o con `default`; métrica `vgc_rejected_choices_total` | `test_session_reports_rejected_choice` (Imprison real) |
| A12 fallo de la BD en el servidor | **Corregido.** El servidor sigue sin inferencia rival, pero registra el motivo y lo publica en `/health` (`opponent_inference_error`) | sin prueba automática |
| `Bridge.recv` sin límite de tiempo | Abierto | — |

**Archivos.** `vgc_ai/sim/verify.py` (nuevo), `vgc_ai/sim/tracker.py`, `sim/bridge.js` (orden `truth`), `vgc_ai/serve/session.py`, `server.py`, `showdown_bot.py`, `metrics.py`, `tests/test_sim.py` (+2) y `tests/test_serve.py` (+1).

**Comprobaciones.** Pruebas Python 54/54 antes de 11c (ver el total final en 11c).

**Limitaciones.** M-A no se puede contrastar todavía: el puente solo acepta reglamentos con IA y Champions redondea los PS de otra forma.

**Petición a A.** Si lo ve útil, reflejar en `revision-arquitectura.md` el estado de A7, A8, A11, A12 y el hallazgo de `-copyboost`. El detalle queda aquí.

### 17/12/2026 · 11c · Rival neuronal de Reg. G en la práctica

**Modelo.** Se reexportaron los checkpoints v252 de run2 y run1 a `models/gen9vgc2024regg/run2-v252` y `run1-v252` (locales, no versionados) con `manifest.json`. El manifiesto recoge:
- reglamento y checkpoint de origen;
- huella de la observación: tamaño, vocabularios y hash del orden de ids;
- hash de `dex.json` y de cada grafo;
- salidas de referencia y paridad con PyTorch.

| Modelo | g1.onnx (sha256) | Checkpoint (sha256) | Paridad PyTorch–ONNX |
| :--- | :--- | :--- | :--- |
| run2 v252 (servido) | `73418fd665cd5198…` | `70520a0568d6455a…` | 3,8·10⁻⁶ |
| run1 v252 (modelo anterior) | `32c623f04eb7becb…` | `98c1e8aa577cf3b5…` | 6,7·10⁻⁶ |

Huella del vocabulario `35529b55…` y `dex.json` `4998388d…` en los dos. `models/latest`, exportado el 25/11 sin reglamento, ahora se rechaza: «falta manifest.json».

**Compatibilidad antes de cargar** (`vgc_ai/serve/compat.py`, nuevo). `OnnxPolicy` exige que pasen estas comprobaciones antes de crear la sesión de ONNX Runtime:
- manifiesto, esquema y reglamento con IA;
- configuración (`VGC_FORMAT`) y hash de cada grafo;
- tamaño de la observación y número de acciones;
- orden del vocabulario;
- entrada del grafo;
- salidas de referencia con |Δ| < 10⁻³.

La exportación aborta si los embeddings del checkpoint no coinciden con el vocabulario. Los checkpoints nuevos guardan la huella en `meta.observation` (`ppo.py`, `run_local.py`, `run_learner.py`), lo que corrige A7 hacia delante. No se ha entrenado nada.

**Rival en la práctica**
- `vgc_ai/serve/rival.py` (nuevo). Proceso por partida que habla JSON por stdio. Reutiliza el tracker, la codificación y la política del entrenamiento y juega la acción más probable. `--check` devuelve el informe de compatibilidad.
- `sim/neural.cjs` (nuevo). Lanza ese proceso con el primer intérprete disponible:
  1. `VGC_NEURAL_CMD`;
  2. un Python local con numpy y onnxruntime;
  3. en Windows, el de WSL con el `.venv` del proyecto.
- `sim/practice.cjs`:
  - con `rivalView`, guarda solo lo que ve el rival: su canal y sus peticiones;
  - `playAsync` juega contra el agente;
  - si el agente falla, no responde en 8 s o Showdown rechaza su jugada, ese turno decide la IA por reglas y se cuenta;
  - el registro guarda qué agente jugó, y la revisión de 12 funciona igual.
- `src/assistant.ts`:
  - `GET /api/practice/agents?format=` comprueba el modelo (en caché 10 min);
  - `POST /api/practice` acepta `rival: 'heuristic' | 'neural'`;
  - la red solo se admite en Reg. G y si pasa la comprobación;
  - la revancha conserva el rival;
  - la memoria exigida depende del intérprete (ver limitaciones);
  - margen de 100 s para arrancar el rival y de 30 s por turno.
- `Assistant.tsx`:
  - selector «IA por reglas (predeterminado)» o «Red neuronal». La comprobación solo se lanza al elegir la red; si falla, se explica el motivo y se vuelve a reglas;
  - durante la partida se muestran el agente activo, el intérprete, las decisiones, la latencia p50 y p95, la memoria y los turnos resueltos por reglas.
- `PracticeReview.tsx`: la lista indica «rival: red neuronal».
- **La IA por reglas sigue siendo el rival predeterminado** hasta que 16 justifique el cambio.

**Comprobaciones**
- `compat.verify`: 12/12 comprobaciones en run2 y run1; |Δ| en las salidas de referencia 5·10⁻⁶.
- `tests/ai/neural.test.cjs` (nuevo) · 3 pruebas siempre y 3 opcionales con `VGC_TEST_NEURAL=1`, todas pasan:
  - el agente recibe solo la vista del rival, nunca la petición del jugador ni su elección antes de resolverse;
  - recurso a reglas con fallos y rechazos contados;
  - comprobación de compatibilidad;
  - partida completa contra run2 v252 sin rechazos ni recursos a reglas;
  - API: M-A rechazado, la red disponible y no predeterminada, partida guardada con `rival: neural`.
- Medido contra run2 v252 en WSL:
  - latencia del modelo p50 1,7–2,1 ms y p95 7,5–12,9 ms; de extremo a extremo, p50 3 ms;
  - proceso del modelo 60 MB;
  - arranque 1,8 s con WSL en marcha y 6,3 s en frío.
- Pruebas Python 54/54 (WSL), ya con el manifiesto obligatorio. Pruebas de B en Node: 35 pasadas y 3 opcionales omitidas. `tsc --noEmit` del servidor y del frontend sin errores.
- Navegador, con el servidor temporal ya cerrado y sin procesos de WSL al terminar:
  - comprobación al elegir la red, que muestra «Red neuronal · run2 v252»;
  - preview con la forma oculta `Urshifu-*`;
  - dos turnos jugados: la red teracristaliza, se protege y ataca;
  - al abandonar, la práctica queda guardada con su rival.

**Limitaciones**
- **Coste en Windows.** El Python de Windows no tiene onnxruntime y se usa WSL. Arrancar la distribución, que en este equipo levanta systemd, snapd, ollama y apache, restó entre 1,45 y 2,3 GB (`vmmemWSL`) mientras duró la partida. Se liberan unos 30 s después.
  - Por eso la práctica con red exige, con WSL, que la memoria libre más la que ya ocupa la VM sume 2.300 MiB, con un mínimo de 512 libres. Con Python nativo bastan 1.024 MiB.
  - Instalar onnxruntime en el Python de Windows evitaría WSL; queda pendiente de la decisión del usuario.
- Solo Reg. G: no hay modelo de M-A y no se entrenará por ahora.
- La red juega en determinista. Su fuerza relativa se mide en 16.

**Peticiones a A**
1. Ninguna en `build-panel.cjs` (no hay módulos nuevos de interfaz).
2. `npm test` recoge `neural.test.cjs` por el patrón. Las pruebas con el modelo real son opcionales (`VGC_TEST_NEURAL=1`) para que `npm test` no arranque Python ni WSL.
3. En 06a, elegir «Red neuronal», jugar un turno y abandonar. Tener en cuenta el consumo de WSL descrito arriba.

### 17/12/2026 · 16 · Evaluación reproducible de agentes (Reg. G)

**Archivos**
- `vgc_ai/agents/suite.py` (nuevo): evaluación y su informe.
- `vgc_ai/sim/battle.py`: `Battle.rejected` cuenta las acciones rechazadas de cada lado.
- `tests/test_eval.py` (nuevo, 5 pruebas).

**Método**
- **Equipos de evaluación separados.** `--make-pool` genera 100 equipos con otra semilla (20261217) del mismo snapshot que la colección de entrenamiento (2026-10, corte 1760). Se guardan en `data/pools/eval-gen9vgc2024regg.json`, archivo local e ignorado por Git, y se regeneran de forma determinista.
  - Ninguno es idéntico a un equipo de entrenamiento: la evaluación se detiene si lo fuera.
  - 15 comparten las seis especies con alguno, con sets distintos.
- **Partidas.** Cada pareja de equipos se juega cuatro veces: los dos equipos en los dos lados, con la misma semilla de batalla. Se jugaron 50 parejas con las semillas 1 y 2, es decir, 400 partidas por enfrentamiento.
- **Agentes deterministas.**
  - Redes: el ONNX servido en argmax, cargado con `OnnxPolicy` tras pasar las 12 comprobaciones de 11c.
  - MCTS: 280 iteraciones fijas, la mediana que alcanza con 100 ms en este equipo. Un presupuesto en ms daría resultados distintos en cada máquina.
- **Qué registra el informe** (`runs/eval/*.json` y `.md`):
  - reglamento y hash del código, de los equipos y de la colección de entrenamiento;
  - versiones de Python, numpy, onnxruntime y Showdown;
  - huella `g1` de cada ONNX;
  - victorias con IC 95 % de Wilson y bootstrap por parejas (las 4 partidas de una pareja no son independientes);
  - resultados por arquetipo, lado y semilla;
  - rechazos por lado, latencia p50 y p95 por decisión y memoria.

**Resultados** (`python -m vgc_ai.agents.suite --a run2-v252 --b heuristic run1-v252 mcts random --pairs 50 --seeds 1 2`, 295 s)

| A | B | Partidas | Victorias de A | IC 95 % (bootstrap) | Rechazos | Latencia p50 · p95 de A | De B |
| :--- | :--- | ---: | ---: | :--- | :--- | :--- | :--- |
| run2 v252 | IA por reglas | 400 | 54,0 % | 48,8–59,3 % | 0 | 0,84 · 1,28 ms | 1,2 · 2,9 ms |
| run2 v252 | run1 v252 | 400 | 51,7 % | 46,0–57,0 % | 0 | 0,76 · 1,34 ms | 0,74 · 1,33 ms |
| run2 v252 | MCTS (280 iteraciones) | 400 | **37,2 %** | 32,2–42,2 % | 0 | 0,81 · 1,34 ms | 59 · 164 ms |
| run2 v252 | aleatorio | 400 | 95,8 % | 93,8–97,8 % | 0 | 0,79 · 1,22 ms | 0,06 · 0,12 ms |
| run1 v252 | IA por reglas | 400 | 57,5 % | 51,2–63,7 % | 0 | 0,75 · 1,16 ms | 1,0 · 2,6 ms |

- **Por arquetipo**, run2 contra la IA por reglas: balance 53,8 % (184 partidas), Espacio Raro 40,0 % (120), Viento Afín 72,2 % (72), lluvia 70,8 % (24).
- **Por lado**: 53 % y 55 %. **Por semilla**: 53,5 % y 54,5 %.
- Ninguna partida terminó en empate ni quedó sin terminar.
- **Memoria.** El proceso Python llegó a 71 MB con los cuatro rivales; cargar run2 añadió 27,5 MB.
- **Reproducible.** Repetir `--a run1-v252 --b heuristic --pairs 50 --seeds 1 2` dio las mismas 400 partidas (resultado, turnos y decisiones de cada una) con los mismos datos.

**Conclusiones**
- Con equipos no vistos, run2 **no es significativamente mejor que la IA por reglas**: el 54 % tiene un intervalo que incluye el 50 %.
  - El 64 % de `resultados.md` se midió con los equipos de entrenamiento.
  - run1 queda en 57,5 % (51–64 %).
  - Entre run2 y run1 no hay diferencia (51,7 %), coherente con el 49,8 % anterior.
- El punto débil de la red son los equipos de Espacio Raro.
- MCTS con 280 iteraciones gana a run2 el 62,8 % de las partidas, pero tarda 59 ms (p95 164 ms) por decisión en Python.
- **Decisión:** la IA por reglas sigue como rival predeterminado de la práctica, y la red queda como opción (11c). Para un rival más fuerte, el candidato es MCTS, no la red. Sería una tarea aparte, porque la práctica corre en Node.

**Limitaciones**
- Solo Reg. G.
- Los equipos de evaluación salen del mismo generador y snapshot que los de entrenamiento. Miden la generalización a equipos nuevos de esa distribución, no al metajuego real.
- Algunos arquetipos tienen pocas partidas (lluvia 24, sol ninguna).
- La memoria es la del proceso Python, sin el simulador de Node.
- No se evaluó la política estocástica.

**Peticiones a A**
1. Añadir en `docs/resultados.md`, junto al 64 % de run2 (y el 60,3 % de run1), la cifra con equipos de evaluación separados: 54,0 % (IC 49–59 %) para run2 y 57,5 % (IC 51–64 %) para run1, citando esta entrada.
2. Nada en `npm test`: `tests/test_eval.py` entra en la batería de Python.

### 17/12/2026 · 02c (preparación) · Simulador para Champions M-C y M-D

**Situación**
- La última versión en npm sigue siendo `pokemon-showdown` 0.11.11, publicada el 28/07/2026, que es la instalada. No incluye M-C ni M-D.
- La rama `master` de GitHub (`smogon/pokemon-showdown`), leída el 17/12/2026, define `[Gen 9 Champions] VGC 2026 Reg M-C` y `Reg M-D`, cada uno con su variante Bo3 (`mod: 'champions'`, *Flat Rules*, *VGC Timer* y *Open Team Sheets*). M-C lleva una lista de prohibidos y M-D no.
- Su `package.json` sigue diciendo 0.11.11, así que hay que fijar un commit, no una versión.
- No he podido confirmar que `master` conserve M-A. Si lo ha quitado, actualizar sin más rompería la práctica de M-A ya entregada.

**Preparado**
- `sim/check-sim.cjs` (nuevo) compara una instalación de Showdown con la actual sin sustituirla. Informa de:
  - versión y commit;
  - qué reglamentos de `formats.json` incluye;
  - cuántos equipos de cada colección siguen siendo válidos;
  - si las partidas grabadas se reproducen igual, condición para que las revisiones guardadas (12) sigan siendo exactas.
- Referencia grabada con 0.11.11 en `data/sim-baseline-0.11.11.json` (local): 12 partidas (6 de Reg. G y 6 de M-A).
  - Los 400 equipos son válidos.
  - Comparada consigo misma, 12/12 idénticas.
  - Con una semilla y un comando alterados, detecta las 2 diferencias.
- Tarda 1,7 s y menos de 300 MB.

**Plan.** No se ejecuta sin el permiso del usuario para la descarga y sin coordinarlo con A.
1. Descargar un commit fijo de `master` (tarball de GitHub, unos 15 MB) en `sim/next/`, sin tocar `sim/node_modules`.
2. Compilarlo con su `node build`. Es el proceso pesado: necesita las dependencias de compilación y unos minutos de CPU, así que **A no debe tener en marcha `npm run build`, `npm test` ni la captura**.
3. Ejecutar `node sim/check-sim.cjs --compare data/sim-baseline-0.11.11.json --sim sim/next/<carpeta>` y las pruebas de B con esa instalación.
4. Si falta M-A, añadir su definición de 0.11.11 como formato propio de la instalación nueva antes de cambiar, para que Reg. G y M-A sigan funcionando.
5. Generar con ella `dex-gen9championsvgc2026regm{c,d}.json` y, con datos de uso, 200 equipos validados por reglamento. Después, activar `build` y `practice` en `vgc_ai/resources/formats.json`, como en 02b.
6. Cambiar `sim/package.json` al commit fijado y retirar `sim/next/`.

**Peticiones a A**
1. Avisar de una ventana sin procesos pesados (build, tests completos, captura o entrenamiento) para los pasos 2 y 3.
2. El paso 5 necesita instantáneas de uso de M-C y M-D en `data/vgc.db`, como las de M-A (snapshot 6). Si A ya las captura, indicar el mes y el corte.
3. Cuando se cambie la dependencia de `sim/`, revisar si la CI instala o guarda en caché `sim/node_modules`.

### 17/12/2026 · 13, 14 y 15 · Copiloto: en la práctica y en partidas reales

**Qué hay**
- **Copiloto en la práctica (13, 14).** En Reg. G, «Activar el copiloto» muestra hasta 3 opciones legales del modelo run2 v252 para la petición pendiente:
  - Cada opción dice «el modelo la elegiría el X % de las veces». Un aviso aclara que no es la probabilidad de ganar.
  - La valoración del modelo se rotula como «estimación sin calibrar, no una probabilidad de ganar».
  - «Marcar en mi selección» rellena la elección; el jugador decide y envía.
  - «Por qué y con qué supuestos» reutiliza la calculadora 21: objetivos, rangos de daño y KO, prioridad, campo (Espacio Raro, Viento Afín) y riesgo de cada cambio (el peor daño que puede recibir quien entra).
  - Los supuestos se separan en **hechos revelados** (movimientos, objeto y habilidad vistos en la partida), **hojas abiertas** (vacío: aún no se leen) e **hipótesis** (conjuntos más usados).
  - La práctica numera sus peticiones como el servidor de Showdown (`rqid`). La interfaz y el proceso descartan una sugerencia de otro `rqid`. Al reconectar o recargar, la sesión del modelo se rehace con el registro completo.
- **Fiabilidad (15).** `Session.state_problem()` no deja aconsejar si los Pokémon en el campo de la petición no coinciden con los seguidos, si falta el comienzo de la partida o si no se sabe qué tiene el rival en el campo. El panel dice entonces que deja de aconsejar y por qué.
- **Copiloto en partidas reales (13, 15).** Panel «Copiloto en partidas reales de Showdown», al pie del asistente. Sustituye a «Prevista para una versión futura».
  - **Conector:** un script de usuario (Tampermonkey o Violentmonkey) que sirve `GET /api/copilot/connector.user.js` con un token local (`data/copilot-token`, creado al pedirlo).
    - Copia al asistente solo las salas `battle-*` en las que llega la petición privada del jugador, incluido el registro previo y las reconexiones.
    - Quita chat, títulos, nombres y HTML. No lee cookies, contraseñas ni almacenamiento, no envía comandos a Showdown y solo habla con 127.0.0.1.
  - **Reglas de asistencia:** cada sala se confirma a mano («Esta partida admite asistencia»: privada, amistosa o de prueba, nunca oficial ni puntuada). Una partida puntuada (`|rated|`) no se aconseja nunca y solo se puede revisar al terminar. Fuera de Reg. G se dice que no hay modelo.
  - **Estado:** si la sugerencia no es de la petición actual, se marca como pendiente. Si pasan 45 s sin respuesta, se marca como caducada. También se avisa de las acciones rechazadas por Showdown, del temporizador y de un estado no fiable.
  - **Revisión posterior:** una fila por decisión (vista previa, turnos y cambios obligados) con la propuesta del modelo y lo que hizo el jugador.
  - **Procesos:** `sim/live.cjs` va aparte, con 200 MB como máximo, y se cierra tras 30 min sin uso. El modelo se carga solo al confirmar una sala, si hay memoria. Las rutas `/api/copilot/*` solo responden desde este equipo: en Docker o k8s devuelven 403.

**Archivos**
- Nuevos:
  - `sim/copilot.cjs`, `sim/live.cjs`, `src/ai/connector.ts`;
  - `vgc-frontend/src/assistant/Copilot.tsx`, `vgc-frontend/src/assistant/LivePanel.tsx`;
  - `tests/ai/copilot.test.cjs`, `tests/ai/live.test.cjs`, `tests/ai/helpers/ps-server.cjs`, `tests/ai/helpers/ps-client.cjs`.
- Cambiados:
  - `sim/practice.cjs`, `sim/review.cjs`, `sim/neural.cjs`;
  - `vgc_ai/serve/session.py`, `vgc_ai/serve/rival.py`;
  - `src/assistant.ts`;
  - `vgc-frontend/src/Assistant.tsx`, `vgc-frontend/src/assistant/editor.css`;
  - `tests/test_serve.py`.

**Comprobaciones**
- Node: `node --test --test-concurrency=1 tests/ai/*.test.cjs tests/practice.test.cjs` · 47 pasadas y 7 omitidas de 54, sin fallos. Las 7 omitidas son opcionales y necesitan el modelo real o un servidor de Showdown.
- `tests/ai/copilot.test.cjs` · 5/5 con un agente falso:
  - opciones legales de la petición pendiente durante toda una partida;
  - reconexión;
  - estado no fiable, error del modelo y sugerencias viejas;
  - solo en Reg. G;
  - explicación con daño, riesgo de cambio y hechos.
- `tests/ai/live.test.cjs` · 7/7:
  - sala y reglamento, también BO3;
  - reglas de asistencia;
  - cambio de `rqid`, temporizador, rechazo y reconexión;
  - estado no fiable;
  - revisión con la petición antes o después del registro;
  - conector (solo salas propias, sin chat, con SockJS y tras reconectar);
  - API (token, 400 y sala bloqueada hasta confirmar).
- Servidor privado de Showdown, lanzado por la prueba en 127.0.0.1 con unos 150 MB (`VGC_TEST_SHOWDOWN=1`):
  - ambos lados con temporizador, una acción rechazada, desconexión y reconexión a mitad de partida (20 s);
  - BO3 de M-A, con una sala y una sesión nueva por partida (7 s).
- Con el modelo real (`VGC_TEST_SHOWDOWN=1 VGC_TEST_NEURAL=1`), los dos jugadores siguen la primera opción del copiloto hasta el final:
  - Showdown aceptó todas las opciones;
  - la revisión posterior da una fila por decisión con probabilidades entre 0 y 1 (22,6 s).
  - La práctica con el modelo real (`VGC_TEST_NEURAL=1`) completó una partida en 11,4 s.
- Python con WSL: `tests/` completo, 62/62 en 94,6 s. Incluye el protocolo del copiloto por stdio y `state_problem` sin falsas alarmas en 10 partidas por ambos lados. WSL se detuvo al terminar.
- `tsc --noEmit` del servidor y del frontend sin errores. Construcción del panel en una copia temporal: 669 KiB.
- Navegador con el servidor temporal:
  - **Práctica:** activar, sugerencias de vista previa, «Marcar», explicaciones con rangos y supuestos, cambio obligado, recarga y apagado.
  - **Directo:** una partida en el servidor privado entra por la lógica real del conector. La sala aparece con lado y temporizador, y pide confirmación.
  - Sin memoria, la confirmación se rechaza con «Se necesitan 2042 MiB libres para cargar la red neuronal». Al liberarse, aparecen 3 opciones con su frecuencia y la valoración rotulada como estimación.
  - La partida terminó siguiendo las sugerencias, y la revisión se ve como «Vista previa», «Turno 1»… «Turno 2, cambio obligado».

**Hallazgos**
- En el servidor de Showdown la petición privada llega **después** del registro de su turno. La práctica y la revisión ya no suponen un orden fijo.
- Si el modelo ya está cargado para el copiloto en directo, la confirmación y la revisión no vuelven a exigir memoria. Antes daba un falso «Se necesitan 864 MiB».

**Limitaciones**
- El conector no se ha probado con el cliente oficial (`play.pokemonshowdown.com`), solo su lógica con los mensajes reales de un servidor privado. Antes de usarlo, hay que probarlo en una partida privada; el panel lo indica.
- En directo no hay aún explicación con la calculadora (14): faltan los conjuntos del rival, que darían las hojas abiertas (*Open Team Sheets*), aún sin leer. La explicación completa está en la práctica.
- Las reglas de un torneo no se pueden detectar: el jugador confirma cada sala. Solo se bloquean de forma automática las puntuadas.
- Solo Reg. G tiene modelo. Reg. G en Showdown 0.11.11 no tiene Bo3 ni ladder, así que el BO3 se probó con M-A y un agente falso.
- El modelo en WSL necesita de 1 a 2 GiB libres. Con poca memoria se niega con el motivo, no se degrada.

**Peticiones a A**
1. Añadir `'assistant/Copilot'` y `'assistant/LivePanel'` a la lista de módulos de `vgc-frontend/build-panel.cjs`, junto a las del punto 1 de «Peticiones abiertas».
2. En 06a, comprobar el copiloto de la práctica en Reg. G y abrir el panel en directo: instrucciones, enlace al conector y aviso sin partidas.
3. Opcional: explicar en el README cómo instalar el conector y la regla de uso (solo partidas privadas o amistosas; nunca oficiales ni puntuadas).

### 17/12/2026 · 02c · Simulador para Champions M-C y M-D (hecha)

Decisión del usuario: actualizar con una instalación aislada y conservar Reg. G, M-A y las revisiones grabadas.

**Diseño: dos instalaciones de Showdown y una por reglamento**
- `master` (commit `71f3f31`) no conserva M-A: su mod `championsregma` ya no existe. Además, reproduce distinto 5 de las 6 partidas de Reg. G grabadas y rechaza la sexta. Sustituir 0.11.11 rompería M-A y las revisiones (12).
- Por eso cada reglamento declara su simulador en `vgc_ai/resources/formats.json` (`sim`):
  - Reg. G y M-A siguen con 0.11.11 (`sim/node_modules`);
  - M-C y M-D usan `master-71f3f31` (`sim/vendor/pokemon-showdown-71f3f31`).
- `sim/showdown.cjs` (nuevo) resuelve y carga la instalación de cada reglamento, una vez por proceso. Lo usan `teams`, `builder`, `calc`, `practice`, `bridge.js`, `build_dex.js`, `validate.js` y `check-sim`.
- `sim/install-showdown.cjs <clave>` (nuevo) hace la instalación:
  - descarga el tarball del commit fijado y comprueba su sha256 (registrado en `formats.json`);
  - lo extrae en una carpeta temporal y comprueba que es ese commit;
  - ejecuta `npm ci --ignore-scripts` y `node build`, y la mueve a `sim/vendor/`.
  - Ocupa 135 MB y la compilación tarda unos 11 s (Node 25).
  - `sim/vendor/.gitignore` la deja fuera de git sin tocar el `.gitignore` de la raíz.
- Showdown `master` marca el color de la barra de PS en los umbrales (`50/100g`, `20/100r`). El tracker de Python lo acepta.

**Reglamentos**
- **M-C**: construir y practicar activados. Tiene Pokédex propia (`dex-gen9championsvgc2026regmc.json`: 424 especies, 88 megas, 525 movimientos y 178 objetos) y colección propia (`data/pools/gen9championsvgc2026regmc.json`).
  - La colección tiene 200 equipos, todos válidos, con 46 especies. Estilos: viento afín 89, equilibrado 71, espacio raro 33, sol 6 y lluvia 1.
  - Lleva 1,7 megapiedras por equipo, ningún teratipo, como máximo 32 puntos por estadística y 66 en total.
  - Se generó con Smogon 2026-11 (corte 1760, 1.063.949 combates) en una base aparte (`data/b-champions.db`), sin tocar `data/vgc.db` mientras A la sincronizaba.
  - El editor aplica sus prohibiciones (Heatran, Chaleco Asalto, objetos elección, Seguro Debilidad, etc.).
- **M-D**: el simulador lo admite (Pokédex `dex-gen9championsvgc2026regmd.json`), pero construir y practicar siguen desactivados hasta que haya estadísticas de uso. Hoy no hay ningún `data/smogon/*regmd*`.
- Reg. G y M-A no cambian.

**Comprobaciones**
- `node sim/check-sim.cjs --compare data/sim-baseline-0.11.11.json`, con un simulador por reglamento: 12/12 partidas idénticas y los 400 equipos de Reg. G y M-A válidos.
- `tests/ai/champions-next.test.cjs` (nuevo) · 6/6, todas con su simulador:
  - cada reglamento usa su simulador;
  - el editor aplica las reglas propias de M-C y M-D;
  - la colección de M-C es válida;
  - partidas completas de M-C con megaevolución, y M-A y Reg. G siguen jugándose;
  - la calculadora funciona en M-C;
  - las revisiones se reproducen igual.
  - Si falta `sim/vendor`, se omiten con el comando para instalarlo.
- Node, todas las de B: 53 pasadas y 7 omitidas (opcionales) de 60. Actualicé dos pruebas propias que esperaban que M-C no tuviera simulador.
- Python: 66/66 en WSL (114 s). En Windows nativo, sin torch: 37 de 38; falla `test_api` porque falta `httpx` en el Python de Windows, y en WSL pasa.
- `tsc --noEmit` del servidor y del frontend sin errores.

**Limitaciones**
- `--force` de `install-showdown.cjs` (reinstalar) no está probado. La instalación inicial y el caso «ya instalado» sí.
- El servidor privado de Showdown de las pruebas de directo (`tests/ai/helpers/ps-server.cjs`) sigue siendo 0.11.11. El copiloto en directo de M-C no tiene modelo todavía.

### 17/12/2026 · ONNX Runtime en Windows sin WSL

**Hecho**
- Entorno aislado `sim/vendor/venv-win`:
  - Python 3.13 de Windows con sus paquetes (`--system-site-packages`, numpy 2.3.5);
  - onnxruntime 1.32.0 (CPU) y pytest;
  - ocupa 84 MB y queda fuera de git.
- `sim/neural.cjs` lo prueba primero, antes que `python` y WSL.
- `vgc_ai/serve/rival.py` fuerza UTF-8 en stdin y stdout: la consola de Windows (cp1252) fallaba con «→».
- `vgc_ai/memory.py` (nuevo) mide la memoria también en Windows, con `GetProcessMemoryInfo`. Lo usan `rival` y la evaluación (16).
- `src/assistant.ts`: el intérprete nativo pide 256 MiB libres, en lugar de los 1–2 GiB que necesita WSL para arrancar su máquina virtual.

**Medidas (modelo run2 v252 de Reg. G)**

| | WSL | Windows nativo |
|---|---|---|
| Comprobación del modelo (12 controles, incluidas las salidas de referencia) | varios segundos en frío | 0,7 s |
| Memoria | ~2 GB (VM de WSL) | 64 MB (proceso Python) |

- Con el intérprete nativo pasan las pruebas del modelo real: copiloto real (2,5 s) y servidor privado con los dos jugadores siguiendo al modelo (12,7 s). La máquina virtual de WSL no llegó a arrancar.
- Entrenar sigue necesitando WSL (torch). Para jugar, revisar y el copiloto ya no hace falta.

### 17/12/2026 · Formato de partidas reales y diseño del entrenamiento de Champions

**Formato acordado: `vgc-replay/1`**
Una partida por línea (JSONL). Se apoya en el `Timeline` que A ya guarda (`src/public-log.ts`):

```
{"schema": "vgc-replay/1", "id": "<id de la repetición>", "format": "gen9championsvgc2026regmc",
 "source": "replay" | "live" | "sim", "uploadedAt": 1765900000, "rated": true,
 "ratings": {"p1": 1650, "p2": 1702}, "winner": "p1" | "p2" | null,
 "timeline": {"version": 1, "events": [{"turn": 0, "line": "|switch|p1a: m1|Garchomp, L50, M|100/100"},
                                       {"turn": 0, "sheet": {"side": "p1", "team": [{species, item, ability, moves, nature?, tera?}]}}],
              "issues": []}}
```

- **Observaciones:**
  - las líneas públicas que A ya filtra y anonimiza (`m1`, `m2`…);
  - las hojas abiertas (*Open Team Sheets*, `|showteam|`) de los dos jugadores, que M-C y M-D exigen.
- **Acciones**, deducidas del registro por `vgc_ai/data/replays.py` (nuevo) en el espacio de 35 acciones por hueco:
  - **selección:** los dos líderes y los demás que llegaron a salir;
  - **turno:** el movimiento (posición en la hoja y objetivo mostrado), con +16 si hubo `-mega` o `-terastallize`, o el cambio previo al primer movimiento;
  - **reemplazo:** el cambio entre `|upkeep|` y el turno siguiente.
- **Acciones desconocidas (-1), que no se entrenan:**
  - el Pokémon no actuó (`cant`, o cayó antes);
  - el movimiento lo fijó otro o lo llamó otro (`[from]`);
  - no tuvo objetivo;
  - el objetivo es ambiguo, por redirección (Señuelo, Polvo Ira, Pararrayos, Colector) o por un rival caído antes en el turno.
- **Información oculta** (`hidden`, en cada decisión). Se aproxima como para el rival:
  - puntos de estadística, naturaleza, PS exactos y PP;
  - el orden de la reserva;
  - los traídos que nunca salieron.
- **Resultado:** +1, -1 o 0 por jugador según `winner`, junto con su `rating` para filtrar o ponderar.
- **Salida para entrenar** (`--out`): `.npz` con las mismas entradas que `policy_step`:
  - `obs`, `mask_a`, `mask_b`, `ctx`, `pick` y `kind`;
  - `actions` [B,4];
  - `result`, `rating` y `format`.
- Un proceso convierte un solo reglamento (`VGC_FORMAT`): usa su Pokédex, su vocabulario y su mecánica (mega o tera).

**Verificación con la verdad conocida**
`sim/sample-replays.cjs` (nuevo) juega partidas con acciones legales aleatorias. Les pone hojas abiertas, pasa el registro por el mismo `PublicLog` de A (transpilado en memoria) y guarda lo que eligió de verdad cada jugador. `python -m vgc_ai.data.replays --verify` lo compara. Resultados con 200 partidas por reglamento (400 selecciones de equipo, unas 6.500 acciones de turno y 1.300 de cambio):

| | Movimientos: cobertura / precisión | Cambios: cobertura / precisión | Líderes |
|---|---|---|---|
| M-C | 86,7 % / 99,6 % | 97,6 % / 99,1 % | 100 % |
| Reg. G | 84,2 % / 99,7 % | 98,2 % / 99,7 % | 100 % |

- La cobertura es la parte de las acciones que se deduce. La precisión es la parte de las deducidas que coincide con la elección real.
- El objetivo de un ataque dirigido a un hueco vacío cuenta como correcto: el modelo no puede elegirlo y Showdown lo redirige.
- Con partidas reales la cobertura será algo distinta: los jugadores no eligen al azar.
- `tests/test_replays.py` (nuevo, 4 pruebas):
  - Reg. G en el mismo proceso, M-C en un subproceso con megas;
  - decisiones entrenables y `.npz` válido;
  - sin hojas no se inventa nada;
  - reglamento o esquema equivocados dan error.

**Champions en el tracker, las observaciones y las acciones**
- Los índices 16–31 son «el mecanismo de la generación»: `mega` en Champions y `terastallize` en Reg. G (`MECHANIC` en `actions.py`). Las máscaras aceptan `canMegaEvo`.
- El tracker registra `-mega` como mecanismo usado. La especie nueva llega con `detailschange`.
- En la observación, «teracristalizado» también marca las formas Mega y «puede usar el mecanismo» cubre llevar su megapiedra. No cambia la forma de la observación: el modelo de Reg. G pasa los 12 controles de compatibilidad, con las mismas salidas de referencia.
- `dex.load()` sin reglamento usa el del proceso (`VGC_FORMAT`). Por eso el daño, la heurística y MCTS ya usan la Pokédex de Champions.
- Nuevo indicador `train` en `formats.json` (activado en M-C) y `config.require_sim`: se puede simular, recoger datos y entrenar un reglamento sin modelo publicado (`ai`).
- Prueba: 20 partidas de M-C, heurística contra azar, en 1,3 s. 65 decisiones con megaevolución disponible, 12 megaevoluciones y 0 elecciones rechazadas. Reg. G igual: 0 rechazadas.

**Diseño del entrenamiento de Champions (sin ejecutar)**
1. **Imitación (BC)** con dos fuentes:
   - partidas reales de M-C exportadas por A (`vgc-replay/1`), ponderadas por `rating`, solo con acciones conocidas;
   - partidas propias del agente heurístico y de MCTS (`train/bc.py` con `VGC_FORMAT=…regmc`).
   - Red nueva para M-C: el vocabulario cambia (425 especies frente a 912). Se puede copiar el tronco de Reg. G, pero las tablas de *embedding* son nuevas.
2. **MCTS como profesor:** MCTS etiqueta los estados (distribución de visitas) y la red la aprende (destilación), como en la Fase 3 de Reg. G.
3. **Autojuego (PPO):** se parte de la red de imitación y se juega contra versiones anteriores, con la evaluación reproducible (16) como puerta: no se publica una versión que no supere a la anterior.

**Prueba pequeña propuesta (pendiente de la autorización del usuario)**
- Datos: 200 partidas de M-C, heurística contra heurística con ε=0,15, y 200 repeticiones simuladas convertidas con `replays.py`.
- Entrenamiento: BC de pocas épocas en CPU con WSL (torch), luego 40 partidas de evaluación contra la heurística con semilla fija.
- Recursos previstos: WSL con 1,5–2 GB de RAM, sin GPU, unos 10–20 minutos. Es una estimación: no se ha medido con M-C.
- No se lanza hasta que el usuario lo autorice y A no tenga procesos pesados.

**Peticiones a A**
1. Exportar las partidas de `observations` en `vgc-replay/1`, por ejemplo con `node scripts/replays.cjs export --format <id> > data/replays/<id>.jsonl`:
   - `winner` sale de `|win|`, que hoy no se guarda en el `Timeline`;
   - `ratings` y `rated` salen de la página de la repetición.
   - Conservar los eventos `sheet`: sin hojas abiertas no se puede reconstruir la petición del jugador.
2. Avisar cuando haya instantáneas de uso de M-D. Con ellas, B genera su colección y activa construir y practicar.
