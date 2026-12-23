# Guía de despliegue

Dos entornos: **local de desarrollo** (sin Docker, verificado en este equipo) y **producción**
(Docker Compose en un host, o Kubernetes). Los artefactos de producción **no se han ejecutado**
(ver [`decisiones.md`](decisiones.md) D-24b): trátalos como una base revisada, no como probada, y sigue la
sección "Lista de comprobación previa" antes de exponer nada.

## 1. Arquitectura que se despliega

```
 Smogon ──► etl ──► PostgreSQL ─► meta-api (:8000)
              └──► pool.json (volumen compartido)
                         │
   workers (N) ──► Redis Streams ──► learner ──► checkpoints (MinIO/S3) ──► export ONNX ──► server (:8001, WS)
   (Node+Python)      (bus)          (PyTorch)          ▲ recarga en caliente (workers)        │
                                                                    Prometheus ◄── /metrics ◄──┘ ──► Grafana
```

| Componente | Imagen (`--target`) | Puerto | Estado |
| :--- | :--- | :--- | :--- |
| ETL Smogon | `etl` | — | un proceso `--watch 24` (o CronJob en K8s) |
| API del meta | `meta-api` | 8000 | sin estado |
| Worker self-play | `worker` | 9100 (métricas) | escalable; ~1 núcleo y ~300–500 MB cada uno |
| Learner PPO | `learner` | 9101 (métricas) | **una sola réplica** (consume el stream con un único consumidor) |
| Servidor de inferencia | `server` | 8001 (HTTP+WS) | sin estado, escalable |

---

## 2. Entorno local de desarrollo (sin Docker)

### 2.1 Requisitos

* Linux/WSL2/macOS, **Python ≥ 3.10**, **Node ≥ 20**, `git`, `curl`.
* ≥ 4 GB de RAM libres. No hace falta GPU.

### 2.2 Instalación

```bash
git clone <repo> && cd vgc
python3 -m venv .venv && source .venv/bin/activate
pip install --index-url https://download.pytorch.org/whl/cpu torch
pip install -e ".[serve,cluster,dev]" fakeredis pyyaml
npm ci --prefix sim            # instala el simulador oficial de Showdown (sim/node_modules)
```

### 2.3 Datos (Fase 1)

```bash
python -m vgc_ai.data.etl                          # descarga el último Chaos JSON de Smogon
# sin red: python -m vgc_ai.data.etl --file tests/fixtures/chaos.json --month local
```

Crea `data/vgc.db` (SQLite) y `data/pool.json` (equipos). Para la API del meta:

```bash
uvicorn --factory vgc_ai.data.api:app --port 8000
curl "localhost:8000/meta/usage?limit=5"
curl "localhost:8000/pokemon/Incineroar/infer?moves=fakeout&item=sitrusberry"
```

### 2.4 Verificación

```bash
pytest -q                                          # 28 tests (usa el simulador real), ~10 s
python scripts/bench_sim.py --games 200 --procs 1
python -m vgc_ai.agents.bench heuristic random --games 100
```

### 2.5 Entrenar y servir

```bash
python -m vgc_ai.train.run_local --run run1 --workers 2     # BC + PPO; checkpoints en checkpoints/run1
python -m vgc_ai.train.run_local --run run1 --resume --workers 2 --updates 100   # continuar
python -m vgc_ai.train.evaluate --run run1 --vs heuristic --games 200

python -m vgc_ai.serve.export_onnx --run run1 --out models/latest
uvicorn --factory vgc_ai.serve.server:create_app --port 8001
python scripts/bench_serve.py --games 20                    # latencia e2e (arranca su propio servidor en :8011)
```

Prueba manual del WebSocket (copiloto): conecta a `ws://localhost:8001/ws/copilot`, envía
`{"type":"start","side":"p1"}` y luego `{"type":"chunk","lines":[...]}` con las líneas del protocolo de
Showdown (incluida `|request|…`). Respuesta: `suggestion` con `options` (top-3), `win_prob`, `opponent`, `latency_ms`.

### 2.6 Practicar contra el bot en un servidor local de Showdown

Necesitas `models/latest` (paso 2.5) y `data/pool.json` (paso 2.3). Tres procesos, cada uno en su terminal (WSL):

