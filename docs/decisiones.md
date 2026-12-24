# Registro de decisiones de diseño e implementación

Este documento justifica cada decisión relevante tomada al implementar `docs/planificación.md`.
Cada decisión tiene un identificador (`D-xx`) que se referencia desde el código. Los resultados medidos
(y las desviaciones respecto a las métricas de éxito del plan) están en [`resultados.md`](resultados.md).

## 0. Restricciones del entorno que condicionan el diseño

| Restricción | Consecuencia |
| :--- | :--- |
| Docker hizo el equipo inutilizable en pruebas previas (hubo que reiniciar Docker/el PC). | **Nada de lo implementado exige Docker para ejecutarse ni para probarse.** Docker/Kubernetes/CI se entregan como artefactos de despliegue, validados sólo sintácticamente (ver D-24b). |
| ~3,7 GB de RAM y rendimiento por núcleo modesto (WSL2). | Modelo pequeño (0,33 M parámetros), 2 workers por defecto, lotes de 3.072 decisiones, benchmarks con ≤ 4 procesos. |
| Sin GPU. | PyTorch CPU; ONNX Runtime CPU con INT8. |
| Sin Rust ni cargo; sí Python 3.10, Node 20 y Go. | Python como lenguaje principal; Node sólo para el simulador (D-03). |

---

## Fase 1 — Datos y metajuego

**D-01 · Fuente de datos: Chaos JSON de Smogon, formato `gen9vgc2024regg`, corte 1760.**
Es el único formato VGC cuyo volcado mensual más reciente estaba disponible en `smogon.com/stats/2026-10/chaos/`
al implementar. El formato y el corte son parámetros (`VGC_STATS_FORMAT`, `VGC_STATS_CUTOFF`); el ETL busca hacia atrás
el mes más reciente que contenga el formato. No se implementó la ingesta de *replays* públicos: el Chaos JSON ya
agrega las distribuciones que necesitan la inferencia y el generador de equipos, mientras que los replays aportarían
sólo partidas de humanos que el simulador no puede reutilizar sin un parser de *input log* (coste alto, valor marginal
para las fases siguientes). Queda como trabajo futuro.

**D-02 · SQLite por defecto, PostgreSQL por `DATABASE_URL`.** El DDL es portable (`vgc_ai/data/schema.py`) y el repositorio
(`Store`) traduce marcadores `?`→`%s`. Se eligió así para que toda la suite se ejecute sin servidores (D-0). La ruta
PostgreSQL **no se ha probado** contra un servidor real (sólo el SQL común, probado en SQLite).

**D-03 · Python como lenguaje principal.** El plan sugiere "Python/Go" para ETL y "Python/Rust" para el agente. Se eligió
Python porque PyTorch/ONNX/FastAPI son Python, un único lenguaje reduce la superficie, y no hay Rust instalado. Node sólo se
usa para el simulador oficial (inevitable) y el puente.

**D-04 · Modelo relacional "estrecho": `distributions(snapshot, species, kind, name, weight)`.** Una única tabla para
habilidades/objetos/movimientos/tera/spreads/compañeros evita 6 tablas casi idénticas y permite consultas genéricas
(`kind` indexado). Los pesos se normalizan a probabilidad por especie y tipo (excepto compañeros, que se guardan como
frecuencia de co-aparición). Re-ingestar el mismo `(formato, corte, mes)` reemplaza el snapshot (idempotente, probado).

**D-05 · Caché con interfaz doble.** `MemoryCache` (LRU+TTL en proceso) por defecto, `RedisCache` si hay `REDIS_URL`.
Con SQLite local la API ya responde por debajo del objetivo (p95 ≈ 4 ms frente a < 20 ms), así que Redis aporta compartir
caché entre réplicas, no latencia. La clase Redis no se ha ejecutado contra un servidor real.

**D-06 · Inferencia de sets: muestreo con independencia condicionada.** Smogon publica distribuciones *marginales*, no sets
conjuntos. `SetSampler` muestrea habilidad, objeto, spread, tera y movimientos de forma independiente, pero permite
**condicionar** a lo observado (movimientos y objeto revelados, objetos ya usados por otros del mismo equipo por *Item
Clause*). Es una aproximación consciente: ignora correlaciones (p. ej. objeto ↔ spread) que los datos no recogen.
`GET /pokemon/{especie}/infer` expone los *k* sets deterministas más probables.

