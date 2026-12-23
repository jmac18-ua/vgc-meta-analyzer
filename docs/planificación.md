# Planificación Técnica: Desarrollo de una IA Competitiva para Pokémon VGC

## 1. Visión General y Objetivos del Proyecto

El objetivo de este proyecto es diseñar, implementar y desplegar un sistema completo de Inteligencia Artificial capaz de jugar y analizar combates competitivos de **Pokémon VGC** (formato dobles 2v2, selección de 4 de 6 Pokémon en *Team Preview*, mecánicas generacionales y gestión de información imperfecta).

Desde el punto de vista de la **ingeniería informática**, el proyecto está concebido no solo como un experimento de Aprendizaje por Refuerzo (*Reinforcement Learning*), sino como una **arquitectura distribuida de alto rendimiento** que demuestra competencias clave en:
* Ingeniería de datos y pipelines ETL asíncronos.
* Simulación paralela de alta velocidad y comunicación entre procesos de baja latencia.
* Orquestación de contenedores y procesamiento distribuido basado en colas de eventos.
* Entrenamiento de modelos con restricciones complejas (*Action Masking*) e inferencia en tiempo real mediante WebSockets.

---

## 2. Arquitectura Global del Sistema

El sistema se divide en cuatro planos desacoplados que evolucionan de forma incremental:

1. **Plano de Datos (*Data & Metagame Plane*):** Ingesta automatizada de estadísticas de uso (Smogon) y repeticiones públicas (Pokémon Showdown) hacia PostgreSQL y Redis.
2. **Plano de Simulación (*Simulation Plane*):** Clúster de contenedores *headless* de Pokémon Showdown comunicados mediante *pipes*/Unix Sockets con agentes de control.
3. **Plano de Entrenamiento (*Training Plane*):** Bus de experiencias desacoplado (Redis Streams / Apache Kafka) que alimenta a un nodo entrenador en PyTorch (*Self-Play* distribuido).
4. **Plano de Inferencia (*Serving & Observability Plane*):** Servicio de baja latencia (FastAPI/Go + ONNX + WebSockets) para jugar o asistir en tiempo real, monitorizado con Prometheus y Grafana.

---

## 3. Resumen de Fases y Entregables

| Fase | Objetivo Principal | Stack Tecnológico Sugerido | Entregable Verificable (Porfolio/CV) |
| :--- | :--- | :--- | :--- |
| **Fase 1** | Pipeline de datos y normalización del *Metagame* | Python/Go, PostgreSQL, Redis, RabbitMQ/Kafka | API REST de estadísticas del meta y generador de *pools* de equipos |
| **Fase 2** | Entorno de simulación *headless* y espacio de estados | Node.js (Showdown), Python (`poke-env`/sockets), gRPC | Motor capaz de simular miles de turnos/segundo sin interfaz gráfica |
| **Fase 3** | Agente *Baseline* (Heurística + Búsqueda en Árbol) | Python/Rust, `@smogon/calc`, MCTS | Bot determinista/probabilístico que vence a agentes aleatorios |
| **Fase 4** | Clúster distribuido de *Self-Play* | Docker, Kubernetes (K3s/ECS), Redis Streams/Kafka | Clúster de *workers* generando trayectorias de combate en paralelo |
| **Fase 5** | Entrenamiento de la IA (Aprendizaje por Refuerzo) | PyTorch, CleanRL / Ray RLlib (PPO + *Action Masking*) | Modelo neuronal que supera el *winrate* del agente heurístico |
| **Fase 6** | Inferencia en tiempo real, WebSockets y observabilidad | ONNX Runtime, FastAPI/Go, WebSockets, Prometheus, Grafana | Copiloto o bot en vivo con latencia $< 100\text{ ms}$ por turno |

---

## 4. Desarrollo Detallado por Fases

### Fase 1: Pipeline de Datos y Normalización del *Metagame*

Antes de entrenar cualquier agente, es necesario disponer de un conjunto representativo de equipos competitivos reales y de distribuciones probabilísticas para inferir objetos, habilidades y movimientos ocultos en partidas de *ladder*.

