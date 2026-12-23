# Cómo construimos la IA de VGC

Primera edición · 18 de diciembre de 2026 · Documento vivo

Esta guía explica cómo pasar de un registro de partidas a un programa que recomienda o ejecuta jugadas. Para mejorar VGC, empieza por el problema que quieres resolver en la sección 1. Para aplicar el método a otro campo, sigue el ejemplo de la sección 7. El [plan de trabajo](tareas-vgc.md) recoge lo pendiente y el [registro de cambios](#registro-de-cambios) conserva la evidencia.

**La lección del segundo piloto.** La nueva red de Champions M-C venció a la anterior en 105 de 160 partidas. Contra el rival por reglas ganó 41 de 160. Es una mejora entre versiones y sigue siendo un rival experimental. Estos dos resultados responden a preguntas distintas. El primero mide progreso y el segundo ayuda a elegir qué ofrecer al usuario de forma predeterminada.

## 1. Elegir qué decisión queremos mejorar

En VGC cada jugador presenta seis Pokémon, selecciona cuatro y empieza con dos en campo. Los dos jugadores eligen sus acciones sin conocer la elección simultánea del contrario. Esta incertidumbre condiciona qué datos puede recibir la IA y qué podemos evaluar.

| Función | Decisión y método actual | Cómo comprobar su utilidad |
|---|---|---|
| Crear un equipo | El constructor interpreta restricciones con reglas, consulta la colección, las frecuencias de Smogon y el daño. El simulador valida los sets. | Fijar dos miembros, pedir una mejora frente a lluvia y comprobar legalidad, restricciones, explicación y posibilidad de deshacer. |
| Practicar | Un agente elige cuatro miembros y las acciones del turno. Puede ser un rival por reglas o una política neuronal compatible con el reglamento. | Alternar equipos y lados frente a rivales conocidos. Contar victorias, acciones rechazadas, fallos y tiempo por decisión. |
| Aconsejar | El copiloto usa el estado del jugador para proponer opciones legales. El jugador confirma la acción. | Comprobar que cambia las opciones ante una petición nueva, explica los supuestos y se abstiene si el estado deja de ser fiable. |

El constructor conversacional y la política de combate son componentes distintos. Para cambiar cómo interpreta «mantén estos dos», empieza en [builder.cjs](../sim/builder.cjs). Para corregir una jugada ilegal, revisa primero las restricciones del simulador y las máscaras. Volver a entrenar la red solo tiene sentido cuando la representación y las acciones son correctas.

## 2. Cómo evolucionó el sistema

| Etapa | Problema encontrado | Decisión y consecuencia |
|---|---|---|
| Referencia de Reg. G | Distintas formas de una especie podían acabar en el mismo equipo. De 200 propuestas iniciales, 44 fallaban la validación. | Comprobar la especie base y usar el validador real del reglamento. Las 200 propuestas regeneradas resultaron válidas. |
| Primeros agentes | Hacía falta un rival reproducible para medir si la red aprendía. | Conservar el heurístico, la búsqueda MCTS y las versiones anteriores. Comparar por parejas de equipos y semillas. |
| Entrenamiento de Reg. G | El seguimiento de formas, posiciones y efectos podía alterar las decisiones aprendidas. | Contrastar el estado estimado con partidas simuladas. El proyecto exploró imitación y autojuego con PPO. Se conserva Reg. G para regresiones. |
| Traslado a Champions | Cambian especies, mecánicas y versiones de Showdown. Actualizar todo alteraba las repeticiones anteriores. | Mantener Showdown 0.11.11 para Reg. G y M-A y la revisión 71f3f31 para M-C y M-D. Separar vocabularios, colecciones y modelos por formato. |
| Primer piloto M-C · 17/12 | Solo 49 de 3.510 decisiones de entrenamiento procedían de partidas reales. | Verificar el circuito completo en ocho épocas. Ganó 6 de 40 partidas contra el heurístico. Se conservó como referencia. |
| Segundo piloto M-C · 18/12 | Ya había 1.000 salas válidas, con una distribución muy sesgada hacia BO3. | Comparar dos ponderaciones de datos reales y simulados. Se publicó la variante del 35 % como rival opcional tras comprobar su equivalencia en ONNX. |

Los [resultados de Reg. G](resultados.md), las [decisiones técnicas](decisiones.md) y el [informe de M-C](evaluacion-mc2.md) contienen el detalle histórico. Las métricas de experimentos con protocolos diferentes se mantienen separadas.

## 3. Construir los datos sin revelar el futuro

### Dos fuentes para dos preguntas

- **Smogon** resume frecuencias por mes, reglamento y corte de Elo. Sirve para proponer compañeros, objetos y distribuciones de estadísticas. Los distintos cortes se solapan. Sumarlos contaría algunas partidas varias veces.
- **Showdown** aporta secuencias de eventos. Las hojas abiertas permiten conocer parte de cada equipo. El orden de los eventos determina cuándo se supo algo. Una partida sin hojas puede contribuir al análisis del meta aunque el conversor actual no pueda reconstruir sus decisiones.

El recorrido de una partida pasa por el [registro público](../src/public-log.ts), SQLite, la [exportación](../scripts/dataset.cjs) y el [conversor de Python](../vgc_ai/data/replays.py). El [contrato de datos](datos-v1.md) distingue los prefijos por turno de las partidas completas `vgc-replay/1`. Usamos una sola exportación acumulativa por reglamento. Concatenar dos exportaciones sucesivas duplicaría salas.

### Ejemplo de una fuga de información

Supongamos que en el turno 2 solo conocemos los dos rivales activos y que en el turno 4 aparece un tercero. Si usamos el registro completo para rellenar la reserva del turno 2, el modelo puede anticipar ese cambio. Incluso ocultando el nombre, una máscara de acciones calculada con la reserva futura puede revelar información.

Para cada decisión se conserva el estado justo antes de elegir. Se reconstruye la etiqueta con los eventos posteriores que permiten deducir la acción. Si una acción no se observa con fiabilidad, se marca como desconocida y se excluye de la parte correspondiente de la pérdida. Desconocido y «pasar turno» tienen significados distintos.

**Prueba reutilizable.** Preparar dos historias idénticas hasta la decisión y cambiar el desenlace, las reservas futuras y las hojas reveladas después. Las entradas y las máscaras de ese instante deben coincidir. En partidas simuladas, comparar también con la información privada de referencia, reservada para la prueba. Véanse [pruebas de reconstrucción](../tests/test_replays.py) y [verificación del estado](../vgc_ai/sim/verify.py).

### Separación de los datos

La unidad de separación es la serie cuando se conoce. En un mejor de tres, dos partidas de la misma serie pueden compartir jugadores, equipos y estrategia. Repartir turnos aleatoriamente inflaría la evaluación. Se conserva la asignación de cada grupo en un manifiesto y se rechazan duplicados.

| Segundo piloto M-C | Salas | Grupos | Decisiones utilizables |
|---|---:|---:|---:|
| Entrenamiento para ajustar pesos | 711 | 324 | 10.719 |
| Validación para elegir variante | 149 | 63 | 2.134 |
| Prueba abierta tras la selección | 10 | 6 | 89 |
| Reserva sin utilizar | 130 | 59 | — |

De las diez salas de prueba, solo cuatro series aportaron etiquetas. El 100 % de decisiones reales de entrenamiento y validación procedía de BO3. Para medir generalización a BO1 hacen falta datos de esa modalidad. Si una prueba ya influyó en una decisión de diseño, preparar otra muestra independiente para el siguiente resultado final.

## 4. Representar el problema y elegir acciones

1. El [seguidor de estado](../vgc_ai/sim/tracker.py) interpreta mensajes de Showdown desde la perspectiva de un lado. Registra posiciones, especies, PS, movimientos y efectos conocidos.
2. El [codificador](../vgc_ai/sim/obs.py) transforma ese estado en doce representaciones de Pokémon y una del campo. Los identificadores de especie, objeto, habilidad, tipos y movimientos se transforman en vectores aprendidos. Se combinan con variables numéricas. El vocabulario debe coincidir entre entrenamiento y servicio.
3. La [red de política y valor](../vgc_ai/train/model.py) usa por defecto un Transformer de dos capas, cuatro cabezas de atención y dimensión 96. La atención relaciona miembros y campo. Una salida estima el valor de la posición y otras puntúan la selección inicial y las jugadas.
4. Las [máscaras legales](../vgc_ai/sim/actions.py) descartan opciones imposibles según la petición del turno. Al seleccionar equipo se eligen cuatro miembros ordenados sin repetición. En combate se elige primero la acción del puesto A y después la del B condicionada a la primera.

| Índices por puesto | Acción |
|---|---|
| 0–15 | Cuatro movimientos por cuatro códigos de objetivo. La máscara conserva las combinaciones válidas. |
| 16–31 | Las mismas combinaciones con teracristalización en Reg. G o megaevolución en Champions. |
| 32–33 | Cambios a las reservas disponibles. |
| 34 | Pasar cuando corresponde. |

**Ejemplo.** Si A cambia a la primera reserva, B ya no puede cambiar al mismo Pokémon. Si A usa la mecánica especial, B no puede repetirla. La elección condicionada permite incorporar ambas restricciones antes de enviar el turno. El simulador sigue siendo la autoridad final sobre la legalidad.

## 5. Entrenar y decidir qué versión conservar

### Qué aprende cada método

- El [heurístico](../vgc_ai/agents/heuristic.py) usa reglas y cálculos explícitos. Ofrece una referencia barata y genera ejemplos reproducibles.
- La [búsqueda MCTS](../vgc_ai/agents/mcts.py) explora continuaciones con un modelo simplificado del combate y distintas hipótesis sobre el rival. Su coste y sus aproximaciones deben medirse. Puede actuar como rival o generar decisiones para enseñar a una red.
- La **imitación** entrena la política para asignar probabilidad a las acciones conocidas. El [piloto](../vgc_ai/train/pilot.py) combina esa pérdida con el error cuadrático del valor estimado frente al resultado. Una decisión puede aportar información de valor aunque falte la primera acción necesaria para supervisar la segunda.
- Las **correcciones del jugador** son imitación con otra fuente. Tras una práctica, el jugador indica qué debió hacer la red en una decisión concreta. [teach.py](../vgc_ai/data/teach.py) reconstruye lo que la red había visto hasta ese instante y usa la jugada corregida como etiqueta. Las jugadas propias del jugador pueden añadirse como ejemplos con menos peso.
- El **autojuego con [PPO](../vgc_ai/train/ppo.py)** ajusta una política a partir de resultados obtenidos al jugar. Se exploró en Reg. G. El segundo piloto de M-C se entrenó por imitación. El ajuste posterior con MCTS como profesor sigue pendiente.

### Experimento que cambió la decisión

Se compararon dos mezclas usando las mismas 10.719 decisiones reales y 3.533 simuladas por variante. El porcentaje real representa el peso de la fuente en el aprendizaje. Los pesos de política se normalizaron por acciones supervisadas y los de valor por decisión. Se fijó la época 8 y se minimizó la media de la pérdida logarítmica negativa (NLL) real y simulada de validación.

| Peso real / simulado | NLL real | NLL simulada | Media prefijada | Acierto de la primera acción real |
|---|---:|---:|---:|---:|
| 35 % / 65 % | 1,622 | 1,551 | **1,586** | 37,42 % |
| 70 % / 30 % | 1,720 | 1,516 | 1,618 | 38,20 % |

Se eligió el 35 %. El acierto solo pregunta si la opción de mayor probabilidad coincidió con la etiqueta. La NLL también penaliza la confianza excesiva en una opción equivocada. Por ejemplo, asignar un 1 % a la acción observada cuesta más que asignarle un 30 %, aunque en ambos casos otra acción haya quedado primera.

La mejor media apareció en las épocas 2 y 3. Esto sugiere sobreajuste. En el próximo ensayo conviene fijar antes de empezar una regla de parada temprana y una muestra de prueba nueva. Cambiar retrospectivamente el criterio impediría interpretar la prueba como independiente.

### ¿Juega mejor?

Se disputaron 800 partidas en cinco enfrentamientos. Cada cruce incluyó 20 parejas de equipos, dos semillas y cuatro combinaciones de lado y equipo. Los intervalos remuestrean parejas para reflejar que varias partidas comparten equipos.

| Segunda red frente a | Victorias | Tasa | Intervalo del 95 % por parejas |
|---|---:|---:|---:|
| Primera red | 105/160 | 65,6 % | 56,2–74,4 % |
| Heurístico | 41/160 | 25,6 % | 17,5–34,4 % |
| MCTS, 200 iteraciones | 27/160 | 16,9 % | 9,4–25,0 % |

Con el mismo protocolo, la primera red ganó 11/160 contra el heurístico. La mejora emparejada fue de 18,75 puntos porcentuales. El 6/40 original corresponde a otra evaluación. Para tomar decisiones se usa la comparación emparejada. El heurístico se mantiene como referencia más fuerte. Desde el 23/12, la pantalla «Jugar» propone la red para poder enseñarle.

### Enseñar con partidas propias

1. Jugar desde **Jugar** contra la red neuronal y marcar los turnos dudosos. Durante la partida no se revela nada de la IA.
2. Al terminar, elegir la jugada correcta. El simulador rechaza las combinaciones ilegales.
3. Exportar con `npm run teach:export`. Se crea un JSONL por reglamento con red en `data/teaching/`, excluido de Git.
4. Entrenar con `--teach`. Para continuar una red existente hay que usar su misma exportación y su mismo reparto:

```powershell
$env:VGC_FORMAT = 'gen9championsvgc2026regmc'
& $py -B -m vgc_ai.train.pilot --init "checkpoints/$run/pilot.pt" --real $file --manifest "$file.split.json" --real-weight 0.35 --teach $lecciones --teach-weight 0.1 --sim-train 200 --sim-eval 40 --epochs 2 --lr 0.0002 --bs 128 --out checkpoints/mc3-ensenada
```

5. Evaluar contra la versión anterior, el heurístico y MCTS antes de exportar a ONNX y cambiar el rival. Guardar una corrección no modifica la red que está jugando.

El informe separa `correcciones_train` de `correcciones_reservadas`. La primera indica si la red memoriza lo enseñado y la segunda si lo aplica a otras parejas de equipos. Una corrección expresa el criterio del jugador, que también puede equivocarse. Por eso decide la evaluación en partidas y no el acierto sobre las correcciones.

## 6. Llevar la red a la aplicación

Los pesos de entrenamiento se exportan mediante [export_onnx.py](../vgc_ai/serve/export_onnx.py). El servicio verifica reglamento, vocabulario, grafos y salidas de referencia mediante [compat.py](../vgc_ai/serve/compat.py). En el segundo piloto coincidieron las 1.423 decisiones de PyTorch y ONNX al repetir 160 partidas. Estas repeticiones comprueban equivalencia y no aumentan el tamaño de la evaluación competitiva.

El rival experimental M-C usa `mc2-r35-20261218`, época 8, ONNX FP32. En la primera práctica medida, el proceso Python utilizó 68 MiB y la latencia p95 fue de 2,72 ms sobre once decisiones, sin incluir el arranque. Medir sesiones más largas antes de extrapolar. Si la red falla, el agente por reglas puede resolver el turno. Registrar las sustituciones para que los resultados no se atribuyan a la red por error.

El copiloto permanece limitado a Reg. G. Una sugerencia se asocia a la petición actual y pierde vigencia cuando cambia el turno. La probabilidad que asigna la política a una acción no equivale a la de ganar. La conexión con el cliente oficial queda pendiente de validación en una partida privada permitida.

Para reproducir el experimento, seguir los [comandos, versiones y huellas](evaluacion-mc2.md) y la [guía de recuperación](recuperacion.md). En equipos con poca RAM, ejecutar por separado importación, entrenamiento y evaluación. Antes de entrenar, congelar datos, anotar el destino de salida y conservar la versión anterior.

## 7. Aplicación a otro campo · Asignación de pedidos

Imagina una empresa que debe elegir qué dos vehículos envía a recoger pedidos. El objetivo es entregar a tiempo con un coste razonable. La decisión se repite mientras cambian el tráfico y la disponibilidad.

| Pregunta de diseño | En VGC | En reparto |
|---|---|---|
| ¿Qué se conoce al decidir? | Activos, PS y movimientos revelados | Posición, carga, pedidos y tráfico conocidos a esa hora |
| ¿Qué información se debe ocultar? | Cambio rival posterior | Hora real de llegada e incidencias futuras |
| ¿Qué acciones están prohibidas? | Usar dos veces la misma reserva | Asignar un pedido exclusivo a dos vehículos o exceder capacidad |
| ¿Qué referencia debe superar el sistema? | Agente por reglas | Asignar el vehículo disponible más cercano |
| ¿Qué elementos deben permanecer juntos? | Partidas de una serie | Eventos de una ruta o jornada. Reservar fechas posteriores para la prueba |
| ¿Qué medimos fuera del entrenamiento? | Victorias, legalidad, latencia y fallos | Entregas a tiempo, kilómetros, infracciones y tiempo de respuesta |
| ¿Qué ocurre si falla? | Rival por reglas o abstención del copiloto | Regla de proximidad o decisión del operador |

**Primer experimento recomendado.** Reconstruir cada decisión de reparto con una instantánea de lo que se sabía. Comparar la regla actual con una política de imitación en jornadas reservadas. Alterar la hora final de entrega y comprobar que las entradas anteriores siguen intactas. Si el historial solo registra el resultado de la ruta elegida, no permite saber qué habría ocurrido con otra asignación. Antes de afirmar un ahorro, validar un simulador o hacer una prueba controlada con supervisión humana.

La técnica transferible es definir el instante de decisión, las restricciones, la referencia y el criterio de éxito. Si únicamente se quiere pronosticar demanda, empezar por una predicción temporal y una referencia sencilla. El coste de MCTS o del aprendizaje por refuerzo se justifica cuando hay decisiones sucesivas cuyas consecuencias se pueden evaluar.

## 8. Cómo mantener la guía

Cada cambio de IA debe actualizar en la misma entrega la sección afectada y añadir una entrada al registro. Si el detalle está en otro informe, enlazarlo y resumir aquí la decisión. Incluir resultados negativos, límites y cambios de criterio. No guardar datos privados, credenciales ni pesos en la guía.

### Plantilla para una mejora

- **Fecha, tarea y versión** — Identificar el comportamiento anterior y la hipótesis.
- **Cambio y fundamento** — Explicar qué se modificó, qué alternativa se consideró y por qué.
- **Datos y reproducción** — Fuente, periodo, reglamento, particiones, versiones, semillas y comandos o enlace al informe.
- **Verificación** — Pruebas y comparación con la misma referencia. Registrar tamaño de muestra, errores y recursos cuando proceda. Indicar lo pendiente si no se midió.
- **Decisión** — Adoptar, mantener experimental o retirar. Explicar límites, cómo volver atrás y qué comprobar después.
- **Aprendizaje transferible** — Describir en qué otros problemas se aplicaría y bajo qué condiciones.

## Registro de cambios

### 23/12/2026 · Tarea 33 · Combate y corrección con acciones estructuradas

- **Cambio y fundamento** — La interfaz elegía acciones en listas de texto. El simulador envía ahora, junto a cada opción, su movimiento, objetivo, mecánica, tipo y eficacia (`acts`) y el estado visible del campo (`field`). El índice elegido sigue siendo el único dato que se valida. No cambian las redes, las puntuaciones de la IA por reglas, los pesos de las lecciones ni el formato de exportación.
- **Información oculta** — La eficacia usa solo tipos visibles. Ante Ilusión se aplican los del Pokémon que se ve. El tipo propio incorpora clima, habilidad y mecánica elegida. Se calcula sobre una copia del generador aleatorio para que las partidas sigan siendo reproducibles.
- **Interfaz** — «Jugar» propone la red cuando el reglamento la admite. Al terminar, el servidor devuelve los turnos marcados. Ninguna acción aparece elegida de antemano, así que el jugador ya no confirma por descuido la primera opción. Esto importa porque sus jugadas pueden servir de ejemplo.
- **Verificación** — Pruebas de Node de práctica, enseñanza, revisión, equipos, copiloto y reglamentos, con casos nuevos para Ilusión, clima, habilidades y conservación de la semilla. Una partida completa de M-C contra la red y una corrección desde el panel. La revisión visual descubrió que Weather Ball aparecía como Normal bajo el sol.
- **Límites** — La eficacia no considera habilidades, objetos ni efectos defensivos del rival. No es una estimación de daño. La prueba de navegador está adaptada, pero no ejecutada.
- **Decisión** — Adoptar.
- **Aprendizaje transferible** — Una ayuda visual también es una salida del sistema. Debe calcularse con las mismas reglas que la simulación, sin revelar datos ocultos ni alterar su azar.

### 23/12/2026 · Tarea 34 · Enseñar a la IA con partidas propias

- **Cambio y fundamento** — Hasta ahora las prácticas no servían para entrenar y solo se conservaban las 30 últimas. Se añaden un archivo permanente, marcas durante la partida, correcciones por decisión, exportación `vgc-teach/1` y la opción `--teach` del piloto. Se prefirió corregir decisiones concretas a imitar partidas completas porque señala directamente el fallo. No se entrena desde el panel, ya que una red nueva necesita evaluación antes de sustituir a la anterior.
- **Pesos** — Dentro de la fuente, una corrección vale 1, una jugada confirmada 0,5 y una jugada propia 0,25. La cuota máxima es del 10 % y cada acción pesa como mucho diez acciones corrientes, para que pocas lecciones no dominen el ajuste. Las correcciones no entrenan el valor, porque el resultado de la partida corresponde a la jugada que se hizo. Son valores iniciales elegidos por criterio, sin comparación experimental.
- **Particiones** — Una de cada cinco parejas de equipos se reserva por huella. Las revanchas quedan en la misma partición. Los equipos de práctica pueden coincidir con los de la colección simulada, así que la reserva mide generalización entre emparejamientos y no entre equipos nuevos.
- **Verificación** — Pruebas de Node para vista de la IA, legalidad, archivo y API. Pruebas de Python en Reg. G y M-C con cuatro partidas de acciones aleatorias por reglamento, con todos los comandos traducidos y sin información posterior. Una partida real de M-C contra la red, corregida desde el panel, produjo 11 decisiones sin pérdidas. Un entrenamiento mínimo con 12 partidas simuladas, 3 épocas y esas 11 decisiones terminó en 6 segundos con 308 MB de pico. Solo comprueba el circuito.
- **Pendiente** — No se ha entrenado ni publicado ninguna red con correcciones y no hay evidencia de que mejoren el juego. Tampoco se ha ejecutado `--init` junto con `--teach`. M-A permite guardar lecciones, pero no tiene red que entrenar.
- **Decisión** — Adoptar la recogida de datos y mantener experimental el entrenamiento. Sin `--teach`, el piloto conserva su comportamiento.
- **Aprendizaje transferible** — Cuando un experto corrige a un sistema, hay que guardar la situación tal como la veía el sistema, la acción propuesta y la original. El resultado observado no debe atribuirse a la alternativa que nunca se ejecutó.

### 18/12/2026 · Primera edición y segundo piloto M-C

Se documentan la evolución desde Reg. G, el tratamiento de la información oculta y el experimento de ponderación de fuentes. La variante del 35 % mejora frente a la primera red y queda como rival opcional. Se conserva el heurístico como referencia y alternativa. El [informe del piloto](evaluacion-mc2.md) contiene el protocolo reproducible. El próximo ensayo probará MCTS como profesor con parada temprana prefijada. La lección transferible es separar el parecido con decisiones históricas de la mejora en el objetivo operativo.
