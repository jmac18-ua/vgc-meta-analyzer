# ADR-001: Estabilizar la base y separar los dos sistemas antes de añadir funciones

**Estado:** Propuesto
**Fecha:** 2026-12-05
**Decide:** autor del proyecto
**Alcance:** revisión de todo el repositorio. La revisión inicial no modificó código; después se corrigieron C1, C2, C3, A1–A4 y A20 (sin commit). El resto describe el estado original.

## Cómo leer las pruebas

| Marca | Significado |
| :--- | :--- |
| **R** | Reproducido ejecutando el código |
| **L** | Deducido de la lectura del código; no ejecutado |
| **?** | Hipótesis que hay que comprobar contra un servicio real |

Comprobaciones de partida: `pytest` en WSL (Python 3.10) pasa **28/28**; `tsc` pasa en el frontend y **falla en el backend TypeScript**.

---

## 1. Contexto: la arquitectura actual

En el repositorio conviven dos sistemas que no comparten código, datos ni contrato:

```
A) Analizador (TypeScript, único en git)
   Showdown WS → ingestor.ts → SQS → worker.ts → DynamoDB → api.ts (:3000) → React
                 └────────────── todo sobre LocalStack (requiere Docker) ──────────┘

B) IA (Python, sin commit)
   Smogon → etl → SQLite/Postgres → meta-api (:8000)
                     └→ pool.json → workers ⇄ bridge.js (Showdown)
                                      └→ bus → learner PPO → checkpoints → ONNX → server (:8001)
```

La separación en planos de B es razonable: puente por stdio, bus y almacén de checkpoints detrás de interfaces, e inferencia sin PyTorch en el camino caliente. Los problemas están en la corrección del estado de batalla, en la persistencia y en el despliegue.

---

## 2. Hallazgos críticos

### C1 · Git ignora dos paquetes enteros de Python — R
`.gitignore:2` (`dist`) y `.gitignore:11` (`data/`) no están anclados a la raíz, así que excluyen `vgc_ai/dist/` y `vgc_ai/data/` (14 ficheros fuente).
**Efecto:** un `git add .` no los sube. El clon, la CI y la imagen Docker fallarían al importar. Hoy solo existen en este disco.
**Arreglo:** `/dist`, `/data/`, `/models/`, `/checkpoints/`, `/runs/`. Después, hacer commit de todo `vgc_ai/`.
**Estado:** reglas corregidas el 2026-12-05; git ya ve los 14 ficheros. **Falta el commit.**

### C2 · El rival aparece duplicado cuando tiene formas — R
`vgc_ai/sim/tracker.py:164-187`. El rival se registra en el *preview* con la especie (`Urshifu-…`) y, al salir al campo, con el apodo (`Urshifu`). Son dos entradas distintas.
**Medido:** 140 de 150 partidas con el pool actual; 286 entradas caen fuera de `team(opp)[:6]` (`obs.py:154`). Afecta sobre todo a Urshifu, Ogerpon y Calyrex.
**Efecto:**
- la red no ve en la observación a ese Pokémon aunque esté activo;
- la recompensa recibe saltos falsos de PS rival (`hp_total` suma la entrada nueva);
- MCTS y la inferencia de equipo rival trabajan con un equipo erróneo.

El modelo entrenado y las cifras de `resultados.md` (60,3 %, etc.) se obtuvieron con este fallo.
**Arreglo:** al primer `switch`, casar con la entrada del *preview* por especie base (la *Species Clause* garantiza unicidad). Añadir test, volver a medir y, probablemente, reentrenar.
**Estado:** corregido el 2026-12-05 (`Tracker._claim_preview`), con 6 tests; cubre también los apodos. Duplicados: 140/150 → **0/150**. La v252 frente al heurístico (argmax, 600 partidas, mismas semillas) no cambia: 58,0 % → 57,7 % (±4). Se entrenó con el fallo; reentrenado después como run2 (ver `resultados.md`).