```bash
# 1) Servidor de Showdown, sin comprobaciones de seguridad (solo para uso local). La primera vez tarda ~20 s
cd sim/node_modules/pokemon-showdown && mkdir -p logs/repl
node pokemon-showdown start --no-security

# 2) Bot: inicia sesión sin token, acepta los desafíos y juega con el modelo. Equipo del bot = el N del pool
python -m vgc_ai.serve.showdown_bot --pool-team 3
```

3) Tú juegas desde el cliente web oficial apuntado a tu servidor: `https://play.pokemonshowdown.com/~~127.0.0.1:8000`.
Elige un nombre (sin contraseña), crea o importa un equipo para **[Gen 9] VGC 2024 Reg G** y, en el chat, escribe
`/challenge vgc-ai-bot, gen9vgc2024regg`. El bot escribe `desafío de …: aceptado` y juega hasta el final; luego queda
esperando otro desafío. Para pararlo: `Ctrl+C`.

**Estado de la verificación.** Probado: servidor local + bot + un jugador de prueba por WebSocket (el bot acepta, juega
la partida completa y la gana). **No probado:** el cliente web (el navegador integrado de la app no alcanza
`localhost`). Si el cliente dice «Couldn't connect», usa `127.0.0.1` y no `localhost` (con la red *mirrored* de WSL,
`localhost` puede resolver a IPv6 y expirar) y permite el acceso a la red local si el navegador lo pide.

Notas:

* Con `--no-security` cualquiera que alcance el puerto 8000 entra sin contraseña: no lo expongas fuera de tu equipo.
* El modelo se entrenó con equipos de Smogon de `gen9vgc2024regg`, nivel 50 y 4 Pokémon por partida, y asumiendo *hoja
  cerrada*; ese formato en Showdown es de *hoja abierta*, así que el bot no usa lo que ve en la hoja del rival.
* Para jugar contra otro modelo: `python -m vgc_ai.serve.export_onnx --run run2 --out models/run2` y
  `--model models/run2` en el bot.
* Si el servidor local avisa de que tu IP está bloqueada por ser un proxy, es un aviso de Showdown para `127.0.0.1`;
  no impidió desafiar ni jugar en la prueba.

### 2.7 Cuidado con los recursos (importante en tu equipo)

* Usa **2 workers como máximo** (`--workers 2`); el escalado medido es sublineal y cada worker es Python + Node.
* No lances a la vez entrenamiento y benchmarks de latencia: se contaminan mutuamente.
* Los procesos Node hijos mueren al cerrar su stdin; si abortas con `kill -9`, comprueba con
  `pgrep -af bridge.js` y mata los huérfanos. Evita `pkill -f` con patrones que casen con tu propia shell.
* Parar un entrenamiento: `Ctrl+C` en el proceso `run_local`; reanuda con `--resume`.

### 2.8 Variables de entorno útiles

| Variable | Por defecto | Efecto |
| :--- | :--- | :--- |
| `DATABASE_URL` | `sqlite:///data/vgc.db` | `postgresql://…` para Postgres |
| `REDIS_URL` | vacío | si se define: caché Redis y bus Redis Streams |
| `VGC_STATS_FORMAT` / `VGC_STATS_CUTOFF` | `gen9vgc2024regg` / `1760` | formato y corte de Smogon |
| `VGC_POOL` | `data/pool.json` | dónde escribe el ETL / leen los workers |
| `VGC_CHECKPOINT_DIR` | `checkpoints/` | checkpoints locales |
| `S3_BUCKET`, `S3_ENDPOINT` | vacío | checkpoints en S3/MinIO (también para `export_onnx`) |
| `VGC_MODEL_DIR` | `models/latest` | modelo ONNX que carga el servidor |
| `VGC_QUANTIZE` | `0` | `1` = usar INT8 (no acelera; ver D-26) |
| `VGC_MIX` | `0.6,0.25,0.15` | mezcla self-play / FSP / heurístico de los workers locales |
| `METRICS_PORT` | vacío | expone Prometheus en workers/learner |

---

## 3. Producción

### 3.1 Antes de empezar: lista de comprobación previa

Cosas que **faltan o hay que decidir** (no están resueltas por el código):