**D-07 · Generador de equipos por sinergia.** Se elige el primer Pokémon por uso y los siguientes ponderando
`uso × (0,2 + media de la frecuencia de compañero con los ya elegidos)`. Se aplican *Species Clause*, *Item Clause* y
"máximo 1 restringido" (Reg G). El arquetipo (trick-room, lluvia, sol, arena, tailwind, balanced) se deduce de los movimientos
de control de campo. **Limitación:** no son equipos de torneos verificados (el plan lo menciona); se generan a partir del
metajuego agregado, que es la única fuente que se pudo automatizar sin scraping de Pokémon Showdown/Limitless.

## Fase 2 — Simulación y espacio de estados

**D-08 · Simulador: paquete npm `pokemon-showdown` usando la clase `Battle` directamente.** El plan propone
`./pokemon-showdown simulate-battle`. Se midió: `BattleStream` (async) ≈ 98–113 turnos/s en el puente; `Battle` síncrona ≈
200–214 turnos/s por proceso (el simulador desnudo hace ~726 turnos/s). Se usa `Battle` + `extractChannelMessages` (exactamente
lo que hace `BattleStream` internamente, pero sin la capa de streams asíncronos). Cada jugador recibe en orden el log
visible para él y su `|request|`, lo que elimina carreras entre streams.

**D-09 · Puente = JSON-lines por stdin/stdout (tuberías), un proceso Node por worker.** Cumple "evitar HTTP/REST en el bucle
interno". Se descartaron gRPC y Unix sockets: añaden dependencias y código sin cambiar el orden de magnitud de la latencia (el
cuello de botella medido es el propio simulador y el *parsing* de JSON, no el transporte).

**D-10 · Formato de batalla: `gen9doublescustomgame` + `Picked Team Size = 4`, nivel 50, *Species/Item Clause*.** Reproduce
VGC (elegir 4 de 6, nivel 50) sin la validación de formato, que rechazaría equipos válidos por detalles de legalidad y
consume CPU. Los equipos ya cumplen las restricciones porque salen del generador (D-07). **No se simulan *Open Team Sheets***:
el agente aprende con información oculta (objeto/movimientos del rival se infieren), que es el caso más difícil y el que
cubre el plan para *Closed Team Sheets*.