### C3 · Reentrenar sin `--resume` rompe el run existente — R
`vgc_ai/dist/checkpoints.py:29` conserva las 30 versiones **numéricamente** mayores. Al guardar la v1 sobre un directorio con v223–v252, la v1 se borra en el acto, `latest.json` apunta a ella y `load()` lanza `FileNotFoundError`. `--run run1` es el valor por defecto y el comando que propone el README.
**Arreglo:** abortar si el run ya existe y no hay `--resume` (o exigir `--overwrite`), y no podar nunca la versión recién guardada.
**Estado:** corregido el 2026-12-05, con 3 tests de regresión (31/31 pasan).
**Daño previo:** el `checkpoints/run1/latest.json` local ya estaba afectado (escrito el 2026-11-25, apuntaba a la v1 inexistente). Reparado el 2026-12-05: apunta a la v252, que carga correctamente.

### C4 · El analizador puede perder o corromper partidas — L
- Cola SQS estándar (sin orden garantizado) alimentando un worker que reconstruye el estado línea a línea (`worker.ts`). Un `|win|` adelantado guarda la partida incompleta.
- El estado vive en RAM, pero cada mensaje se borra al procesarlo (`worker.ts:175-179`). Un reinicio pierde las partidas en curso, y no se puede escalar a dos workers.
- Si falla el `PutCommand`, se registra el error y aun así se borran el estado y el mensaje (`worker.ts:166-179`).
- Las partidas empatadas o abandonadas nunca salen de `activeBattles`.

**Arreglo mínimo:** reconstruir la partida en el ingestor (que sí recibe en orden) y encolar solo la partida terminada, idempotente por `roomId`.

### C5 · Las estadísticas se truncan en silencio — L
`api.ts:32, 161, 249` hacen un `Scan` sin paginar. DynamoDB devuelve como máximo 1 MB por llamada, así que al crecer la tabla las cifras serán parciales sin ningún error.

### C6 · Los manifiestos de Kubernetes no pueden funcionar — L
| Fallo | Dónde |
| :--- | :--- |
| El CronJob de ETL no monta `pool-data`: `pool.json` se pierde y los workers no arrancan | `k8s/10-apps.yaml:57-71` |
| `server` no monta ningún volumen de modelos: `OnnxPolicy` falla al arrancar | `k8s/10-apps.yaml:73-90` |
| Nadie crea el bucket de MinIO | `k8s/00-infra.yaml` |
| MinIO usa `emptyDir`: los checkpoints se pierden al reiniciar | `k8s/00-infra.yaml:90` |
| El learner escribe en `/app/runs` como usuario sin permisos (también en Compose) | `deploy/Dockerfile:26-27`, `run_learner.py:31` |
| No hay Deployment de `meta-api` | `k8s/kustomization.yaml` |

---

## 3. Hallazgos altos

### Simulación y agentes
| ID | Problema | Dónde | Prueba |
| :--- | :--- | :--- | :--- |
| A1 | *Commander* (Dondozo + Tatsugiri) no se contempla: 3 elecciones rechazadas en una partida corta. El "0 rechazos en 1.000 partidas" no cubre el caso | `actions.py:64-103` | R |
| A2 | *Ally Switch* (`\|swap\|`) no se procesa: el tracker deja los slots invertidos | `tracker.py:160-280` | R |
| A3 | `_committed` devuelve la puntuación heurística (con bonus) como si fuera fracción de daño; afecta al *sparring*, a las etiquetas BC y a la poda de MCTS | `heuristic.py:100-110` | L |
| A4 | MCTS marca todas las unidades como recién entradas (`FRESH`): cree que *Fake Out* siempre está disponible | `mcts.py:439` | L |
| A20 | Showdown sigue rechazando elecciones con el pool actual: 7 en 750 partidas (3 movimientos deshabilitados que la petición no avisa; 4 `Invalid choice` sin causa investigada). `Battle` responde con `default` | `battle.py:69-74`, `actions.py` | R |
| A21 | Un rival no visto con forma oculta se llama `Urshifu-*`: el muestreador no lo encuentra en Smogon y MCTS lo simula sin movimientos | `sets.py:61-76`, `mcts.py:462-466` | L |
| A5 | Sin volátiles (*Encore*, *Taunt*, Sustituto), sin turnos restantes de clima/campo (el plan los pide); la calculadora ignora pantallas, terrenos y las defensas por nieve o arena | `tracker.py`, `damage.py` | L |