1. **Probar las imágenes y el stack.** Nunca se han construido. Haz primero un `docker build` de cada target y un
   `compose up` en una máquina de pruebas con recursos holgados, no en tu portátil de desarrollo.
2. **Autenticación.** El servidor WebSocket y las APIs **no tienen autenticación ni límite de tasa**. Ponlos detrás de
   un proxy inverso con TLS y auth (token/API key/mTLS) y limita conexiones por IP.
3. **Credenciales.** `compose.yaml` y `00-infra.yaml` usan contraseñas de ejemplo (`vgc/vgc`, `minio/minio12345`).
   Cámbialas y usa Docker secrets / Secrets de K8s gestionados (Sealed Secrets, External Secrets, Vault).
4. **Exportación a ONNX no automatizada.** Tras entrenar hay que ejecutar `export_onnx` (con `S3_BUCKET` definido lee de
   MinIO/S3) y dejar `g1.onnx`/`g2.onnx` en el volumen `models` que monta el servidor. Recomendado: un Job/CronJob
   que lo haga al publicarse un checkpoint y reinicie el servidor.
5. **PostgreSQL y Redis reales nunca se han ejercitado** (los tests usan SQLite y `fakeredis`). Valida el ETL y la API contra
   Postgres antes de confiar en ellos.
6. **Un solo learner.** No escales `learner` a más de 1 réplica.
7. **Persistencia de Redis desactivada** (`--save ""`): si Redis se reinicia, se pierden trayectorias en vuelo. Es aceptable
   (datos on-policy desechables) pero no lo uses para nada más.

### 3.2 Opción A — Docker Compose en un host

Requisitos: Docker ≥ 24 con Compose v2; recomendado ≥ 8 GB de RAM y 4 núcleos para 2 workers + learner + servicios.

```bash
# 1) construir (la primera vez tarda: torch CPU + Node)
docker compose -f deploy/compose.yaml build

# 2) levantar la infraestructura y los datos
docker compose -f deploy/compose.yaml up -d redis postgres minio minio-init
docker compose -f deploy/compose.yaml up -d etl meta-api
docker compose -f deploy/compose.yaml logs -f etl            # espera "snapshot N ... ingerido"

# 3) entrenamiento (empieza con 2 réplicas; sube con cuidado)
docker compose -f deploy/compose.yaml up -d learner worker
docker compose -f deploy/compose.yaml up -d --scale worker=4 worker

# 4) tras tener un checkpoint decente: exportar y servir
docker compose -f deploy/compose.yaml run --rm --entrypoint python learner -m vgc_ai.serve.export_onnx --out /models/latest
docker compose -f deploy/compose.yaml up -d server prometheus grafana
```

> En el paso 4 el comando `run` no monta el volumen `models`: añade `-v vgc_models:/models` (el nombre real del volumen es
> `<proyecto>_models`, véase `docker volume ls`) o monta un directorio del host en `server` y `learner`. Es uno de los
> detalles a validar en la primera prueba (punto 1 de la lista).

URLs: API meta `:8000`, WebSocket/health/metrics `:8001`, Prometheus `:9090`, Grafana `:3000` (dashboard "VGC AI"
auto-provisionado), consola MinIO `:9001`.

**Comprobaciones tras el despliegue**

```bash
curl localhost:8000/health && curl localhost:8001/health
curl -s localhost:8001/metrics | grep vgc_inference_latency
docker compose -f deploy/compose.yaml logs --tail 20 learner   # debe mostrar "learner vN steps=…"
```
En Prometheus (`/targets`) deben estar *UP* `server`, `learner` y los `workers`. En Grafana, `vgc_experience_lag`
cerca de 0 indica que el learner va al ritmo; si crece sin parar, hay demasiados workers para un learner.

### 3.3 Opción B — Kubernetes

Manifiestos en `deploy/k8s/` (namespace `vgc`, Redis, Postgres StatefulSet, MinIO, workers con HPA, learner, CronJob de ETL,
servidor).

```bash
# 1) publicar imágenes (el workflow de CI lo hace en main) o construirlas a mano
for t in worker learner server meta-api etl; do
  docker build -f deploy/Dockerfile --target $t -t REGISTRY/vgc-$t:1.0 . && docker push REGISTRY/vgc-$t:1.0
done

# 2) sustituir REGISTRY y la etiqueta, revisar secretos y aplicar
sed -i 's#REGISTRY/#ghcr.io/<owner>/<repo>/#; s#:latest#:1.0#' deploy/k8s/10-apps.yaml
kubectl apply -k deploy/k8s
kubectl -n vgc get pods -w
```

