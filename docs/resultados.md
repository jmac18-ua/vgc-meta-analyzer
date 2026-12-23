# Resultados medidos y desviaciones respecto a `planificación.md`

Todas las cifras proceden de ejecuciones reales en el equipo de desarrollo (WSL2, ~3,7 GB RAM, sin GPU, sin Docker).
Los comandos para reproducirlas están en el `README.md`. Las decisiones que explican cada desviación están en
[`decisiones.md`](decisiones.md).

## Tabla resumen frente a las métricas de éxito del plan

Salvo donde se indica run2, las cifras son anteriores a las correcciones del 2026-12-05 (ver
[Reentrenamiento run2](#reentrenamiento-run2-2026-12-05)). El «0 elecciones rechazadas» de la fase 2 no cubre
*Commander* ni los movimientos deshabilitados que la petición no avisa.

| Fase | Métrica del plan | Resultado | Estado |
| :--- | :--- | :--- | :--- |
| 1 | BD actualizada automáticamente tras cada rotación mensual | ETL con modo `--watch N` (reintentos con *backoff*, búsqueda del último mes disponible) + `CronJob` en K8s. Probado con la descarga real de Smogon y offline; **el bucle periódico no se observó durante un mes** | ✅ implementado / parcial |
| 1 | API de sets p95 < 20 ms | **p95 = 4,0 ms** (p50 3,3 ms; 300 peticiones, `TestClient`, SQLite) | ✅ |
| 2 | Partidas completas sin errores de desincronización | **1.000 partidas con máscaras → 0 elecciones rechazadas** (`scripts/bench_sim.py`) | ✅ |
| 2 | 500–1.000 turnos/s por núcleo | Simulador desnudo: **726 turnos/s**. Pipeline completo (puente + tracker + máscaras + agente aleatorio): **≈ 210 turnos/s por proceso** | ⚠️ no alcanzado por proceso (D-08) |
| 3 | Winrate > 95 % vs aleatorio | Heurístico: **97,4 %** (1.000 partidas). MCTS: **96,0 %** (200 partidas) | ✅ |
| 3 | Decisión < 150 ms en CPU | Heurístico **1,7 ms** medio (p95 3,1 ms). MCTS (presupuesto 100 ms): **≈ 70 ms** medio, p95 ≈ 107 ms | ✅ |
| 3 | (informativo) MCTS vs heurístico | **64 %** (100 partidas): el MCTS aporta ventaja, pero el modelo abstracto es limitado (D-16) | — |
| 4 | Escalado lineal con más workers | 1 / 2 / 3 workers → **1,00× / 1,30× / 1,72×** decisiones/s (202 / 264 / 348) | ⚠️ sublineal en este host (D-21) |
| 4 | Sin pérdida de mensajes ni saturación de memoria | Tope de longitud + *backpressure* + ACK/XDEL, probado con `fakeredis`; `LocalBus` acotado | ✅ (Redis real sin probar) |
| 5 | Convergencia estable de entropía / value loss | Entropía 1,47 → 1,08 de forma monótona; value loss 0,307 → 0,277 (media de las 10 primeras vs 10 últimas actualizaciones); KL aproximado ≈ 0,02–0,04, sin colapso | ✅ |
| 5 | > 65–70 % vs heurístico | **60,3 %** determinista (181/300; IC95 ≈ 55–66 %) y 58,3 % muestreando. Parte de 36 % tras el BC. **Estadísticamente por encima del 50 %, pero NO alcanza el 65 %**. run2: **64,0 %** determinista (640/1000) | ❌ no alcanzado |
| 6 | Forward ONNX < 5 ms | **0,26 ms** (tronco, CPU, 1 hilo) | ✅ |
| 6 | Latencia extremo a extremo p99 < 100 ms | **p50 3,2 ms · p95 3,8 ms · p99 5,1 ms** (317 decisiones, uvicorn + WebSocket real por loopback); un máximo aislado de 40,8 ms por calentamiento | ✅ |
| 6 | Reproducible con un comando (`docker compose up`) | Artefactos escritos, **no ejecutados** (D-24b) | ⚠️ sin verificar |

## Qué NO se ha podido verificar (honestidad)

* Docker, Docker Compose, Kubernetes, la imagen multi-stage y el workflow de GitHub Actions: sólo validados como YAML.
* PostgreSQL real, Redis real (caché y Streams) y MinIO/S3: el código existe; las pruebas usan SQLite, `fakeredis` y disco.
* El bot contra un servidor de Pokémon Showdown real (login/desafíos): no se ejecutó.
* Escalado multi-nodo y entrenamiento en GPU.
* Ingesta de repeticiones públicas (decisión D-01) y equipos de torneo verificados (D-07).
* *Open Team Sheets*: el entorno es de hoja cerrada (D-10).

## Fase 5 — entrenamiento (detalle)

Procedimiento (todo en CPU, 2 workers, `python -m vgc_ai.train.run_local`; ≈ 85 min de reloj en total):

1. **Clonación de comportamiento** desde el heurístico: 3.500 partidas → 56.700 decisiones (146 s), 7 épocas. Política determinista resultante: **36 % vs heurístico** (80 partidas) — peor que el experto, como es habitual en BC.
2. **PPO con Action Masking**, 3 tandas encadenadas con `--resume` (251 actualizaciones, **312.003 decisiones**, lotes de 3.072):
   * 1–82 (mezcla 60 % self-play / 25 % FSP / 15 % heurístico) → la ejecución se interrumpió en v82 por un **NaN** (un minibatch final de 1 muestra daba `std()=NaN` al normalizar ventajas). Se corrigió (normalización a nivel de lote + guarda contra pérdidas no finitas + test de regresión) y se reanudó desde el checkpoint v82, que estaba intacto.
   * 83–152 (30/10/60) y 153–252 (20/10/70): más peso al heurístico como rival, que es la métrica que se quiere batir.
3. **Evaluación final (v252, 300 partidas, equipos y lados alternados):**

| Rival | Política | Winrate | Victorias |
| :--- | :--- | :--- | :--- |
| Heurístico | determinista (argmax) | **60,3 %** | 181/300 |
| Heurístico | muestreada | 58,3 % | 175/300 |
| Aleatorio | determinista | **100 %** | 100/100 |
| Heurístico (checkpoint v152, 200 partidas) | determinista / muestreada | 55,0 % / 59,0 % | 110/200 · 118/200 |

Otras métricas internas al final (`runs/run1/metrics.jsonl`): **Elo interno 1.029** (heurístico anclado en 1.000), varianza explicada del valor 0,40, `approx_kl` 0,020.
Winrate por arquetipo (ventana de 200 partidas, ruidoso): balanced 57 %, trick-room 60 %, tailwind 46 %, sun 44 %, rain 35 %.
Teracristalización: la política aprendió a teracristalizar **en la primera decisión de combate en el 88 % de los casos** y casi nunca después (≤ 5 %), a diferencia del heurístico, que espera al turno ≥ 2.

**Por qué no se llegó al 65 % (hipótesis, no contrastadas).** (i) El presupuesto es ~300 k decisiones, muy poco para PPO con información oculta. (ii) El heurístico es un rival fuerte para su coste: usa la misma calculadora de daño que la red recibe como *feature*, y la política BC de partida ya le imita sólo en parte. (iii) La recompensa es escasa (partidas de ~5 turnos). La mejora entre v152 (55–59 %) y v252 (58–60 %) es pequeña y está dentro del intervalo de confianza, así que **no hay evidencia de que más iteraciones del mismo procedimiento bastaran**; harían falta más cómputo, o cambios (p. ej. más datos de BC, reward shaping distinto) que no se han probado.

## Reentrenamiento run2 (2026-12-05)

Tras corregir el estado de batalla y el heurístico ([`revision-arquitectura.md`](revision-arquitectura.md): C2, A1–A4, A20)
se entrenó un run nuevo hasta la v252 (251 actualizaciones, **310.401 decisiones**, ≈ 2 h de reloj en el mismo equipo).
`run1` no se ha modificado.

Calendario: BC con 3.500 partidas y 7 épocas (56.729 decisiones), y tres tandas de PPO con `--updates 81`, `70` y `100`
(`--resume` en la segunda y la tercera; `VGC_MIX` = `0.3,0.1,0.6` y `0.2,0.1,0.7`). El script exacto, el pool y la salida
de la evaluación están en `runs/run2/` (local, no versionado).

Los dos checkpoints v252 evaluados con el **código corregido** y el mismo pool (IC95 entre paréntesis):

| Prueba | Partidas | run1 | run2 |
| :--- | :--- | :--- | :--- |
| vs heurístico, determinista | 1.000 | 59,1 % (±3,0) | **64,0 %** (±3,0) |
| vs heurístico, muestreada | 1.000 | 57,8 % (±3,1) | 61,2 % (±3,0) |
| vs aleatorio, determinista | 200 | 98,0 % (±1,9) | 97,0 % (±2,4) |

Enfrentamiento directo, con equipos y lados intercambiados (winrate de run2): **49,8 %** determinista y **47,9 %**
muestreada (1.000 partidas cada uno, ±3,1).

Curvas de run2: entropía 1,48 → 0,91; value loss 0,288 → 0,272 (media de las 10 primeras y 10 últimas actualizaciones);
KL aproximado con mediana 0,027 y máximo 0,069; varianza explicada final 0,41; Elo interno medio de las 10 últimas 1.043
(run1: 1.050). Teracristaliza en la primera decisión de combate en el 84 % de los casos (run1: 88 %).

**Lectura.**

* run2 rinde algo más contra el heurístico (+4,9 puntos en determinista; +3,4 muestreada, dentro del margen de error),
  pero **no es más fuerte en el enfrentamiento directo**.
* **El objetivo de > 65–70 % sigue sin alcanzarse.**
* **No se puede atribuir la diferencia a las correcciones.** Hay una sola semilla de entrenamiento por condición, y run2
  no es una réplica exacta de run1: `rewards.py`, `bc.py` y `ppo.py` se modificaron mientras run1 entrenaba, y
  `data/pool.json` se reescribió después (no se puede comprobar que fuera idéntico). Sin historial de git de entonces no
  se sabe qué cambió.
* Los rechazos que se observan en la evaluación son movimientos deshabilitados que la petición no avisa (en las 1.000
  partidas de run1 muestreada, 15 de 15, todos *Protect*; el pool tiene 5 sets con *Imprison*).

El modelo exportado para inferencia no se ha cambiado.

## Fase 6 — inferencia (detalle)

* ONNX (2 grafos, `models/latest/`): `g1` 1,3 MB, `g2` 99 kB; paridad con PyTorch < 1e-3.
* Forward del tronco: **0,26 ms** (FP32) — INT8 idéntico en tiempo y con 98,6 % de acuerdo en la acción argmax (|ΔV| medio 0,016), por eso FP32 es el valor por defecto (D-26).
* Servidor WebSocket real (`scripts/bench_serve.py`, 40 partidas jugadas con el servidor como jugador 1 contra aleatorio): decisiones **317**, e2e **p50 3,2 ms / p95 3,8 ms / p99 5,1 ms**, tiempo en servidor p99 3,4 ms; **39/40 victorias** y 0 jugadas rechazadas por Showdown.
* Los modos *copiloto* (top-3 jugadas + V(s) + inferencia de sets rival) y *bot* comparten la misma sesión; el modo bot contra un servidor Showdown real **no se ha probado** (D-28).