**Estado (2026-12-05):** A1, A2, A3, A4 y A20 corregidos, con un test de regresión cada uno (42/42 pasan).

- **A1:** el hueco *commanding* solo puede pasar.
- **A2:** el tracker procesa `|swap|`.
- **A3:** `_committed` calcula el daño esperado real (con precisión y Tera) sobre el objetivo.
- **A4:** nuevo `Mon.acted`, usado por MCTS y por el heurístico. De paso se corrige otro caso: quien sufría *flinch* en su primer turno aún creía tener *Fake Out*.
- **A20:** la causa de los `Invalid choice` era `Battle._pump`: la petición que acompaña a un rechazo contaba como respuesta a `default` y la jugada siguiente iba a una petición vieja. Quedan solo los rechazos legítimos por movimientos deshabilitados que la petición no avisa (2 en 750 partidas).
- **Medición:** heurístico nuevo frente al anterior 51,3 % (±3, 1.000 partidas), sin diferencia apreciable; frente a aleatorio 97,0 % (300). La v252 frente al heurístico nuevo: 58,2 % (±4, 600). MCTS frente al heurístico: 63 % con las correcciones y 56 % sin ellas (±7, 200 partidas cada uno, cada MCTS contra su propio heurístico); la diferencia no es concluyente.

### Datos, entrenamiento y servicio
| ID | Problema | Dónde | Prueba |
| :--- | :--- | :--- | :--- |
| A6 | `latest_snapshot` ordena `month` como texto y mezcla formatos: un snapshot offline (`local`) gana para siempre a los datos reales | `store.py:85-88` | R |
| A7 | El checkpoint no guarda versión de observación ni de vocabulario. Los ids salen de ordenar `dex.json`: regenerarlo puede desplazar todos los ids sin dar error si el tamaño coincide | `obs.py:28-39`, `checkpoints.py:23` | L |
| A8 | Solo se guardan los pesos: al reanudar se pierden Adam, Elo, ventanas de winrate y contador de pasos | `ppo.py:169` | L |
| A9 | En clúster, `updates=1e9` hace que `progress ≈ 0`: la entropía nunca se reduce | `run_learner.py:19`, `ppo.py:196` | L |
| A10 | `S3CheckpointStore` no poda (la doc dice que se conservan 30) y `list_objects_v2` no pagina a partir de 1.000 claves | `checkpoints.py:57-71` | L |
| A11 | El bot y la sesión no miran `tracker.error`: si Showdown rechaza una jugada, la partida se queda parada | `session.py:41-58` | L |
| A12 | Si el servidor no puede abrir la BD, desactiva la inferencia rival tragándose la excepción | `server.py:21-29` | L |
| A13 | Con PostgreSQL no hay `rollback` tras un error ni `commit` tras lecturas: el ETL en `--watch` puede quedar bloqueado | `store.py:43-48` | L |

**Estado (2026-12-23):** A6, A8, A9, A10 y A13 corregidos, con una prueba cada uno. A7, A11 y A12 se corrigieron antes (véase [modelo-b.md](modelo-b.md)). PostgreSQL y S3 reales siguen sin probarse. **24/12:** la parte de A5 sobre efectos y turnos restantes está resuelta en la observación (tarea 36 del [plan](tareas-vgc.md)). La calculadora sigue ignorando pantallas y campos (tarea 41).