Notas específicas:

* **Fija el tag** de imagen (no `latest`) para despliegues reproducibles y *rollbacks*.
* `pool-data` es un PVC `ReadWriteOnce`: workers y ETL deben compartirlo; en un clúster multinodo usa `ReadWriteMany`
  (NFS/EFS/CephFS) o publica `pool.json` en MinIO y léelo al arrancar.
* El HPA escala `worker` por CPU (2–32). El consumo del stream es de **un** learner: vigila `vgc_experience_lag` y el
  *backpressure* (los workers se frenan solos cuando el stream llega a 5.000 mensajes).
* Con GPU: añade `nvidia.com/gpu: 1` al learner e instala la variante CUDA de PyTorch en la imagen.
* Expón `server` con un `Ingress` con TLS (WebSocket requiere *upgrade* y *timeouts* largos) y autenticación.
* Prometheus: despliega *kube-prometheus-stack* y usa las anotaciones `prometheus.io/*` ya puestas, o convierte a
  `ServiceMonitor`. Importa `deploy/grafana/dashboards/vgc.json`.

### 3.4 Operación

| Tarea | Cómo |
| :--- | :--- |
| Actualizar el meta | El ETL corre cada 24 h (`--watch 24`) / CronJob mensual. Nuevo snapshot ⇒ nuevo pool; los workers lo leen al reiniciarse. |
| Publicar un modelo nuevo | `export_onnx` desde S3 → volumen `models` → reiniciar `server` (rolling). Valida antes con `scripts/bench_serve.py` y `evaluate`. |
| Rollback de modelo | Los checkpoints están versionados (`ckpt_000NNN.pt`, se conservan 30). Exporta una versión anterior con `--version N`. |
| Reanudar entrenamiento | El learner arranca desde el último checkpoint de S3 (`latest.json`). |
| Escalar | Workers: `--scale`/HPA. Servidor: réplicas (sin estado, afinidad por conexión WS). |
| Backups | Postgres (`pg_dump` periódico) y el bucket de checkpoints. Redis no necesita backup. |
| Logs/alertas | Alertas sugeridas: `vgc_experience_lag` creciente, p99 de `vgc_inference_latency_seconds` > 100 ms, workers caídos, Elo/winrate regresando. |

### 3.5 Seguridad mínima en producción

* TLS extremo a extremo (WSS) y autenticación delante de `server` y `meta-api`.
* Contenedores sin root (ya lo hace el Dockerfile), `readOnlyRootFilesystem` y *NetworkPolicies* que sólo permitan
  workers→Redis, learner→Redis/MinIO, server→Postgres.
* No expongas Redis, Postgres, MinIO ni los puertos de métricas fuera del clúster.
* El bot (`vgc_ai.serve.showdown_bot`) abre conexiones salientes a un servidor de Showdown: respeta sus reglas de uso
  y no lo ejecutes en la ladder pública sin comprobar sus términos.

### 3.6 Resolución de problemas

| Síntoma | Causa probable |
| :--- | :--- |
| Workers arrancan y no publican | `VGC_POOL` no apunta a un `pool.json` existente (el ETL debe haber terminado) o Redis inaccesible. |
| `FileNotFoundError: ckpt_…` en workers | Checkpoint referido por el *matchmaker* ya rotado (se conservan 30): reinicia el worker. |
| `ValueError … logits … nan` en el learner | Usa la versión con normalización de ventajas a nivel de lote (corregido; hay test de regresión). |
| `/ws/*` responde pero sin sugerencias | El mensaje `chunk` no incluye un `|request|` nuevo, o el `side` de `start` no es el tuyo. |
| Latencia alta del servidor | Varias réplicas compartiendo núcleo: limita `OMP_NUM_THREADS=1` y reserva CPU por pod. |
| Node/`bridge.js` no encontrado | `VGC_SIM_DIR` debe apuntar al directorio con `bridge.js` y `node_modules` (en la imagen: `/app/sim`). |