#### 1.1. Tareas y Procesos
* **Ingesta automatizada (ETL):** Implementar un *worker* programado (cron/Celery/Go worker) que descargue periódicamente los volcados mensuales de estadísticas de uso de Smogon (formato Chaos JSON) y las repeticiones públicas de combates VGC de Pokémon Showdown.
* **Modelado relacional y caché:**
  * Diseñar el esquema en **PostgreSQL** almacenando Pokémon, movimientos, objetos, habilidades, naturalezas, distribuciones de EVs, teratipos más frecuentes y sinergias de parejas (*cores*).
  * Implementar una capa de caché en **Redis** para consultas de alta frecuencia (por ejemplo, dado un Pokémon y un daño recibido, devolver los sets más probables en menos de $5\text{ ms}$).
* **Generador de *pools* de equipos:** Desarrollar un módulo exportador que genere cientos de equipos válidos en formato *packed* de Showdown a partir de equipos de torneos verificados y arquetipos del meta actual.

#### 1.2. Métricas de Éxito
* Base de datos actualizada automáticamente tras cada rotación de estadísticas mensual.
* Tiempo de respuesta de la API de consulta de sets $< 20\text{ ms}$ (p95).

---

### Fase 2: Motor de Simulación *Headless* y Representación del Estado

El núcleo del rendimiento del proyecto reside en desacoplar la lógica oficial de combate de Pokémon Showdown de su interfaz web para ejecutar simulaciones masivas por CPU.

#### 2.1. Tareas y Procesos
* **Despliegue de Pokémon Showdown local:** Clonar el repositorio oficial `pokemon-showdown` y configurar su ejecutable CLI (`./pokemon-showdown simulate-battle`) desactivando temporizadores, logs verbosos y validaciones redundantes durante el entrenamiento.
* **Puente de comunicación de baja latencia:** Conectar los procesos de Node.js (simulador) con el motor de IA (Python o Rust) mediante **Unix Domain Sockets**, tuberías estándar (`stdin`/`stdout`) o **gRPC**, evitando la sobrecarga de HTTP/REST en el bucle interno de simulación.
* **Codificación del Espacio de Estados (*Observation Space*):** Traducir los mensajes del protocolo de Showdown (`|switch|`, `|move|`, `|-damage|`, `|-boost|`, `|-weather|`, etc.) a un tensor numérico normalizado que capture:
  * **Estado propio y rival (4 vs 4 activos en combate):** PS porcentuales ($[0, 1]$), tipos actuales (incluyendo estado de Teracristalización), modificadores de estadísticas (escalados de $-6$ a $+6$), estados alterados (parálisis, quemadura, sueño, etc.), objetos equipados y movimientos revelados.
  * **Estado global del campo:** Turnos restantes de clima (sol, lluvia, arena, nieve), terreno (eléctrico, psíquico, hierba, niebla), *Trick Room*, *Tailwind*, *Reflect*, *Light Screen* y *Aurora Veil*.
  * **Información histórica reciente:** Último movimiento ejecutado por cada Pokémon en campo (crucial para predecir *Protect*, *Fake Out* o bloqueos por *Encore* / objetos *Choice*).
* **Espacio de Acciones y *Action Masking*:**
  * Modelar las decisiones simultáneas de VGC:
    1. *Fase de Team Preview:* Selección de 4 de los 6 Pokémon y orden de salida (2 iniciales + 2 en banca).
    2. *Fase de Combate:* Acción combinada para el Slot A y el Slot B (movimiento 1–4 + objetivo, cambio a reserva 1–2, y bandera booleana de Teracristalización).
  * **Implementación estricta de *Action Masking*:** Generar en cada turno un vector binario que invalide todas las acciones ilegales (movimientos sin PP, bloqueados por *Taunt*, *Encore*, *Disable* o *Assault Vest*, cambios cuando está atrapado, o Teracristalización ya consumida).

#### 2.2. Métricas de Éxito
* Ejecución de partidas completas de principio a fin sin errores de desincronización de protocolo.
* Rendimiento mínimo de $500$ a $1.000$ turnos simulados por segundo por núcleo de CPU.

---

### Fase 3: Agente *Baseline* (Heurística + Búsqueda en Árbol)

Antes de introducir redes neuronales, se construye un agente determinista/probabilístico que sirva tanto de banco de pruebas para el simulador como de rival de referencia (*sparring*) para medir el progreso real de la IA.

#### 3.1. Tareas y Procesos
* **Integración de calculadora de daño:** Conectar el motor con `@smogon/calc` (o una librería nativa rápida en Rust/Python) para calcular el daño mínimo, medio y máximo de cada movimiento disponible frente a los Pokémon activos del rival.
* **Función de evaluación heurística:** Diseñar una puntuación estática del estado del tablero ponderando:
  * Diferencial de PS restantes y Pokémon vivos.
  * Ventaja de velocidad efectiva (*Speed Control* considerando *Tailwind*, *Trick Room* y parálisis).
  * Cambios netos de estadísticas (*boosts*) y estados alterados activos.