### Analizador y frontend
| ID | Problema | Dónde | Prueba |
| :--- | :--- | :--- | :--- |
| A14 | "Cualquier Elo" envía `minElo=0`; la cadena `"0"` es verdadera y excluye las partidas sin Elo. Además se ocultan los Pokémon sin Elo | `api.ts:27, 74-79, 130-134` | L |
| A15 | El % de uso usa denominadores distintos en cada endpoint; el detalle de un Pokémon ignora los filtros | `api.ts:114, 214, 330` | L |
| A16 | Se ignora el rating de la línea `\|player\|`; se depende de `\|raw\|`, que probablemente llega tras `\|win\|`, cuando ya se ha guardado | `worker.ts:84-117` | ? |
| A17 | El ingestor pide la lista de salas **una sola vez**, entra en 3 por formato, no reconecta y nunca sale de las salas | `ingestor.ts:26-68` | L |
| A18 | `/api/teams/:team` está vacío y deja la petición colgada | `api.ts:369-371` | L |
| A19 | En `Teams.tsx`, tras un error no se vuelve a limpiar `error` ni a activar `loading`; sin cancelación de peticiones antiguas | `Teams.tsx:21-42` | L |

---

## 4. Incoherencias de diseño y documentación

1. **Dos juegos distintos.** El ingestor analiza `gen9championsvgc2026regma`; la IA entrena con `gen9vgc2024regg`. Hoy sus datos no son intercambiables. Hay que decidir cuál es el formato del proyecto.
2. **Docker.** `decisiones.md` §0 diseña la IA para no depender de Docker; el analizador lo necesita para arrancar.
3. **Dos APIs de meta** (Express y FastAPI) con modelos de datos distintos.
4. **Puertos en conflicto:** Grafana y la API Express usan el 3000; la `meta-api` usa el 8000, que es el puerto por defecto del Showdown local que busca el bot.
5. **GPU.** La guía propone añadir una GPU al learner, pero el código nunca mueve tensores a un dispositivo.
6. **Métricas.** Los workers locales heredan el mismo `METRICS_PORT` y chocarían; `run_local` no pasa telemetría al learner.
7. **"Sin pérdida de mensajes".** El learner hace ACK y borra antes de entrenar (`ppo.py:95`). Es aceptable en *on-policy*, pero conviene decirlo así.
8. **Config muerta o engañosa:** `BUS_DIR` no se usa y `config.py:11` habla de un "bus en fichero" que no existe; `ARCHETYPES` en `teams.py` tampoco se usa.
9. **README del analizador:** bloques de código mal cerrados; `npm run dev` no existe en la raíz (hay que entrar en `vgc-frontend`). `cors` está en `devDependencies` aunque se usa en ejecución.
10. **Dependencias Python** sin versiones fijadas; `boto3` solo aparece en el Dockerfile.

---

## 5. Mejoras de menor prioridad

- **Backend TS:** no compila con `tsc` (falta `"type": "module"` y hay accesos posiblemente `undefined`); funciona porque `tsx` no comprueba tipos. Centralizar endpoint, credenciales y URL de la cola.
- **Frontend:** URL de la API por variable de entorno, `encodeURIComponent` en el nombre del Pokémon, comprobar `response.ok` en `App.tsx`. La configuración del modo oscuro parece correcta ya (la nota pendiente no se ha comprobado en navegador).
- **Metodología:** `bench.py:44-47` alterna lados, pero A conserva siempre su equipo; convendría intercambiar equipos. El winrate por arquetipo mezcla self-play, FSP y heurístico.
- **Arquetipos:** solo miran movimientos, no habilidades. 57 de los 110 equipos "balanced" tienen una habilidad de clima (R).
- **Recompensa:** un cambio voluntario con daño no reinicia el contador de pasividad (`rewards.py:30-35`).
- **Robustez:** `Bridge.recv` no tenía *timeout* (corregido el 24/12/2026: a los 60 s sin respuesta cierra el simulador); `MemoryCache` no es segura entre hilos; `bt.turns` se calcula antes de avanzar (`battle.py:94`).
- **Diseño:** `heuristic.py:34` inserta movimientos ficticios en el dex global; `NeuralAgent` resiembra el RNG global de PyTorch; la lógica de cabezas está duplicada entre `model.py` y `export_onnx.py`.
- **Seguridad:** `docker-compose.yml` monta `docker.sock`; CORS abierto y sin autenticación; el bot acepta cualquier desafío; credenciales de ejemplo en Compose y K8s.
- **CI:** solo prueba Python. Añadir `tsc`, *lint* y *build* del frontend.
- **Higiene:** borrar `docs/planificación.md:Zone.Identifier`; decidir si `Notas.txt` y `VGC.docx` van al repositorio.