**D-11 · Observación: 12 tokens (6 propios + 6 rivales) + campo, vector plano de 929 floats.** (Desde el 24/12/2026 la versión 2 añade 139 valores al final, véase la tarea 36 en [ia-vgc.md](ia-vgc.md#registro-de-cambios).) Cada token lleva 9 *ids*
(especie, objeto, habilidad, 4 movimientos, teratipo, último movimiento; vocabularios volcados del Dex de Showdown) y 66 features
continuas (PS, estado, boosts, tipos actuales, stats base, flags de información conocida, velocidad efectiva, **daño esperado
de cada movimiento propio sobre cada rival activo**). El tracker (`sim/tracker.py`) reconstruye el estado público desde el
log; lo propio se enriquece con el `request` privado; lo rival sólo con lo revelado. Los ids viajan como float16 (exactos hasta
2048; el vocabulario máximo es 912).

**D-12 · Calculadora de daño propia en Python en lugar de `@smogon/calc`.** El plan permite "una librería nativa rápida".
Las *features* de observación necesitan ~8–16 estimaciones por decisión y el MCTS miles por segundo; una llamada IPC a Node por
estimación sería ~100× más lenta. `sim/damage.py` implementa la fórmula oficial de Gen 9 (nivel 50, STAB/Tera-STAB, efectividad,
spread 0,75, clima, quemadura, objetos ofensivos principales, inmunidades por habilidad, tirada media 0,925; sin críticos).
Para el rival se asumen 84 EVs y naturaleza neutra salvo que el muestreador de sets (D-06) proporcione otro spread.
**Limitación:** no cubre todas las habilidades/objetos ni movimientos de daño variable (se asume BP 80).

**D-13 · Espacio de acciones: 35 acciones discretas por slot + máscara condicional para B.**
`move(4)×objetivo(4)×tera(2)` = 32, 2 cambios (posiciones 3 y 4 del equipo) y `pass`. El slot B se condiciona a A (autorregresivo):
`conditional_b` prohíbe la misma reserva y el doble Tera, y permite `pass` cuando sólo hay una reserva para dos huecos. Las
máscaras se derivan del `request` (PP, `disabled`, `trapped`, `canTerastallize`, objetivos vivos). **Verificado:** 1.000 partidas
aleatorias con máscaras sin una sola elección rechazada por Showdown (tras corregir objetivos de `recharge`/`adjacentAlly`).
Team Preview se modela como 4 elecciones sin reemplazo (*Plackett–Luce*) sobre los 6 propios.

**D-14 · Recompensa (interpretación de "±0,01 × ΔPS%").** Terminal ±1; +0,05/−0,05 por KO; `0,02 × ΔPS` en unidades de fracción
(1,0 = un Pokémon entero). Se interpretó "ΔPS%" como fracción (no puntos porcentuales): usar puntos porcentuales daría hasta
±1,0 por Pokémon, comparable a ganar la partida, contradiciendo "baja magnitud". Penalización −0,005 por 2+ cambios voluntarios
consecutivos sin daño ni KO. Los valores son constantes en `sim/rewards.py`.

## Fase 3 — Agente *baseline*

**D-15 · Tres agentes: aleatorio, heurístico y MCTS.** El heurístico (calculadora + evaluación estática: daño con bonus por KO,
prioridad, Protect, Fake Out, Tailwind/Trick Room según velocidad, redirección, curación, estados, Tera cuando coincide con el
tipo del mejor ataque, cambios por *matchup*) corre en ~1,7 ms y es el rival de referencia de las fases 4–5 (el MCTS es
demasiado lento para *sparring* masivo).

**D-16 · MCTS sobre un modelo de transición *abstracto*, no sobre Showdown.** Showdown no es clonable de forma barata (hay que
serializar y reconstruir la batalla entera). Se implementó un modelo propio (`agents/mcts.py`): orden por prioridad/velocidad
(con Trick Room y Tailwind), daño medio de D-12, Protect (con fallo consecutivo), Fake Out (flinch), redirección, Helping Hand,
curación, sueño/parálisis/quemadura, KO y sustitución automática. Búsqueda **de movimientos simultáneos con UCB1 descentralizado**
(cada jugador elige su acción conjunta A×B por separado; el par define el hijo), poda a las 4 mejores acciones por slot según la
heurística, *rollouts* de 2 jugadas con política *greedy* y evaluación `tanh(ΔPS + 0,15·Δvivos + tailwind)`.
**Determinización:** el equipo rival oculto se muestrea 4 veces (sets de Smogon condicionados a lo revelado, D-06) y los votos
de visitas se agregan. Se prefirió UCB1 descentralizado a Exp3 por su mejor rendimiento con pocas iteraciones; el plan admite ambos.
**Limitación:** el modelo abstracto ignora habilidades, clima de turnos limitados y efectos secundarios; por eso el MCTS no
domina claramente al heurístico (ver resultados).

## Fase 4 — Distribución

**D-17 · Redis Streams (no Kafka).** Para este volumen (cientos de trayectorias/s como mucho) Redis Streams cubre grupos de
consumidores, ACK y *backpressure* con una pieza de infraestructura mucho más ligera que Kafka+ZooKeeper/KRaft. El código está
detrás de una interfaz (`publish/consume/ack/lag`) y `LocalBus` (cola multiproceso acotada) la implementa para un host sin Redis.
Probado con `fakeredis` (la lógica Streams/ACK/tope), **no** contra un Redis real.

**D-18 · Unidad de mensaje = trayectoria completa de un jugador**, serializada con MessagePack + buffers numpy crudos, en lugar de
un mensaje por transición. Las transiciones `(s_t, m_t, a_t, r_t, s_{t+1}, done)` están implícitas: `s_{t+1}` es la fila siguiente y
`done` marca la última. Reduce la sobrecarga por mensaje ~15× y garantiza que GAE reciba secuencias contiguas.

**D-19 · *Matchmaker*: 60 % self-play actual, 25 % *Fictitious Self-Play* (versión aleatoria de las últimas 20), 15 % vs heurístico.**
El 15 % contra el heurístico sirve a la vez de evaluación continua gratuita (el *winrate* sale de los metadatos de las trayectorias).
En FSP sólo se entrena la política actual (el histórico es un oponente fijo).

**D-20 · Checkpoints atómicos versionados** (`os.replace` + `latest.json`): un worker nunca lee un fichero a medias, y recarga en
caliente entre partidas sin reiniciarse (probado). `S3CheckpointStore` (MinIO/S3) tiene la misma interfaz, sin probar.

**D-21 · Paralelismo por defecto = 2 workers.** Medido en este equipo: 1 / 2 / 3 workers ⇒ 1,00× / 1,30× / 1,72× de decisiones/s.
El escalado **no es lineal aquí** porque el host (WSL2) no entrega 8 núcleos reales a procesos que alternan lockstep
Python↔Node. El escalado lineal exigible en clúster no se pudo demostrar en este hardware.

## Fase 5 — Entrenamiento

**D-22 · PPO propio con *Action Masking* en PyTorch, no CleanRL/RLlib.** `MaskablePPO` de CleanRL/RLlib no soporta de forma nativa
una política autorregresiva de dos slots con máscara condicional ni Team Preview *Plackett–Luce*. Se implementó PPO (GAE λ=0,95,
γ=0,99, clip 0,2, 4 épocas, minibatch 256, entropía 0,01→0,002, parada por KL) con valores recalculados con la política actual para
GAE y filtro de trayectorias obsoletas (`max_stale = 2` versiones, el *ratio* PPO con `logp` de comportamiento corrige el resto).

**D-23 · Red: embeddings + 2 capas de *self-attention* (d=96, 4 cabezas) sobre 13 tokens (12 Pokémon + campo).** 0,33 M parámetros.
Sin codificación posicional: las posiciones relevantes (slot A/B, reservas 3/4) entran como one-hot en las features del token, lo que
da invariancia al orden de la banca. Cabezas de política inicializadas a cero (política inicial uniforme sobre lo legal). Se prefirió
atención ligera a *DeepSets* porque el valor de un Pokémon depende de su interacción con cada rival activo.

**D-24 · Calentamiento por clonación de comportamiento (BC) desde el heurístico, después PPO.** *Desviación consciente del plan:*
PPO desde cero necesita millones de turnos para superar a un heurístico razonable; con ~200–350 decisiones/s en este equipo no es
viable. BC estilo DAgger ligero (estados generados con ε=15 % de ruido, etiqueta siempre del experto) da una política inicial
sensata y PPO la mejora con la señal real de victoria. El código de PPO es independiente y puede ejecutarse sin BC.

**D-25 · Elo interno anclado.** El heurístico fija 1000 Elo; las partidas FSP y contra el heurístico (con metadatos de versión) actualizan el
Elo de cada versión (K=16). El winrate por arquetipo y el uso de Tera por turno se calculan en el learner a partir de las trayectorias.

## Fase 6 — Inferencia y observabilidad

**D-26 · ONNX en dos grafos; cuantización dinámica INT8 disponible pero NO por defecto.** La cabeza del slot B depende de la acción muestreada en A, así que
`g1` (tronco, cabeza A, Preview, valor, features para B) y `g2` (cabeza B condicionada a `a`) se exportan por separado; la inferencia
evalúa `g2` en lote para las 5 mejores acciones de A y combina probabilidades conjuntas → **top-3 jugadas**. Hay que desactivar el
*fast path* fusionado de `TransformerEncoderLayer` para exportar. Se verificó paridad numérica ONNX↔PyTorch (< 1e-3). **Medido con el modelo entrenado:** el *forward* del tronco tarda 0,26 ms tanto en FP32 como en INT8 (la red es demasiado pequeña para que INT8 acelere) y INT8 sólo coincide en el 98,6 % de las acciones argmax (FP32-ONNX: 100 %), así que el servidor usa FP32 por defecto; INT8 se activa con `VGC_QUANTIZE=1`. El plan pedía cuantización para < 5 ms: se cumple sin ella.

**D-27 · Servidor FastAPI con WebSocket (`/ws/copilot`, `/ws/bot`) y `/metrics`.** Protocolo simple: `start` + `chunk{lines}` con las líneas
del protocolo de Showdown (incluido `|request|`), respuesta `suggestion{options, win_prob, opponent, latency_ms}`. La probabilidad de
victoria es `(V(s)+1)/2` recortada a [0,1]: **aproximación** (V se entrena con retornos acotados, no con una pérdida de calibración).
La inferencia del equipo rival reutiliza el muestreador de la Fase 1.

**D-28 · Bot autónomo contra Showdown real (`serve/showdown_bot.py`).** La lógica de salas/choice está implementada y su mismo camino de
decisión se prueba de extremo a extremo contra el simulador (partidas completas sin jugadas rechazadas), pero **la conexión a un
servidor Showdown real (login, desafíos) no se ha probado** y no se ejecutó para no generar tráfico externo sin que lo pidieras.

**D-29 · Métricas Prometheus.** Servidor: latencia (histograma por modo), decisiones, conexiones WS, V(s), uso de Tera por turno. Workers:
`vgc_sim_turns_total` y las métricas estándar de proceso (CPU/RAM). Learner: lag del bus, entropía, value loss, KL, Elo, winrate vs
heurístico, winrate por arquetipo, Tera por turno. Dashboard Grafana provisionado en `deploy/grafana/dashboards/vgc.json`.

**D-24b · Artefactos de despliegue no ejecutados.** `deploy/Dockerfile` (multi-stage: dependencias Node y Python por separado, imagen
final delgada con usuario no root, 5 *targets*), `deploy/compose.yaml`, `deploy/k8s/*` (Deployments, HPA para workers, CronJob de ETL,
StatefulSet de Postgres) y `.github/workflows/ci.yml` (tests → build matrix → push a GHCR en `main`) sólo se han validado
sintácticamente (YAML). **No se construyeron imágenes ni se levantó el clúster**, por la restricción del entorno (D-0).