* **Búsqueda en Árbol (MCTS — *Monte Carlo Tree Search*):**
  * Implementar un algoritmo MCTS adaptado a juegos simultáneos (*Simultaneous Move MCTS* o *Exp3/UCB1*).
  * En formato **Open Team Sheets** (hoja abierta), el árbol simula directamente con los sets conocidos. En formato **Closed Team Sheets** (hoja cerrada), aplicar *Determinized MCTS*: muestrear $N$ posibles configuraciones de objetos/movimientos rivales usando las probabilidades de la base de datos de la Fase 1.
* **Suite de Benchmarking:** Ejecutar $1.000$ combates contra un bot aleatorio y registrar tasa de victoria (*winrate*), duración media en turnos y latencia de decisión.

#### 3.2. Métricas de Éxito
* *Winrate* $> 95\%$ frente a agentes aleatorios.
* Tiempo medio de decisión por turno $< 150\text{ ms}$ en CPU.

---

### Fase 4: Arquitectura Distribuida de *Self-Play*

Esta fase transforma el motor local en un sistema distribuido escalable capaz de generar millones de turnos de experiencia de forma paralela y tolerante a fallos.

#### 4.1. Tareas y Procesos
* **Contenerización de *Workers*:** Crear una imagen **Docker** mínima (multi-stage build) que incluya el simulador *headless* de Showdown, el codificador de estados y el cliente de inferencia ligera.
* **Orquestación de simulación paralela:**
  * Desplegar $N$ réplicas de *workers* mediante Docker Compose (en desarrollo) o **Kubernetes** (K3s en servidor propio / EKS / GKE).
  * Configurar un gestor de emparejamientos (*Matchmaker*) que asigne partidas mezclando:
    * *Self-Play* actual (versión $v_t$ vs $v_t$).
    * *Fictitious Self-Play* (versión $v_t$ contra versiones históricas $v_{t-k}$ para evitar ciclos de olvido catastrófico).
    * Partidas de evaluación continua contra el agente heurístico de la Fase 3.
* **Bus de experiencias desacoplado:**
  * Cada *worker* serializa las transiciones $(s_t, m_t, a_t, r_t, s_{t+1}, done)$ en formato binario compacto (MessagePack / Protobuf) y las publica en **Redis Streams** o **Apache Kafka**.
  * Esta separación desacopla completamente la velocidad de simulación (limitada por CPU) de la velocidad de entrenamiento (limitada por GPU).

#### 4.2. Métricas de Éxito
* Escalado lineal del *throughput* de simulación al añadir nuevos contenedores *worker*.
* Latencia de publicación y consumo de lotes de experiencias sin pérdida de mensajes ni saturación de memoria.

---

### Fase 5: Entrenamiento del Modelo de Aprendizaje por Refuerzo (RL)

Con los datos estructurados fluyendo desde el clúster, se entrena la red neuronal que actuará como política de decisión ($\pi_\theta$) y estimador de valor ($V_\phi$).

#### 5.1. Tareas y Procesos
* **Ingeniería de Recompensas (*Reward Shaping*):**
  * **Recompensa terminal:** $+1.0$ por victoria, $-1.0$ por derrota, $0.0$ por empate.
  * **Recompensas intermedias densas (de baja magnitud para no distorsionar la estrategia óptima):**
    * $+0.05$ por debilitar un Pokémon rival ($-0.05$ al perder uno propio).
    * $\pm 0.01 \times \Delta \text{PS\%}$ por diferencial de daño neto en el turno.
    * Pequeña penalización ($-0.005$) por realizar cambios consecutivos sin recibir daño ni alterar el estado (evita bucles pasivos).
* **Arquitectura de la Red Neuronal:**
  * **Backbone de representación:** Capas lineales con normalización (`LayerNorm`) y activaciones `SiLU`/`GELU` que procesan por separado los embeddings de cada Pokémon y los concatenan con el vector de estado global del campo (arquitectura inspirada en *DeepSets* o bloques de *Self-Attention* ligeros para mantener invariancia ante el orden de los Pokémon en banca).
  * **Cabeza de política (*Policy Head*):** Espacio de acciones **Multi-Discreto** o **Autorregresivo** (selecciona primero la acción del Slot A y, condicionada a esa elección, selecciona la acción del Slot B aplicando la máscara de acciones legales correspondiente, evitando por ejemplo intentar cambiar ambos Pokémon activos al mismo reserva).