---

## 6. Decisión propuesta

**Corregir primero la base (C1–C3) y mantener los dos sistemas como módulos separados y explícitos, sin unificarlos todavía.**

### Opción A: monorepo con dos módulos independientes
| Dimensión | Valoración |
| :--- | :--- |
| Complejidad | Baja |
| Coste | Mover carpetas (`analyzer/`, `ai/`), README y CI por módulo |
| Escalabilidad | Igual que hoy |
| Conocimiento necesario | Ya se tiene |

**A favor:** barata, reversible, no bloquea las correcciones. **En contra:** se mantiene la duplicidad.

### Opción B: un plano de datos común
El ingestor guarda partidas en la misma PostgreSQL/SQLite que usa la IA; se retiran LocalStack, SQS y DynamoDB; una sola API.

| Dimensión | Valoración |
| :--- | :--- |
| Complejidad | Media |
| Coste | Reescribir persistencia y agregaciones del analizador |
| Escalabilidad | Mejor: SQL agrega sin recorrer toda la tabla |
| Conocimiento necesario | SQL, ya usado en la IA |

**A favor:** elimina Docker obligatorio y C5; aporta las repeticiones que D-01 dejó pendientes. **En contra:** se pierde la demostración de AWS como pieza de porfolio; exige resolver antes la diferencia de formatos.

### Opción C: reescribir el analizador en Python
| Dimensión | Valoración |
| :--- | :--- |
| Complejidad | Alta |
| Coste | Rehacer ingestor, worker y API |
| Escalabilidad | Similar a B |
| Conocimiento necesario | Ya se tiene |

**A favor:** un solo lenguaje de backend. **En contra:** mucho trabajo sin función nueva.

### Compromisos
A es lo correcto **ahora** porque los riesgos urgentes (perder código, estado de batalla erróneo) no dependen de la forma final. B es el destino recomendable si el analizador va a crecer (equipos top, Bo3, importación), porque casi todo lo de `Notas.txt` son consultas relacionales. C no compensa.

### Consecuencias
- Más fácil: probar, desplegar y razonar sobre cada sistema por separado.
- Más difícil: nada nuevo; la duplicidad queda registrada como deuda.
- A revisar: la elección A/B al decidir el formato oficial del proyecto.

---

## 7. Plan de acción

**Fase 0 — no perder trabajo**
1. [ ] Anclar las reglas de `.gitignore` (hecho) y hacer commit de la IA (pendiente) (C1).
2. [x] Proteger los checkpoints (C3).

**Fase 1 — corrección del estado de batalla**

3. [x] Formas del rival, *Commander*, *Ally Switch* y rechazos restantes (C2, A1, A2, A20), con un test por caso.
4. [x] `_committed` y `FRESH` (A3, A4).
5. [ ] Versionar observación y vocabulario en el checkpoint (A7).
6. [x] Volver a medir; reentrenar (run2); actualizar `resultados.md`. Se hizo sin el paso 5.

**Fase 2 — analizador**

7. [ ] Ingesta por partida terminada, paginación, filtros y denominadores (C4, C5, A14–A19).
8. [ ] Backend TS que compile y CI para TS y frontend.

**Fase 3 — antes de desplegar**

9. [ ] Arreglar Kubernetes y permisos, puertos y snapshot (C6, A6, A9, A10, A13).
10. [ ] Autenticación y secretos reales.

**Después**

11. [ ] Decidir el formato del proyecto y revisar la opción B.

## 8. No verificado

Docker, Compose, Kubernetes, PostgreSQL, Redis, MinIO, LocalStack, conexión real a Showdown y la interfaz en navegador. run2 se entrenó con las correcciones, pero no permite atribuirles ninguna mejora (una sola semilla; ver `resultados.md`). MCTS contra aleatorio y las 1.000 partidas de `bench_sim.py` no se han repetido.