* **Algoritmo y Bucle de Entrenamiento:**
  * Implementar **PPO (*Proximal Policy Optimization*)** con soporte nativo para *Action Masking* (`MaskablePPO` en CleanRL / Ray RLlib / PyTorch).
  * El nodo entrenador (*Learner*) consume lotes desde Redis Streams/Kafka, actualiza los pesos en GPU (local o en la nube) y exporta periódicamente un nuevo *checkpoint* a un almacén de objetos (**MinIO / AWS S3**).
  * Los *workers* detectan el nuevo *checkpoint* y recargan los pesos en caliente sin detener las simulaciones.

#### 5.2. Métricas de Éxito
* Convergencia estable de la entropía de la política y reducción del error de la función de valor (*Value Loss*).
* Superación sostenida ($> 65\% - 70\%$ de *winrate*) frente al agente heurístico de la Fase 3.

---

### Fase 6: Despliegue en Tiempo Real, Inferencia y Observabilidad

La última fase convierte el modelo entrenado en un servicio listo para producción, accesible mediante API y monitorizado de extremo a extremo.

#### 6.1. Tareas y Procesos
* **Optimización del modelo para producción:** Exportar los pesos de PyTorch a formato **ONNX** y ejecutar la inferencia mediante **ONNX Runtime** en CPU con cuantización dinámica, reduciendo el tiempo de forward pass a menos de $5\text{ ms}$.
* **Servidor de inferencia en tiempo real:**
  * Construir un microservicio en **FastAPI** o **Go** con soporte para **WebSockets** bidireccionales.
  * Implementar dos modos de operación:
    1. **Modo Bot Autónomo:** Se conecta directamente a una sala de Pokémon Showdown y juega partidas completas de forma autónoma.
    2. **Modo Copiloto en Vivo:** Recibe el flujo de eventos de una partida en curso y devuelve en tiempo real las 3 mejores combinaciones de jugadas junto con la probabilidad estimada de victoria ($V(s)$) y la inferencia probabilística del equipo rival.
* **Observabilidad y Telemetría:**
  * Exponer métricas mediante **Prometheus** y construir cuadros de mando en **Grafana** que monitoricen:
    * *Métricas de infraestructura:* Turnos simulados/segundo, uso de CPU/RAM por *worker*, lag de consumidores en Kafka/Redis y latencia de inferencia (p50, p95, p99).
    * *Métricas de rendimiento de la IA:* Evolución del índice *Elo* interno, tasa de victoria por arquetipo de equipo y distribución de uso de Teracristalización por turno.
* **CI/CD:** Automatizar pruebas unitarias (validación de *Action Masking* y codificación de estados), construcción de imágenes Docker y despliegue mediante **GitHub Actions**.

#### 6.2. Métricas de Éxito
* Latencia total de extremo a extremo (recepción de turno $\rightarrow$ respuesta de acción) $< 100\text{ ms}$ en el percentil 99.
* Sistema reproducible mediante un único comando (`docker compose up` o manifiestos de Helm/Kubernetes).

---

## 5. Hoja de Ruta Recomendada (Hitos de Ejecución)

Para evitar bloqueos técnicos, se recomienda avanzar siguiendo estrictamente estos cuatro hitos secuenciales:

1. **Hito 1 — El Simulador Funcional (Semanas 1–2):** Tener PostgreSQL/Redis operativos con estadísticas de VGC y lograr que dos scripts en Python jueguen $1.000$ combates completos en Pokémon Showdown *headless* sin errores de protocolo.
2. **Hito 2 — El Rival a Batir (Semanas 3–4):** Implementar el codificador de estados, el *Action Masking* y el agente *Baseline* (calculadora de daño + MCTS). Registrar su *winrate* y velocidad de ejecución.
3. **Hito 3 — El Clúster y el Entrenamiento (Semanas 5–7):** Contenerizar los *workers*, levantar la cola de experiencias (Redis Streams/Kafka) y entrenar la primera versión funcional de `MaskablePPO` hasta superar al agente *Baseline*.
4. **Hito 4 — Producto y Observabilidad (Semanas 8–9):** Exportar el modelo a ONNX, levantar el servidor WebSocket de inferencia en tiempo real, configurar los paneles de Prometheus/Grafana y documentar la arquitectura en el repositorio para el currículum.