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
2. El [codificador](../vgc_ai/sim/obs.py) transforma ese estado en doce representaciones de Pokémon y una del campo. Los identificadores de especie, objeto, habilidad, tipos y movimientos se transforman en vectores aprendidos. Se combinan con variables numéricas. Desde la versión 2 incluye diez efectos temporales por Pokémon y los turnos que quedan de clima, campo, Espacio Raro, Viento Afín y pantallas. Si un objeto rival desconocido puede alargar un efecto, se dan el mínimo y el máximo. Cada versión empieza con el contenido exacto de la anterior, así que una red antigua recorta el vector y recibe lo mismo que al entrenarse. El vocabulario debe coincidir entre entrenamiento y servicio.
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

- El [heurístico](../vgc_ai/agents/heuristic.py) usa reglas y cálculos explícitos. Ofrece una referencia barata y genera ejemplos reproducibles. Desde el 24/12 su cálculo de daño incluye campos y pantallas, y desde el 25/12 megaevoluciona en Champions. Antes no lo hacía nunca, así que las redes de M-C anteriores a 32f aprendieron de partidas simuladas sin megas. El rival «IA por reglas» de la pantalla Jugar es otro programa más sencillo, escrito en [practice.cjs](../sim/practice.cjs), y no se usa para entrenar ni evaluar.
- La [búsqueda MCTS](../vgc_ai/agents/mcts.py) explora continuaciones con un modelo simplificado del combate y distintas hipótesis sobre el rival. Su coste y sus aproximaciones deben medirse. Puede actuar como rival o generar decisiones para enseñar a una red.
- La **imitación** entrena la política para asignar probabilidad a las acciones conocidas. El [piloto](../vgc_ai/train/pilot.py) combina esa pérdida con el error cuadrático del valor estimado frente al resultado. Una decisión puede aportar información de valor aunque falte la primera acción necesaria para supervisar la segunda.
- Las **correcciones del jugador** son imitación con otra fuente. Tras una práctica, el jugador indica qué debió hacer la red en una decisión concreta. [teach.py](../vgc_ai/data/teach.py) reconstruye lo que la red había visto hasta ese instante y usa la jugada corregida como etiqueta. Las jugadas propias del jugador pueden añadirse como ejemplos con menos peso.
- El **autojuego con [PPO](../vgc_ai/train/ppo.py)** ajusta una política a partir de resultados obtenidos al jugar. Se exploró en Reg. G. El segundo piloto de M-C se entrenó por imitación. El ajuste posterior con MCTS como profesor se probó dos veces y no se adoptó (32a y 32b). En M-C el circuito está preparado y ensayado, sin entrenamiento largo (tarea 37 del [plan](tareas-vgc.md)). [run_local.py](../vgc_ai/train/run_local.py) puede partir de una red ya entrenada con `--init`, y [selfplay_trial.py](../vgc_ai/train/selfplay_trial.py) aplica la regla de adopción.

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

**Cuidado con el sorteo (23/12).** La misma red ganó el 25,6 % al heurístico con las 20 parejas de equipos del 18/12 y el 10,6 % con otras 20. Al repetir las primeras se obtuvieron de nuevo 41 victorias de 160, así que la red y el código no cambiaron. Las cifras de la tabla solo permiten comparar redes con las mismas parejas y no miden su fuerza general. Los próximos ensayos usan 60.

**Referencia vigente (26/12).** La IA por reglas ya megaevoluciona. En 3.840 partidas de M-C le gana el 14,5 % (IC 95 % 13,0–16,2) la red de la aplicación, `mc2-r35-20261218`, el 35,2 % (33,3–37,2) la de 32d y el 41,0 % (39,1–43,0) la de 32f, `pilot-mc5f-20261226-2`. La de 32f cumple la regla de adopción y espera la decisión del jugador. **Todas las cifras de M-C y M-D anteriores contra la IA por reglas usan la versión que no megaevolucionaba**, que se conserva como `heuristic-v2`. No se pueden comparar con las nuevas.

**Referencia anterior (24/12).** Con la IA por reglas que tiene en cuenta campos y pantallas, la red `mc2-r35-20261218` gana el 14,6 % (IC 95 % 10,0–19,4) en 60 parejas. Contra MCTS se mantiene el 14,6 %. Véase la tarea 41 en el registro. Los ensayos 32c, 32d y 32e no la han sustituido. En 32e, con 4.652 parejas, la candidata de 32d le gana el 74,8 % de las partidas y consigue el 42,5 % contra la IA por reglas, frente al 19,3 % de la actual. Incumplió la condición de jugadas ilegales por un fallo de la máscara, ya corregido. Usarla como excepción depende del jugador.

**Referencia del 23/12.** Las cifras de esta sección usan equipos que empezaban con la habilidad de su mega. Con los equipos corregidos y 60 parejas, la red gana el 15,2 % al heurístico y el 14,6 % a MCTS. Véase la tarea 35 en el registro.

### Enseñar con partidas propias

1. Jugar desde **Jugar** contra la red neuronal y marcar los turnos dudosos. Durante la partida no se revela nada de la IA.
2. Al terminar, elegir la jugada correcta. El simulador rechaza las combinaciones ilegales. **Los dos equipos y el daño de cada ataque** muestra las estadísticas reales de ambos y si cada ataque derrotaba a su objetivo. Incluye datos que la IA no conocía, por lo que conviene corregirla según lo que ella veía. Nada de ese apartado se guarda ni entra en el entrenamiento.
3. Exportar con `npm run teach:export`. Se crea un JSONL por reglamento con red en `data/teaching/`, excluido de Git.
4. Entrenar y evaluar en un solo paso con [teach_trial.py](../vgc_ai/train/teach_trial.py):

```powershell
$env:VGC_FORMAT = 'gen9championsvgc2026regmc'
& $py -B -m vgc_ai.train.teach_trial --parent mc2-r35-20261218 --teach $lecciones --name mc3-ensenada
```

El programa reajusta la red dos veces con los mismos datos, una con las correcciones y otra sin ellas (control). Después ambas y la anterior juegan contra el heurístico, y la enseñada también contra la anterior. Exige 60 correcciones para entrenar, 12 reservadas y 10 emparejamientos, y el panel muestra cuánto falta. `--rehearsal` prueba el circuito con menos, pero nunca adopta.

5. Leer la decisión en `runs/teach/`. La regla está escrita en el código antes de ver resultados. Pide mejorar a la red anterior contra el heurístico, no quedar por debajo del control, no retroceder contra la anterior, conservar el ajuste a decisiones reales y no elegir jugadas que la petición ya prohibía. Exportar a ONNX y cambiar el rival sigue siendo un paso manual. Guardar una corrección no modifica la red que está jugando.

El informe separa `correcciones_train` de `correcciones_reservadas`. La primera indica si la red memoriza lo enseñado y la segunda si lo aplica a otras parejas de equipos. Una corrección expresa el criterio del jugador, que también puede equivocarse. Por eso decide la evaluación en partidas y no el acierto sobre las correcciones.

## 6. Llevar la red a la aplicación

Los pesos de entrenamiento se exportan mediante [export_onnx.py](../vgc_ai/serve/export_onnx.py). El servicio verifica reglamento, vocabulario, grafos y salidas de referencia mediante [compat.py](../vgc_ai/serve/compat.py). En el segundo piloto coincidieron las 1.423 decisiones de PyTorch y ONNX al repetir 160 partidas. Estas repeticiones comprueban equivalencia y no aumentan el tamaño de la evaluación competitiva.

El rival experimental M-C usa `mc2-r35-20261218`, época 8, ONNX FP32. En la primera práctica medida, el proceso Python utilizó 68 MiB y la latencia p95 fue de 2,72 ms sobre once decisiones, sin incluir el arranque. Medir sesiones más largas antes de extrapolar. Si la red falla, el agente por reglas puede resolver el turno. Registrar las sustituciones para que los resultados no se atribuyan a la red por error.

El copiloto funciona en los reglamentos con red (Reg. G, M-C y M-D), en la práctica y en partidas de Showdown. Cada proceso carga la red de un reglamento, así que al cambiar de sala a otro se arranca uno nuevo. En M-D usa la red de M-C, lo que solo se permite mientras los dos Pokédex sean idénticos byte a byte.

En directo, [briefing.cjs](../sim/briefing.cjs) explica cada opción con el daño, los riesgos y el orden de velocidad. Reconstruye el campo con lo que el jugador puede ver. Cada ataque del rival indica si ya lo ha usado, si está en su hoja abierta o si se supone. Si el cálculo falla, la sugerencia se muestra sin explicación.

Una sugerencia se asocia a la petición actual y pierde vigencia cuando cambia el turno. La probabilidad que asigna la política a una acción no equivale a la de ganar. La conexión con el cliente oficial queda pendiente de validación en una partida privada permitida.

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

### 26/12/2026 · Tarea 32f · Red base con la IA por reglas que megaevoluciona

- **Motivo** — La red de 32d aprendió de una IA por reglas que nunca megaevolucionaba. Se repite su receta con la profesora corregida para saber si aprende la mega y si juega mejor.
- **Diseño** — [mega_trial.py](../vgc_ai/train/mega_trial.py) lee la receta del informe de 32d: 10.000 partidas simuladas, observación v2, peso real de 0,15, mismos datos reales, validación y parada, y las semillas 1, 2 y 3. Los equipos y las semillas de las partidas simuladas también son los mismos. Solo cambia la profesora.
- **Regla, escrita antes de generar las partidas:**
  - **Elección:** la semilla con mejor validación, media de la NLL simulada y la real. No se miran sus victorias.
  - **Confirmación:** 480 parejas del sorteo 20270102, con las semillas 7 y 19. Son 3.840 partidas por cruce. Se excluyen las parejas que eligieron la receta de 32d y las que elegirán la versión en 37.
  - **Cuatro condiciones frente a una red anterior:** la mejora contra la IA por reglas corregida tiene límite inferior mayor que 0, le gana al menos el 50 % con límite inferior del 45 %, la NLL real no pasa de 1,642 y no hay ninguna jugada que la petición prohibiera.
  - **Adoptable en la aplicación:** cumple las cuatro frente a la red actual. Sustituirla sigue necesitando permiso del jugador.
  - **Punto de partida de 37:** cumple las cuatro frente a la red de 32d. Si no las cumple, no se demuestra que sea mejor y decide el jugador.
  - **Mega aprendida, no decide:** contra la IA por reglas, megaevoluciona en al menos la mitad de los turnos en que puede.
  - **No deciden:** MCTS, la media de las tres semillas de cada profesora, las megas en posiciones reales y el intervalo que remuestrea equipos.
- **Medida de las megas** — [suite.py](../vgc_ai/agents/suite.py) cuenta en cada cruce los turnos en que la petición ofrece la mega y en cuántos se elige, y lo mismo por partidas. En Reg. G cuenta el teracristal.
- **Memoria** — Cada fase comprueba la memoria libre, no empieza si falta y apunta el mínimo. La generación ya no reúne las partidas en memoria al terminar.
- **Límites conocidos antes de empezar** — La red de 32d ya jugó todas las parejas posibles de estos 100 equipos, aunque ninguna de las de confirmación decidió su receta. Astra no ha revisado esta regla.
- **La regla se guardó en un commit antes de generar las partidas y no se ha cambiado.** Lo que sigue se añadió después.

**Confirmación.** Red `pilot-mc5f-20261226-2`, 3.840 partidas por cruce en 480 parejas.

| Contra la IA por reglas corregida | Victorias | IC 95 % por parejas | Megas por turno en que podía | Partidas con mega, si pudo |
|---|---:|---:|---:|---:|
| Red nueva | 41,0 % | 39,1–43,0 % | 2.127 de 2.131 (99,8 %) | 100 % |
| Red de 32d | 35,2 % | 33,3–37,2 % | 116 de 5.980 (1,9 %) | 5,6 % |
| Red de la aplicación | 14,5 % | 13,0–16,2 % | 722 de 4.254 (17,0 %) | 36,0 % |

| Red nueva frente a | Mejora contra la IA por reglas | Al remuestrear equipos | Cruce directo |
|---|---:|---:|---:|
| Red de la aplicación | +26,5 puntos (24,0 a 28,8) | 22,5 a 30,8 | 77,3 % (75,4–79,4) |
| Red de 32d | +5,8 puntos (3,1 a 8,4) | 1,2 a 10,4 | 55,6 % (53,6–57,6) |

- **Decisión según la regla** — Cumple las cuatro condiciones frente a las dos redes. Es **adoptable en la aplicación** y **mejor punto de partida para 37** que la de 32d. La NLL real es 1,480, casi igual que la de 32d, y no hubo ninguna jugada ilegal. No se ha exportado ni adoptado: lo decide el jugador.
- **Mega aprendida** — La red nueva megaevoluciona casi siempre en el primer turno en que puede, igual que su profesora. En 220 posiciones de partidas reales la elige en 195, la de 32d en 156 y los jugadores en 171. No espera cuando convendría, porque ningún ejemplo simulado se lo enseña.
- **Corrección de una cifra anterior** — La red de 32d sí megaevoluciona alguna vez, en el 1,9 % de los turnos posibles. El «0 de 131» de la tarea 37 era una muestra pequeña.
- **Efecto de la profesora, no decide** — Con las tres semillas de cada una, 720 partidas en 60 parejas, las redes nuevas ganan el 40,7 % y las anteriores el 36,4 %: +4,3 puntos, de −0,7 a 9,3. La red elegida es mejor que la de 32d, pero no queda demostrado que toda la mejora venga de la profesora. Tres semillas son pocas para separarla de la suerte del entrenamiento.
- **MCTS, no decide** — En 240 partidas, la red nueva gana el 39,2 % (33,3–45,0) y la de 32d el 36,3 % (30,4–42,1).
- **Coste** — Generar, 15 minutos con dos procesos. Entrenar, 28 minutos y 920 MB de pico. Evaluar 21.120 partidas, 28 minutos. La memoria libre bajó hasta 542 MB durante el primer entrenamiento. En los otros dos y en la evaluación no bajó de 2 GB. La fase de entrenamiento exige 1.050 MB libres para empezar.
- **Pruebas** — Cinco nuevas en `test_mega_trial.py` y una comprobación en `test_eval.py`. En Windows pasan, junto con `test_train`, `test_teach`, `test_pilot_mixture`, `test_selfplay`, `test_sim` y `test_champions`. No se ejecutaron `test_serve.py`, `test_api` ni las de `test_dist.py` que necesitan `httpx` o `fakeredis`. La evaluación se ensayó antes con las redes de 32d, dos parejas y otros sorteos.
- **Límites** — La red sigue por debajo de la IA por reglas. No se ha medido en M-D ni contra personas. Los 100 equipos reservados son los de siempre. De las 480 parejas, 24 coinciden con la confirmación prevista en 37. Como aquí no se eligió la red por sus victorias, no favorece a ninguna versión del autojuego.
- **Aprendizaje transferible** — Corregir al profesor corrigió la conducta por completo, pero la fuerza subió solo unos puntos. Conviene medir las dos cosas por separado: que un modelo use una herramienta no dice cuánto gana con ella.

### 25/12/2026 · Tarea 37 · Preparar el autojuego en M-C

- **Motivo** — La imitación no puede superar a quien imita. En Reg. G, el autojuego llevó la red del 36 % a cerca del 60 % contra la IA por reglas. En M-C no se había probado.
- **Regla de adopción, escrita antes de entrenar y de evaluar** — Está en [selfplay_trial.py](../vgc_ai/train/selfplay_trial.py) y necesita la revisión de Astra.
  - **Candidatas:** solo versiones fijadas antes de entrenar, con una NLL real de validación de 1,642 como máximo. Es la de la red de la aplicación, 1,622, más el margen de 0,02 de los ensayos anteriores.
  - **Elección:** la que más gana a la IA por reglas en 60 parejas, sorteo 20261231.
  - **Confirmación:** otras 240 parejas, sorteo 20270101, con las semillas 7 y 19. Son 1.920 partidas por cruce.
  - **Se adopta si se cumple todo:** la mejora frente a la red de partida contra la IA por reglas tiene límite inferior mayor que 0, le gana al menos el 50 % con límite inferior del 45 %, cumple el límite de NLL real y no hace ninguna jugada que la petición prohibiera.
  - **Hito, aparte de la adopción:** más del 50 % contra la IA por reglas, con el intervalo por encima de esa cifra.
  - **No deciden:** MCTS, en 60 parejas, y el intervalo que remuestrea equipos.
- **Error encontrado al comprobar las mecánicas** — La IA por reglas de Python solo miraba si podía teracristalizar. En Champions **no megaevolucionó en ninguno de los 138 turnos en que podía**. Es la profesora de las redes y el rival de todas las evaluaciones de M-C y M-D. La máscara, el simulador y las trayectorias funcionan: con jugadas al azar se pidieron 98 megas y se ejecutaron 98.
- **Efecto en las redes** — En partidas simuladas, la red de 32d no megaevolucionó en 131 turnos posibles y la de la aplicación lo hizo en 8 de 112. En posiciones de partidas reales, la de 32d le da a la mega un 63 % de probabilidad de media en el primer puesto. Los jugadores la usaron en 171 de 220 turnos con opción y las dos acciones conocidas. Parece que la red distingue de qué fuente viene la posición y copia la costumbre de cada una.
- **Corrección** — [heuristic.py](../vgc_ai/agents/heuristic.py) megaevoluciona en cuanto puede. Sigue calculando el daño con la forma base. En Reg. G no cambia nada. MCTS conserva su comportamiento y `heuristic-v2` reproduce la IA anterior. El rival «IA por reglas» de la pantalla Jugar es otro programa y ya megaevolucionaba.

| Cruce en M-C, 480 partidas en 60 parejas | Victorias | IC 95 % por parejas |
|---|---:|---:|
| IA por reglas corregida contra la anterior | 59,0 % | 55,0–63,1 % |
| Red de 32d contra la anterior | 43,3 % | 37,9–49,0 % |
| Red de 32d contra la corregida | 36,5 % | 31,2–41,9 % |
| Red de la aplicación contra la corregida | 14,2 % | 10,4–18,1 % |

- **Cambios en el autojuego** — `run_local.py` no arrancaba en M-C porque abría la colección de Reg. G. Ahora usa la del reglamento. `--init` carga un piloto tras comprobar reglamento, vocabulario, observación y huella. También se pueden fijar la mezcla de rivales, el ritmo de aprendizaje, la bajada de la entropía y las versiones que se conservan. Reserva el entrenamiento como el piloto, guarda los ajustes de cada tramo y se detiene si cae un trabajador. Al reanudar, los trabajadores ya no repiten los sorteos del primer tramo. Las métricas incluyen jugadas ilegales, rechazos y memoria.
- **Ensayo** — Red de 32d, dos trabajadores, cinco actualizaciones y 15.556 decisiones, con mezcla 0,3/0,1/0,6 de autojuego, versiones anteriores e IA por reglas:
  - **Tiempo:** unos 19 segundos por actualización de 3.100 decisiones, unas 165 por segundo. Cien actualizaciones, unas 310.000 decisiones, serían algo más de media hora.
  - **Memoria:** hasta 0,8 GB en Python y 0,5 GB en Node. Quedaron 730 MB libres como mínimo, con las aplicaciones habituales abiertas. Con un solo trabajador, unos 0,75 GB en total.
  - **Legalidad:** ninguna jugada ilegal, ningún rechazo y ninguna partida cortada en 1.739 trayectorias.
  - **Estabilidad:** KL entre 0,026 y 0,037, y entropía estable entre 1,15 y 1,18.
  - **Olvido:** la NLL real pasa de 1,482 a 1,499. Si siguiera a ese ritmo, llegaría al límite de 1,642 hacia la actualización 47. Es una extrapolación de cinco puntos.
  - **Mega:** la red la usa en torno al 1 % de los primeros turnos, casi igual que al empezar. El autojuego apenas la prueba, así que puede tardar en descubrirla o no hacerlo.
- **Ensayo previsto, pendiente de permiso** — 100 actualizaciones con esa mezcla y candidatas en las versiones 21, 41, 61, 81 y 101. Hay varias tempranas por el olvido observado.

```powershell
$env:VGC_FORMAT = 'gen9championsvgc2026regmc'
$py = 'sim/vendor/train-win/Scripts/python.exe'
& $py -B -m vgc_ai.train.run_local --run mc-ppo --init "checkpoints/$partida/pilot.pt" --workers 2 --updates 100 --entropy-updates 100 --keep 110 --mix 0.3,0.1,0.6
& $py -B -m vgc_ai.train.selfplay_trial --run mc-ppo --parent $partida --versions 21 41 61 81 101 --name mc6
```

- **Recomendación** — Repetir antes la red base de 32d con la profesora corregida (tarea 32f). Partir de una red que casi nunca megaevoluciona obliga al autojuego a aprender por azar algo que la imitación enseña directamente.
- **Pruebas** — Siete nuevas en `test_selfplay.py`, una de ellas con autojuego real en M-C. En Windows pasan todas las que se pueden ejecutar. No se ejecutaron `test_serve.py` ni `test_api`, por falta de `httpx`, ni dos de `test_dist.py` que necesitan `fakeredis`. El entorno de Linux ya no tiene las dependencias. La evaluación completa se probó con dos y tres parejas y otros sorteos, sin valor como resultado.
- **Límites** — No se ha entrenado ni exportado ninguna red. No se sabe si el autojuego mejorará. Está previsto un solo entrenamiento, así que no se podrá separar el método de la suerte. Los 100 equipos reservados ya se usaron en otros ensayos y las parejas ya las jugó la red de 32d. La IA por reglas no valora si conviene esperar para megaevolucionar.
- **Aprendizaje transferible** — Un rival de referencia también puede tener errores, y una red que lo imita los hereda sin que la evaluación lo muestre, porque se mide contra el mismo rival. Conviene contar cuántas veces usa cada mecánica y compararlo con lo que hacen las personas.

### 25/12/2026 · Tareas 13, 14 y 02c · Copiloto explicado y Reg. M-D provisional

- **Motivo** — El copiloto daba órdenes sin razones y solo en Reg. G. M-D es el reglamento actual y no se podía practicar porque aún no hay estadísticas con las que crear equipos.
- **Equipos de M-D** — [provisional.py](../vgc_ai/data/provisional.py) toma las hojas abiertas de las partidas públicas guardadas y equipos de M-C a los que cambia parte de los Pokémon por versiones vistas en M-D. Salen 200 equipos legales, 12 de ellos vistos tal cual, y 105 usan algo prohibido en M-C. Otros 100 distintos se reservan para evaluar. Llevan la marca `provisional` y el entrenamiento los rechaza.
- **Red prestada** — M-D declara `modelFormat` y carga la red de M-C. La comprobación previa exige el mismo Pokédex, vocabulario y salidas de referencia. La red nunca ha visto las 24 especies y 12 objetos que M-C prohibía.
- **Evaluación en M-D** — 400 partidas por cruce, 100 parejas de equipos, semilla 1. Ninguna jugada ilegal, rechazada ni partida sin terminar.

| Cruce en M-D | Victorias | IC 95 % |
|---|---:|---:|
| Red actual contra la IA por reglas | 22,8 % | 18,2–27,0 |
| Red candidata de 32d contra la IA por reglas | 46,2 % | 41,5–51,0 |
| Red candidata contra la actual | 72,2 % | 67,0–77,5 |

- **Decisión** — M-D queda habilitado con la red actual y un aviso. La candidata gana 23,5 puntos más contra la IA por reglas (17,2–29,8), pero no se exporta. Usarla como excepción sigue siendo decisión del jugador.
- **Copiloto** — El texto nombra al objetivo, en vez de «rival A». Se añaden rangos de daño, golpes al compañero, ataques sin efecto, lo peor que recibe quien entra, amenazas del rival y orden de velocidad con Viento Afín y Espacio Raro. Banda Focus y Robustez se tienen en cuenta cuando se conocen, y se avisa si un ataque necesita un turno de carga.
- **Fallo corregido** — El proceso del copiloto se conservaba al pasar a una sala de otro reglamento, y habría aconsejado con otra red y otro Pokédex. Con un solo reglamento no se notaba.
- **Pruebas** — La explicación coincide con la de la práctica en las 752 opciones comparadas de M-C, las 831 de M-D y 1.709 de 1.711 en Reg. G. Las dos restantes son Final Gambit, que ahora se omite. Casos nuevos en `briefing.test.cjs`, `copilot.test.cjs`, `champions-next.test.cjs`, `test_sim.py` y `test_champions.py`. Tres salas simuladas por la API, con BO3 y hoja abierta, respondieron en 0,3 a 0,4 segundos por turno, espera entre consultas incluida.
- **Límites** — Los equipos provisionales no reflejan el uso real de M-D: hay solo 12 equipos vistos y el resto hereda el estilo de M-C. Los de evaluación salen del mismo método. La explicación no cuenta críticos, prioridad ni objetos sin revelar, y los puntos de estadística del rival se dan como dos extremos. No se ha probado con el cliente oficial.
- **Aprendizaje transferible** — Reutilizar un modelo en un dominio vecino es razonable si se comprueba que las entradas significan lo mismo y se mide allí. Al explicar una recomendación, separar lo observado de lo supuesto importa tanto como el número. Y lo que se guarda en memoria debe llevar la clave completa de su contexto, aquí el reglamento.

### 24/12/2026 · Tarea 14 · Daño mostrado: habilidades, tipo final y varios golpes

- **Motivo** — El daño que se ve al jugar ignoraba las habilidades que anulan un tipo, aunque el rival ya las hubiera mostrado. Al corregirlo se vio que la calculadora tenía errores mayores.
- **Errores de la calculadora** — No aplicaba el cambio de tipo ni de potencia del movimiento. Vozarrón con Piel Feérica salía como Normal y Meteorobola con lluvia también. Garrote Liana era siempre de Planta. Azote Torrencial contaba un golpe de tres y sin crítico. Absorbe Electricidad y similares no anulaban el ataque.
- **Cambio** — [estimate.cjs](../sim/estimate.cjs) y [calc.cjs](../sim/calc.cjs) preparan el movimiento igual que al ejecutarlo y preguntan al simulador, sobre una copia, si el objetivo lo anula. La calculadora devuelve el daño de un uso completo.
- **Información oculta** — Al jugar solo cuenta la habilidad ya revelada o la única posible de la especie. Con una habilidad desconocida el resultado no cambia, y hay una prueba de ello. También se avisa si el Campo Psíquico anula un ataque con prioridad.
- **Alcance** — Usan esta calculadora la creación asistida, los avisos contra el metajuego, las explicaciones del copiloto y la revisión de partidas, así que sus cifras de estos ataques cambian. El entrenamiento, la IA por reglas y las redes usan otro cálculo en Python y no cambian.
- **Pruebas** — Dos nuevas, en `calc.test.cjs` y `estimate.test.cjs`. El tiempo por turno se mantiene en unos 50 ms.
- **Límites** — En los movimientos de 2 a 5 golpes la calculadora supone 3 y lo indica. La probabilidad de derrota con varios golpes es aproximada. No se cuentan las habilidades del compañero que atraen o bloquean ataques, como Pararrayos.
- **Aprendizaje transferible** — Una calculadora que coincide en los casos sencillos puede fallar en los que cambian el dato de entrada. Conviene probar un ejemplo de cada mecanismo.

### 24/12/2026 · Tarea 32e · Nueva confirmación, no adoptada por una jugada ilegal que permitía la máscara

- **Motivo** — La red de 32d cumplió las condiciones de fuerza, pero falló la de cero jugadas rechazadas por un defecto de la evaluación.
- **Cambio en las partidas simuladas** — [battle.py](../vgc_ai/sim/battle.py) distingue los dos tipos de rechazo de Showdown. Si depende de algo oculto, como los ataques que bloquea Sellar, ese lado vuelve a decidir con la petición corregida, igual que en la aplicación. Si la petición ya prohibía la jugada, se cuenta como ilegal y se juega la opción por defecto.
- **Cambio en la regla** — La condición de legalidad pasa a ser «ninguna jugada que la petición ya prohibiera». Se aplica también a los ensayos con correcciones del jugador. Los cruces antiguos no separaban los motivos, así que en ellos sigue contando cualquier rechazo.
- **Tiempo límite (tarea 22)** — Si el simulador no responde en 60 segundos, se cierra su proceso y la partida termina con un error claro. Antes esperaba sin fin.
- **Pruebas** — Tres nuevas y una cambiada en `test_sim.py`, y una nueva en `test_pilot_mixture.py`. Se repitieron 1.004 partidas guardadas sin rechazos y salieron idénticas. Las que tenían Sellar ahora vuelven a preguntar, sin jugadas ilegales.
- **Regla de la confirmación, escrita antes de jugar** — [confirm_trial.py](../vgc_ai/train/confirm_trial.py) mide la red `pilot-mc5-20261224-o2-s10000-r15-2` sin reentrenar, en todas las parejas que no salieron en la selección ni en la confirmación de 32d, con las semillas 23 y 31. Se adopta solo si se cumplen las cuatro condiciones: mejora contra la IA por reglas con límite inferior mayor que 0, al menos el 50 % contra la red anterior con límite inferior del 45 %, NLL real no peor en más de 0,02 y ninguna jugada ilegal. MCTS no se repite.
- **Corrección posterior del tamaño** — El texto previo anunciaba 164 parejas y 1.312 partidas por cruce, porque suponía 30 equipos reservados. Son 100, con 4.950 parejas posibles. Quedaban 4.652 libres y se jugaron todas, como pedía la regla: 37.216 partidas por cruce y 2 horas y 17 minutos, en vez de unos 10 minutos. Las condiciones no cambiaron.
- **Límites conocidos antes de empezar** — Las parejas son nuevas, pero los equipos son los mismos. La NLL real no cambia respecto a 32d, porque la red es la misma. Esta tanda agota las parejas libres, así que no habrá otra confirmación posible con estos equipos.
- **Partidas simuladas guardadas** — El cambio de `battle.py` invalida la reserva de `data/sim`. Un nuevo entrenamiento con partidas simuladas tendrá que volver a generarlas.

| Rival | Red nueva | Red anterior | Diferencia, IC 95 % |
|---|---:|---:|---:|
| IA por reglas | 42,5 % | 19,3 % | +23,2 puntos (22,4 a 24,1) |
| Red anterior | 74,8 % | | intervalo 74,1–75,4 % |

- **Decisión** — No adoptada. Cumple las tres condiciones de fuerza y ajuste, con cifras casi iguales a las de 32d. Al remuestrear equipos, la mejora queda entre 21,4 y 25,0 puntos. Falla la de legalidad: 12 jugadas que la petición prohibía, en 2 de sus 74.432 partidas.
- **Causa** — Las dos partidas se repitieron con el mismo resultado. A un Pokémon solo le quedaba un movimiento de apoyo, Motivación, y su compañero estaba debilitado. [actions.py](../vgc_ai/sim/actions.py) no admitía apoyar a un compañero debilitado, la máscara quedaba vacía y ofrecía solo «movimiento 1», que estaba bloqueado. La red no podía elegir otra cosa. A la IA por reglas le ocurrió lo mismo 11 veces en otra partida.
- **Arreglo, después de decidir** — Si no queda ninguna otra jugada, la máscara permite el movimiento de apoyo. No tiene efecto, pero es legal. Las tres partidas repetidas tienen el mismo ganador y los mismos turnos, ya sin jugadas ilegales.
- **El mismo fallo en la aplicación** — [practice.cjs](../sim/practice.cjs) ofrecía solo «Pasar» en ese caso, y Showdown no deja pasar con un Pokémon vivo, así que el jugador no podía continuar. Corregido.
- **Rechazos por información oculta** — Hubo en 33 partidas de los tres cruces. En todas el agente volvió a decidir.
- **Pruebas del arreglo** — Una nueva en `test_sim.py` y otra en `practice.test.cjs`, con el caso completo en el simulador. Pasan las pruebas de Python en Windows, salvo `test_api`, que no se ejecutó por falta de `httpx`, y las del servicio y el entrenamiento repartido en WSL. Pasan las de Node, incluidas las partidas contra las redes, salvo las tres del servidor privado de Showdown y `p0.test.ts`, que no se ejecutaron. La prueba de latencia del servicio falló una vez con otras pruebas en marcha (175 ms frente a un límite de 100) y pasó dos veces sola.
- **Qué queda por decidir** — No hay parejas libres para otra confirmación, y la regla no se reinterpreta. Usar esta red como excepción, sabiendo que el incumplimiento venía de la máscara, corresponde al jugador. No se ha exportado a ONNX ni se usa en la aplicación.
- **Límites** — Los 100 equipos se han usado en varios ensayos. La red sigue por debajo de la IA por reglas. MCTS no se repitió y no se ha medido contra personas. Los datos reales ya convertidos no se han regenerado con la máscara corregida.
- **Aprendizaje transferible** — Una condición de «cero fallos» mide todo el sistema y no solo la red, y se vuelve más exigente cuantas más partidas se juegan. Conviene comprobar la máscara contra el simulador en los finales de partida, donde quedan pocas opciones. Y calcular el tamaño de un ensayo con el código que lo va a jugar, no a mano.

### 24/12/2026 · Tarea 32d · Red base con 10.000 partidas, mejor pero no adoptada por la regla

- **Motivo** — En 32c la red mejoraba con más partidas y la curva no se había frenado. La red parecía memorizar las decisiones reales, y la confirmación con 60 parejas solo detectaba mejoras de unos 8 puntos.
- **Preguntas** — Si 10.000 partidas simuladas mejoran a 3.500, y si conviene dar menos peso a las decisiones reales.
- **Diseño** — [base_trial.py](../vgc_ai/train/base_trial.py) entrena seis redes desde cero: peso real de 0,35 y de 0,15, con tres semillas. Todas usan la observación v2, que en 32c no perjudicó. Las 10.000 partidas incluyen las 3.500 de 32c. Mismos datos reales, validación, épocas y parada que en 32c.
- **Selección** — 240 partidas por red contra la IA por reglas, en 60 parejas del sorteo 20261228. Se elige igual que en 32c. Las tres redes de 32c con 3.500 partidas y v2 juegan las mismas parejas como referencia de la curva, sin poder ser elegidas.
- **Confirmación** — 1.920 partidas por cruce en 240 parejas del sorteo 20261229, el cuádruple que en 32c. El protocolo publicado decía 960 por un error de cálculo en este texto. Las parejas y las semillas son las previstas. Se aplican las mismas cuatro condiciones de 32c, sin cambios. MCTS se mide en 60 parejas y no decide.
- **Memoria** — Con 32c, unir los bloques y las dos fuentes necesitaba el doble de memoria. Ahora se copian a un espacio reservado y las fuentes se leen por separado, con el mismo resultado.
- **Límites conocidos antes de empezar** — Solo hay 100 equipos reservados, usados también en otros ensayos. Las parejas comparten equipos, así que el intervalo por parejas es optimista. El texto original decía 30 equipos por error. El informe añade otro que remuestrea equipos, solo como información.
- **La regla se publicó antes de conocer el resultado y no se ha cambiado.**

**Selección.** 720 partidas por variante contra la IA por reglas, con las mismas 60 parejas. La red anterior gana el 12,1 %.

| Partidas simuladas | Peso real | Victorias | IC 95 % |
|---:|---:|---:|---:|
| 3.500, redes de 32c | 0,35 | 26,9 % | 22,6–31,4 % |
| 10.000 | 0,35 | 35,7 % | 31,1–40,0 % |
| 10.000 | 0,15 | 42,6 % | 38,8–46,7 % |

**Confirmación.** Red `pilot-mc5-20261224-o2-s10000-r15-2`, en otras 240 parejas. MCTS usa 60.

| Rival | Red nueva | Red anterior | Diferencia, IC 95 % |
|---|---:|---:|---:|
| IA por reglas | 43,3 % | 18,2 % | +25,1 puntos (21,5 a 28,8) |
| MCTS, no decide | 38,5 % | 10,8 % | +27,7 puntos (21,9 a 33,5) |
| Red anterior | 74,5 % | | intervalo 71,4–77,5 % |

- **Decisión** — No adoptada. Cumple las tres condiciones de fuerza y ajuste: mejora contra la IA por reglas, gana a la red anterior y la NLL real baja de 1,622 a 1,482. Falla la de legalidad, que pedía cero jugadas rechazadas y hubo 3, todas en una partida de las 3.840 que cuentan para la regla.
- **Causa de los rechazos** — Se repitió esa partida con el mismo resultado. El rival usó Sellar, que impide usar los ataques que ambos comparten. Showdown no dice cuáles están bloqueados hasta que se intenta uno. En ese momento lo rechaza y envía una petición corregida. No es una jugada que la red supiera prohibida. La red repitió Protección tres turnos porque su observación no incluye Sellar, un límite ya anotado en 36.
- **Defecto de la evaluación** — Tras un rechazo, [battle.py](../vgc_ai/sim/battle.py) juega la opción por defecto en vez de volver a preguntar al agente. La aplicación sí vuelve a preguntar. Le ocurre a cualquier agente: la IA por reglas tuvo 4 rechazos por la misma causa en las parejas de selección, y la red elegida otros 2 contra MCTS.
- **Más partidas ayudan** — Con el mismo peso real, pasar de 3.500 a 10.000 partidas suma 8,8 puntos (3,6–13,6). Es un resultado exploratorio de las parejas de selección.
- **Menos peso real ayuda** — Con 10.000 partidas, bajar de 0,35 a 0,15 suma 6,9 puntos (2,1–12,1). La NLL real no empeora: de 1,482 a 1,541, frente a 1,501–1,551 con 0,35. También es exploratorio. No demuestra que la causa fuera la memorización.
- **Límites** — El intervalo que remuestrea equipos es más ancho, de 18,8 a 31,3 puntos, y también excluye el 0. Solo hay 100 equipos reservados. La red sigue por debajo de la IA por reglas y de MCTS. No se ha medido contra personas.
- **Coste** — 1 hora y 21 minutos de entrenamiento y evaluación, con un pico de 923 MB. La red elegida no se ha exportado a ONNX ni se usa en la aplicación.
- **Siguiente paso propuesto** — Tarea 32e: volver a preguntar al agente tras un rechazo, contar como ilegal solo lo que la petición ya prohibía y repetir la confirmación una vez, sin reentrenar.
- **Aprendizaje transferible** — «Cero rechazos» parecía una condición de seguridad trivial y mezclaba dos cosas: errores del agente e información que el juego oculta. Conviene comprobar qué puede hacer fallar cada condición antes de fijarla. Si una falla por un defecto de la medida, se arregla la medida y se repite con una regla nueva escrita de antemano, no se reinterpreta el resultado.

### 24/12/2026 · Ver los seis Pokémon de la IA durante el combate

- **Motivo** — Petición del jugador. Tras la vista previa solo se veían los dos rivales activos, así que había que recordar a qué Pokémon podía cambiar la IA.
- **Cambio** — [practice.cjs](../sim/practice.cjs) añade `foeTeam` al estado de la partida y el panel lo dibuja bajo el campo. Cada Pokémon aparece en el campo, en reserva, debilitado o sin ver, con los últimos PS y estado conocidos. Cuando ya han salido los cuatro elegidos, los otros dos figuran como «No participa».
- **Información oculta** — Sale solo del canal público del jugador. No indica a quién eligió la IA hasta que entra. Un Pokémon con Ilusión cuenta como aquel al que imita y se corrige cuando el simulador lo descubre.
- **Efecto en la IA** — Ninguno. No cambian sus decisiones, sus observaciones ni los datos de entrenamiento.
- **Pruebas** — Dos nuevas en `practice-session.test.cjs`, una con seis partidas simuladas de Reg. G comparadas turno a turno con el simulador. Una partida completa de M-C en el navegador, en escritorio y a 375 px.
- **Límites** — En la reserva se muestra lo último visto. Si una habilidad como Regeneración cura al salir, se sabrá al volver a entrar.
- **Aprendizaje transferible** — Para mostrar lo que sabe una persona conviene partir de los mensajes que recibe, no del estado completo ocultando campos.

### 24/12/2026 · Tarea 32c · Nueva red base de M-C, no adoptada por la regla

- **Motivo** — La red en uso aprendió de 200 partidas simuladas con equipos mal repartidos (tarea 35), con una IA por reglas que ignoraba campos y pantallas (41) y sin ver los turnos que quedan de cada efecto (36).
- **Preguntas** — Si más partidas simuladas mejoran la red, y si la observación ampliada aporta algo con las mismas partidas.
- **Diseño** — [base_trial.py](../vgc_ai/train/base_trial.py) entrena 18 redes desde cero: observaciones v1 y v2, con 200, 1.000 y 3.500 partidas y tres semillas. Comparten las decisiones reales, su reparto, el peso real de 0,35 y 125 partidas simuladas de validación. Hasta 20 épocas, con parada tras tres sin mejorar.
- **Selección** — Cada red juega 240 partidas contra la IA por reglas nueva, en 60 parejas del sorteo 20261226. Se elige la variante con mejor media de sus tres semillas y, dentro de ella, la red con mejor validación.
- **Confirmación** — La red elegida y la anterior juegan 480 partidas en otras 60 parejas, sorteo 20261227. Se adopta solo si se cumple todo: la mejora frente a la anterior contra la IA por reglas tiene límite inferior mayor que 0, le gana al menos el 50 % con límite inferior del 45 %, la NLL real no empeora más de 0,02 y no hay jugadas rechazadas. MCTS se mide, pero no decide.
- **Memoria** — `--compact` guarda las observaciones en 16 bits. Los identificadores caben exactos.
- **Límites conocidos antes de empezar** — Los sorteos son nuevos, pero los equipos reservados son los mismos de evaluaciones anteriores. Cambian a la vez los equipos, la profesora y la parada temprana, así que la comparación con la red anterior no separa esas causas.
- **La regla se escribió antes de entrenar las redes del ensayo y no se ha cambiado.**

**Selección.** 720 partidas por variante contra la IA por reglas nueva. La red anterior gana el 11,7 % en estas parejas.

| Partidas simuladas | Observación v1 | Observación v2 | v2 menos v1, IC 95 % |
|---:|---:|---:|---:|
| 200 | 13,3 % | 12,2 % | −4,9 a 2,2 puntos |
| 1.000 | 21,4 % | 20,7 % | −5,0 a 3,8 puntos |
| 3.500 | 25,0 % | 26,8 % | −2,6 a 6,3 puntos |

**Confirmación.** 480 partidas por cruce en otras 60 parejas, con la red `pilot-mc4-20261224-o2-s3500-1`.

| Rival | Red nueva | Red anterior | Diferencia, IC 95 % |
|---|---:|---:|---:|
| IA por reglas | 28,3 % | 23,1 % | +5,2 puntos (−2,3 a 12,9) |
| MCTS, no decide | 22,1 % | 13,8 % | +8,3 puntos (2,7 a 14,4) |
| Red anterior | 59,4 % | | intervalo 53,3–65,6 % |

- **Decisión** — No adoptada. Cumple tres condiciones: gana a la red anterior, la NLL real baja de 1,622 a 1,519 y no hay jugadas rechazadas. Falla la cuarta, porque la mejora contra la IA por reglas no se distingue del azar en la confirmación.
- **Más partidas ayudan** — Juntando observaciones y semillas, pasar de 200 a 1.000 partidas suma 8,3 puntos (5,2–11,6) y pasar de 1.000 a 3.500 suma 4,9 (2,1–7,5). Los dos intervalos excluyen el 0. Es un resultado exploratorio de las parejas de selección.
- **Observación ampliada** — No se ha demostrado que ayude ni que perjudique con ningún tamaño.
- **Qué frena el entrenamiento** — Con 3.500 partidas, la NLL real empeora a partir de las épocas 2 a 4 mientras la simulada sigue bajando casi siempre. La red parece memorizar las pocas decisiones reales, que se repiten en cada época con un peso fijo de 0,35. Es una hipótesis sin probar.
- **Coste** — 55 minutos de entrenamiento y evaluación, sin contar la generación de partidas, con un pico de 730 MB al entrenar con 3.500 partidas.
- **Pruebas** — Dos nuevas en `tests/test_pilot_mixture.py`, sobre la regla y la memoria reducida. Ensayo previo del circuito completo en pequeño.
- **Aprendizaje transferible** — La misma red anterior ganó el 11,7 % en unas parejas y el 23,1 % en otras. Con 60 parejas solo se confirman mejoras grandes, de unos 8 puntos. Conviene calcular cuántas parejas hacen falta antes de fijar la regla. Repetir la confirmación hasta que salga bien invalidaría el ensayo.

### 24/12/2026 · Tarea 41 · La IA por reglas calcula el daño con campos y pantallas

- **Motivo** — En M-C hay un campo activo en el 42 % de los turnos reales, y la IA que genera los ejemplos para la red lo ignoraba. Tampoco contaba Reflejo, Pantalla de Luz ni Velo Aurora.
- **Cambio** — [damage.py](../vgc_ai/sim/damage.py) admite el campo y las pantallas del defensor. Aplica la mejora de Eléctrico, Planta y Psíquico, la reducción de Dragón y Terremoto, el bloqueo de la prioridad en Campo Psíquico, los movimientos que dependen del campo, Motor Hadrónico y las pantallas en dobles, con sus excepciones. En [heuristic.py](../vgc_ai/agents/heuristic.py) Vasta Fuerza cuenta a los dos rivales cuando los alcanza.
- **Otro error corregido** — La IA daba 0,7 puntos a usar Sorpresa contra un Pokémon inmune, como un Fantasma. Ahora un ataque que no hace nada queda por debajo de cualquier alternativa razonable.
- **Redes actuales** — Una de sus entradas sale de esta calculadora. Siguen recibiendo el cálculo anterior, porque sin campo explícito el resultado no cambia. `mc2-r35-20261218` repitió idénticas las 480 partidas de su referencia contra la IA anterior, que se conserva como `heuristic-v1` en `suite.py`.
- **Contraste con el simulador** — Se comparó el efecto de cada campo y pantalla en 28.872 casos de M-C y Reg. G. En M-C hubo 4 diferencias, de redondeo. En Reg. G hubo 100, todas de Garrote Liana, cuyo tipo depende de la forma de Ogerpon y ya se leía mal antes. El contraste descubrió que los ataques siempre críticos atraviesan las pantallas.
- **Regla fijada antes de evaluar** — Adoptar si en 60 parejas de M-C gana al menos el 50 % a la anterior, con el intervalo por encima del 45 %, y en Reg. G no pierde de forma clara.

| Cruce, 480 partidas | Victorias | IC 95 % por parejas |
|---|---:|---:|
| IA nueva contra la anterior, M-C | 52,9 % | 49,6–55,8 % |
| IA nueva contra la anterior, Reg. G | 49,8 % | 46,0–53,3 % |
| Red de M-C contra la IA anterior | 15,2 % | 10,8–20,0 % |
| Red de M-C contra la IA nueva | 14,6 % | 10,0–19,4 % |

- **Decisión** — Adoptada como profesora y como referencia. La mejora en M-C es pequeña y su intervalo incluye el 50 %, así que no está demostrada. Se adopta porque el cálculo es correcto y no empeora el juego.
- **Límites** — MCTS conserva el cálculo anterior, porque su modelo de turnos no simula cuándo aparecen y terminan los campos. La red repitió idénticas sus 480 partidas contra él. La IA no valora poner campos o pantallas ni sabe que el campo impide dormir o alterar estados. Fuera del daño, tampoco cuenta la prioridad de Fitoimpulso en Campo de Hierba. No se ha entrenado ninguna red con las partidas nuevas.
- **Pruebas** — Dos nuevas en `tests/test_sim.py`. Pasan las 78 de Python que se pueden ejecutar en Windows, y las del servidor, la API y el entrenamiento distribuido en Linux.
- **Aprendizaje transferible** — Corregir un cálculo no garantiza que se juegue mejor. Conviene medir por separado si es correcto y si ayuda. Si un modelo aprendió con un dato imperfecto, hay que seguir dándole ese mismo dato hasta entrenarlo de nuevo.

### 24/12/2026 · Ver los dos equipos y los daños al corregir

- **Motivo** — Para corregir una jugada hace falta saber si un ataque derrotaba al objetivo. La pantalla solo enseñaba lo que veía la IA.
- **Cambio** — [matchup.cjs](../sim/matchup.cjs) repite la partida guardada hasta la decisión y calcula las 16 tiradas de cada ataque de los Pokémon en el campo, con mega o Tera opcional. Tiene en cuenta campo, clima, pantallas, objetos, mejoras, inmunidades por habilidad, sustitutos, Banda Focus, Robustez y ataques que fallarían. La ruta es `GET /api/teach/:id/steps/:step/teams` y solo admite partidas terminadas.
- **Información oculta** — El apartado es solo para el jugador. No cambia lo que muestra la vista de la IA, el registro de la partida, las correcciones guardadas ni la exportación.
- **Efecto en el daño mostrado al jugar** — [estimate.cjs](../sim/estimate.cjs) suma ahora la mejora de Ataque Especial de Electrorrayo y Rayo Meteórico. También aplica la bonificación única de la Tera Astral a todas las tiradas. Antes solo la recibía la primera y el rango salía mal. [calc.cjs](../sim/calc.cjs) tenía el mismo error y está corregido. Las redes y la IA por reglas no usan estos cálculos.
- **Verificación** — Se ejecutó en el simulador cada ataque calculado, sin críticos, y se comparó el daño. Reg. M-C, 22.407 ataques de 120 partidas. Reg. G, 23.373 ataques de 120 partidas. Las discrepancias llevaron a corregir varios casos. En M-C no queda ninguna. En Reg. G quedan 22, todas explicadas por los límites que siguen. Pruebas nuevas en `teach.test.cjs` y `calc.test.cjs`. Pantalla revisada con una copia de una partida real, en 360 px y en modo oscuro.
- **Límites** — No cuenta los críticos ni lo que ocurra antes en el mismo turno. No calcula ataques que dependen del turno, como Contraataque. Las reservas muestran sus datos, pero no sus ataques. Con Tera Astral y un ataque de área de poca potencia, Showdown puede quitar al segundo objetivo cerca de un 8 % menos de lo indicado. En ataques de varios golpes, una baya que cura entre golpes impide dar una probabilidad exacta, y no se tiene en cuenta que el atacante caiga antes de terminar por Casco Dentado. Cinta Focus se ignora porque solo aguanta un 10 % de las veces.
- **Hallazgo pendiente** — El daño mostrado durante la partida y la calculadora suelta no aplican las habilidades que anulan un tipo, como Absorbe Electricidad. Se tratará en la tarea 14.
- **Aprendizaje transferible** — Comparar el cálculo con miles de ejecuciones reales descubrió errores que las pruebas escritas a mano no buscaban. Un cálculo que consulta el estado no debe gastarlo.

### 24/12/2026 · No perder decisiones al sacar la última reserva por el segundo puesto

- **Motivo** — La primera ejecución de las pruebas en GitHub falló. Al reproducirla completa en un clon limpio apareció una decisión legal del jugador que no se podía convertir en ejemplo de aprendizaje.
- **Causa** — Cuando caen los dos Pokémon y queda una reserva, Showdown admite sacarla por cualquiera de los dos puestos. La red solo contempla el primero. Si el jugador o una corrección usaba el segundo, la decisión se contaba como «sin traducción» y no enseñaba nada.
- **Cambio** — [teach.py](../vgc_ai/data/teach.py) traduce «pasar y sacar la reserva» a la forma que conoce la red. Con un solo Pokémon en pie los dos puestos equivalen. No cambian las máscaras, los modelos ni su forma de jugar.
- **Verificación** — En 90 partidas aleatorias de Reg. G había 7 decisiones perdidas de 1.521. Con el cambio no se pierde ninguna. Caso nuevo en `tests/test_teach.py`. Además, `tests/test_dist.py` esperaba aún la observación de 929 valores. Era un error de la prueba, que no se ejecutó al cerrar la tarea 36. Otra prueba del mismo archivo dejaba partidas sin leer en la cola y, con la observación más grande, Python no terminaba en Linux. El entrenamiento no lo sufre porque cierra los procesos con un límite de espera.
- **Límites** — No se ha vuelto a entrenar. El efecto en el aprendizaje será pequeño, porque la situación es poco frecuente.
- **Aprendizaje transferible** — Una prueba con partidas aleatorias puede pasar muchas veces y ocultar un caso real. Al encontrarlo conviene añadir una prueba fija de esa situación.

### 24/12/2026 · Tarea 36 · La red puede ver efectos temporales y turnos restantes

- **Motivo** — La observación indicaba que había lluvia o Viento Afín, pero no cuánto duraban, y no mencionaba Mofa, Otra Vez o Canto Mortal (hallazgo A5). Añadirlo obliga a entrenar de nuevo, por lo que se hace antes de la siguiente red base.
- **Qué pesa en M-C** — En los 7.533 turnos de las 1.000 partidas reales hay alguna condición de campo activa en el 70 %, y algún efecto temporal sobre un Pokémon en el 3,5 %. Lo útil son sobre todo los contadores de clima, campo, Viento Afín y Espacio Raro.
- **Cambio** — [tracker.py](../vgc_ai/sim/tracker.py) sigue Mofa, Otra Vez, Anulación, Golpe Mordaza, Anticura, Bostezo, Canto Mortal, confusión, Sustituto y Drenadoras, y cuenta los finales de turno desde que empieza cada condición. La observación pasa de 929 a 1.068 valores. `encode` da siempre la versión 2 y cada red usa la suya. El piloto guarda la versión y admite `--obs 1` para comparar con las mismas partidas.
- **Información oculta** — Solo se usa el registro público y la petición propia. Un clima puesto por un rival de objeto desconocido queda entre 5 y 8 turnos hasta que se conoce el objeto o supera los cinco.
- **Errores encontrados** — Relevo no transmitía las mejoras y Cambio de Cancha no intercambiaba las condiciones de cada lado. Corregidos, también para las redes anteriores en esas dos situaciones.
- **Verificación** — [verify.py](../vgc_ai/sim/verify.py) contrasta ahora efectos y turnos con el estado interno de Showdown. No hubo discrepancias de efectos, turnos ni condiciones en 420 partidas con equipos de las colecciones de M-C y Reg. G, ni en 7.885 comprobaciones con equipos hechos para forzar efectos poco frecuentes. Tampoco hubo contadores incoherentes en las 1.000 partidas reales. Pruebas nuevas en `test_sim.py` y `test_serve.py`. El verificador avisa además de diferencias en los PS rivales de M-C (de un punto en los casos vistos), ya presentes antes, porque aplica el redondeo de Reg. G.
- **Redes actuales** — Las primeras 929 posiciones son idénticas en 4.637 decisiones simuladas y reales. Los tres modelos publicados superan la comprobación de compatibilidad y `mc2-r35-20261218` repite exactamente 640 partidas de la referencia.
- **Límites** — No se ha entrenado ninguna red para jugar con la versión 2, solo pruebas mínimas del circuito, así que no se sabe si mejora el juego. Lo medirá 32c. Quedan fuera Sellar, Afilafoco y los atrapamientos. La Ilusión sigue sin tratarse al descubrirse. La prueba del servidor web y la del bot no se ejecutaron porque faltan bibliotecas en Windows.
- **Hallazgo pendiente** — La calculadora de daño de la IA por reglas ignora campos y pantallas. Hay un campo activo en el 42 % de los turnos reales. Corregirlo cambia al profesor, la referencia y una entrada de las redes actuales, de modo que se trata aparte en la tarea 41.
- **Decisión** — Adoptar la observación para los próximos entrenamientos. La aplicación conserva sus redes.
- **Aprendizaje transferible** — Contar antes de ampliar. Se iban a añadir efectos llamativos y los datos mostraron que importaban más los relojes. Al comparar evaluaciones hay que fijar también el sorteo de equipos. Con otro sorteo de 60 parejas, la misma red ganó el 19,6 % en lugar del 15,2 %, y al principio pareció un efecto del cambio. `suite.py` admite ahora `--schedule-seed`.

### 23/12/2026 · Tarea 35 · Equipos corregidos y nueva referencia de M-C

- **Cambio** — `SetSampler` elige la habilidad inicial según el uso de la forma base en Smogon, que publica cada mega como una especie aparte. Si falta ese dato, usa la primera habilidad legal. `sim/validate.js` rechaza ahora los equipos cuya habilidad Showdown tendría que cambiar, así que el error no puede volver por la generación, la exportación ni la evaluación.
- **Datos** — `python -m vgc_ai.data.teams --repair` cambió 336 habilidades en la colección M-C, 127 en la muestra de evaluación M-C y 300 en la colección M-A. El resto de cada equipo es idéntico. Huella nueva de la evaluación, `6d9acb7b7dae`. Las colecciones anteriores se conservan en `data/pools/antes-35`.
- **Verificación** — El validador rechazaba 184, 83 y 180 equipos de esas colecciones y ahora ninguno. Casos nuevos de generación y reparación en `tests/test_champions.py`. Reg. G no tenía errores y no cambia.
- **Referencia nueva** — `mc2-r35-20261218`, con las semillas y sorteos ya usados. No hubo jugadas rechazadas.

| Rival y sorteo | Antes | Con equipos corregidos | IC 95 % por parejas |
|---|---:|---:|---:|
| Heurístico, 20 parejas del 18/12 | 25,6 % | 29,4 % | 19,4–39,4 % |
| MCTS, 20 parejas del 18/12 | 16,9 % | 14,4 % | 8,1–21,9 % |
| Heurístico, 60 parejas de 32b | 17,9 % | 15,2 % | 10,8–20,2 % |
| MCTS, 60 parejas de 32b | Sin medir | 14,6 % | 10,8–19,0 % |

- **Efecto en 32b** — Al repetir esos cruces, las redes enseñadas por MCTS ganan el 19,9 % y las de control el 21,2 %. La ventaja de MCTS sobre el control pasa de +4,3 a −1,3 puntos (IC 95 % de −6,6 a 4,0). Las redes son las mismas y se entrenaron con los equipos antiguos.
- **Límites** — Las redes aprendieron de partidas simuladas con el error y no se han vuelto a entrenar. La comparación de 32b con equipos corregidos es exploratoria. La colección guardada dentro de `data/vgc.db` no se ha reparado. Si se exporta, la validación la rechaza y hay que regenerarla.
- **Decisión** — Adoptar los datos corregidos y usar la referencia de 60 parejas. No comparar porcentajes anteriores y posteriores a este cambio. La red en uso no cambia.
- **Aprendizaje transferible** — Un error que afecta por igual a todos los grupos también puede favorecer a uno. Tras corregir los datos hay que repetir la comparación.

### 23/12/2026 · Tarea 32b · Profesor MCTS con 1.000 partidas, mejora sin confirmar

- **Cambio y fundamento** — Se repitió 32a con cinco veces más partidas, tres inicializaciones por grupo y 60 parejas de equipos, para distinguir una mejora real del azar del sorteo.
- **Protocolo** — `mc3-mcts1000-20261223`, con 1.000 partidas etiquetadas por MCTS (200 iteraciones) y 1.000 del heurístico como control. Tasa 0,00003, hasta diez épocas, paciencia 2, semilla 2007 y sorteo 20261225. La regla de decisión es la de 32a, fijada antes de ver resultados. Fueron 480 partidas de la red anterior y 1.440 por cada uno de los otros tres cruces.
- **Resultado** — Contra el heurístico, las redes enseñadas ganaron el 24,2 %, el control el 19,9 % y la anterior el 17,9 %. La mejora sobre la anterior fue de 6,3 puntos (IC 95 % de −0,3 a 12,8) y sobre el control de 4,3 (−0,6 a 9,6). Contra la red anterior ganaron el 51,3 % (44,2 a 58,6). La NLL real fue 1,556 frente a 1,570 del control. No hubo jugadas rechazadas. Con equipos de Viento Afín subieron del 14,3 % al 21,0 % (140 y 420 partidas). Entrenar y evaluar llevó 19 minutos, sin contar el etiquetado.
- **Límites** — Las partidas simuladas y las de evaluación usan equipos con el error de la tarea 35. Al repetir los cruces con equipos corregidos, la ventaja sobre el control desaparece (véase 35). No se midió contra MCTS.
- **Decisión** — No adoptar. No se cumplen dos de las cinco condiciones: la mejora sobre la anterior no excluye el cero y el enfrentamiento directo baja del 45 % en su límite inferior. La aplicación conserva la red anterior.
- **Aprendizaje transferible** — Dos ensayos seguidos apuntaban en la misma dirección y relajar la regla habría adoptado una mejora que no se mantuvo al corregir los datos.

### 23/12/2026 · Tarea 35 · Los Pokémon empezaban con la habilidad de su megaevolución

- **Hallazgo** — Las estadísticas de Smogon asignan a cada Pokémon la habilidad de su megaevolución, y el generador de equipos la usa como habilidad inicial. Ocurre en 336 de las 343 megas de la colección M-C (184 de 200 equipos) y en 300 de las 310 de M-A. Charizard traía el sol y Gengar atrapaba al rival sin megaevolucionar. Reg. G no tiene megas y no está afectado. El validador no avisaba porque Showdown corrige la habilidad sobre el propio equipo y ese equipo corregido se descartaba.
- **Cambio** — La práctica usa ahora la habilidad que asigna Showdown, la primera de la forma base, y guarda los equipos ya corregidos para poder reproducir la partida. Las partidas anteriores se reproducen con sus equipos originales.
- **Verificación** — Caso nuevo en `tests/ai/champions-next.test.cjs` y una partida de M-C por la API, archivada y reproducida. Pasan las pruebas de práctica, revisión, enseñanza, copiloto y reglamentos.
- **Límites** — La primera habilidad no siempre es la más usada. Este cambio no corregía los datos de entrenamiento y evaluación, que se arreglaron después (entrada anterior). Los resultados de M-A y M-C con partidas simuladas, incluidos 32a y 32b, arrastran el error.
- **Decisión** — Adoptar en la práctica. Corregir los datos aparte, porque obliga a repetir la evaluación de referencia.
- **Aprendizaje transferible** — Que un validador acepte un dato no significa que lo deje igual. Conviene comparar la entrada con lo que devuelve.

### 23/12/2026 · Tarea 14 · Daño estimado durante la práctica

- **Cambio y fundamento** — Cada botón de ataque indica el porcentaje de PS que puede quitar. `sim/estimate.cjs` calcula el daño con el simulador sobre una copia del combate. El mínimo supone un rival con la máxima inversión defensiva y la tirada más baja. El máximo, uno sin inversión y la más alta.
- **Información usada** — Del rival solo cuenta lo visible: especie, PS en porcentaje, estado, modificadores y lo que haya revelado. Con Ilusión se calcula sobre el Pokémon que se ve. Los agentes no reciben esta estimación.
- **Verificación** — Cuatro casos en `tests/ai/estimate.test.cjs`. Cambiar el reparto, el objeto o la habilidad ocultos no altera la cifra, y calcularla no modifica la partida ni su azar. En 100 partidas automáticas, el daño real quedó dentro del intervalo en 383 de 399 ataques de M-C (96,0 %) y en 264 de 273 de Reg. G (96,7 %), con un punto de margen por el redondeo. Tarda unos 6 ms por turno, con un p95 de 13 y 20 ms.
- **Límites** — No cuenta críticos, objetos o habilidades sin revelar ni lo que ocurra antes del ataque. No cubre naturalezas que bajan la defensa. No estima el daño a tu compañero. «KO probable» puede fallar, por ejemplo ante Banda Focus. Tras corregir las habilidades (tarea 35), la cobertura en M-C pasó a 351 de 359 ataques (97,8 %).
- **Decisión** — Adoptar. Las redes no cambian.
- **Aprendizaje transferible** — Cuando falta un dato, un intervalo con supuestos explícitos informa mejor que una cifra única. Su cobertura se puede medir.

### 23/12/2026 · Tarea 34a · La corrección señala jugadas que conviene revisar

- **Cambio y fundamento** — Al ensayar la corrección costaba encontrar los fallos y, con el mismo Pokémon en ambos equipos, no se sabía a cuál se atacaba. `sim/teach.cjs` marca ahora con «Revisar» los ataques sin efecto por tipo y los dirigidos al propio compañero. La pantalla se abre en el primer turno marcado por el jugador o, si no hay, en el primer aviso. También distingue «tu» Pokémon del de la IA, muestra abierto lo que pasó después y permite avanzar a la siguiente decisión.
- **Datos** — El aviso no se guarda, no crea lecciones y no llega al entrenamiento. Solo cuenta lo que el jugador corrige.
- **Verificación** — Un caso nuevo en `tests/ai/teach.test.cjs`. Se guardó una corrección completa en el panel sobre una copia del archivo de enseñanza.
- **Límites** — Solo detecta esos dos casos. No juzga objetivos, protecciones ni cambios. Un ataque al compañero puede ser intencionado. Los avisos pueden concentrar las correcciones en estos fallos y dejar otros sin señalar.
- **Decisión** — Adoptar. Las redes no cambian.
- **Aprendizaje transferible** — Una ayuda para etiquetar debe avisar solo de lo comprobable y dejar la decisión a la persona. Si sugiere la respuesta, los datos acaban reflejando la regla.

### 23/12/2026 · Tarea 10b · La creación guiada entiende peticiones directas

- **Cambio y fundamento** — Se probaron veinte peticiones corrientes en M-C. El asistente solo entendió tres y en las demás proponía igualmente cambiar dos Pokémon que nadie había mencionado. Ahora reconoce los nombres (también formas como «Ninetales de Alola») y las acciones de añadir, cambiar uno por otro, quitar, fijar, buscar otro objeto, ataques o set, cubrir una función (Sorpresa, redirección, Intimidación, Viento Afín…), resistir un tipo, ganar aguante o velocidad y prescindir de las megaevoluciones.
- **Criterio** — Una petición concreta solo cambia lo necesario. Si no se entiende, o ya se cumple, se explica y el equipo no se toca. Los sets alternativos salen de la colección y de los objetos y ataques más usados en Smogon. Cada propuesta pasa el validador.
- **Verificación** — Tres casos nuevos en `tests/ai/builder.test.cjs` para Reg. G y M-A, y las mismas veinte peticiones en M-C. Diecisiete producen el cambio pedido, una mejora general o una explicación y las tres restantes («que no use Protect», «¿por qué has elegido a…?» y «quiero ganar») reciben la ayuda. Comprobado en el panel.
- **Límites** — Son reglas de texto y no un modelo de lenguaje. No interpreta preguntas ni nombres de movimientos u objetos concretos. Las peticiones de prueba las redactó el desarrollador.
- **Decisión** — Adoptar. Las redes no cambian.
- **Aprendizaje transferible** — Un asistente que no entiende debe decirlo. Proponer algo plausible en su lugar oculta el fallo y hace perder la confianza.

### 23/12/2026 · Tarea 22 · Reanudación y datos fiables en el entrenamiento por refuerzo

- **Cambio y fundamento** — Se corrigen cinco hallazgos de la [revisión de arquitectura](revision-arquitectura.md). Al reanudar PPO se recuperan el optimizador, el Elo, las ventanas de victorias y los contadores (A8). La entropía baja en un número fijo de actualizaciones aunque el entrenamiento no tenga fin (A9). El almacén S3 pagina y borra versiones antiguas (A10). Una carga de estadísticas fallida deja intacta la anterior y PostgreSQL no se queda con transacciones abiertas (A13). Los datos sin conexión ya no se anteponen a un mes real (A6).
- **Verificación** — Una prueba por hallazgo. La de reanudación comprueba que continuar tras una parada da exactamente los mismos pesos que no haber parado. S3 se probó con un sustituto en memoria.
- **Límites** — PostgreSQL, S3 y el clúster reales siguen sin probarse. No se ha vuelto a entrenar con PPO, así que las redes publicadas no cambian. Sigue abierto A5 (Mofa, Otra Vez, Sustituto y duración de climas no aparecen en la observación), que exige reentrenar.
- **Decisión** — Adoptar.
- **Aprendizaje transferible** — Guardar los pesos no basta para reanudar. La prueba útil compara el resultado con el de una ejecución sin interrupciones.

### 23/12/2026 · Tarea 32a · Profesor MCTS, sin mejora demostrada

- **Cambio y fundamento** — Se reajustó `mc2-r35-20261218` con 200 partidas nuevas etiquetadas por MCTS (200 iteraciones) y, como control, con otras 200 del heurístico con la misma semilla inicial. La hipótesis era que un profesor con búsqueda aportaría mejores decisiones.
- **Protocolo** — Regla, tasa 0,00003, seis épocas como máximo, paciencia 2, semilla 1007 y 20 parejas nuevas de equipos (semilla 20261224) fijadas antes de ver resultados. Hubo 160 partidas por cruce. MCTS produjo 3.795 decisiones y el control 3.502. La validación simulada usa etiquetas del heurístico y favorece al control.
- **Resultado** — Contra el heurístico, MCTS ganó el 16,3 %, el control el 12,5 % y la red anterior el 10,6 %. La mejora sobre la anterior fue de 5,6 puntos (IC 95 % de −1,3 a 13,1) y sobre el control de 3,8 (−3,8 a 10,6). Contra la red anterior ganó el 46,3 % (36,9 a 56,3). La NLL real fue 1,557 frente a 1,573 del control y 1,622 de la anterior. No hubo jugadas rechazadas. Duró 417 segundos, con un pico de 454 MB.
- **Hallazgo** — El sorteo de 20 parejas desplaza mucho el resultado de una misma red (25,6 % y 10,6 %). Se repitió la evaluación del 18/12 y salió idéntica, lo que descarta una regresión. `teach_trial` usa desde ahora 60 parejas.
- **Límites** — Una sola inicialización. El resultado no demuestra que MCTS no sirva. El efecto, si existe, es menor de lo que detecta esta muestra. No se midió contra MCTS, con Elo ni por arquetipos.
- **Decisión** — No adoptar. La aplicación conserva la red anterior. Los pesos quedan en local para consulta.
- **Aprendizaje transferible** — Antes de comparar versiones, conviene medir cuánto cambia el resultado de una misma versión al cambiar los casos de prueba. Esa variación indica cuántos casos hacen falta.

### 23/12/2026 · Tarea 34a · Preparar el entrenamiento con correcciones

- **Cambio y fundamento** — `teach_trial.py` reúne entrenamiento, control, partidas y decisión. El control separa lo que aportan las correcciones de lo que aporta entrenar más. El piloto incorpora `--patience`, que conserva la mejor época según la media de validación simulada y real. Las correcciones no intervienen en esa elección, porque favorecerían memorizarlas. Sin la opción, el piloto se comporta como antes. `suite.run` admite otra semilla de emparejamientos.
- **Panel** — «Enseñar a la IA» muestra el avance hacia los mínimos y los motivos de corrección más repetidos. El panel y Python leen los mínimos y el reparto del mismo archivo, `vgc_ai/resources/teach.json`.
- **Datos** — Ensayo con 160 lecciones sintéticas de 40 partidas y 23 correcciones reservadas. Seguían una regla arbitraria. No proceden del jugador ni representan buen juego.
- **Verificación** — Con `--init` y `--teach` juntos, tasa 0,0002 y dos épocas, la NLL en las correcciones reservadas fue 2,95 frente a 4,46 del control. La red aprende la regla y la aplica a otros emparejamientos. En 24 partidas por cruce quedó por debajo del control contra el heurístico (8 % frente a 21 %) y ganó el 29 % a la red anterior. La regla la rechazó, como debía. No hubo jugadas rechazadas y duró 125 segundos.
- **Ajuste de valores** — Repetir las partidas simuladas del piloto sobreajusta. Con la semilla original, la NLL del control empeoró en las cuatro épocas probadas, y con partidas nuevas mejoró en simuladas y reales. Quedan por defecto la semilla 1007, la tasa 0,00003 y hasta seis épocas con parada temprana. La comparación usó una sola inicialización y la validación, no partidas.
- **Pruebas** — Casos de Python para la regla de decisión, la parada temprana y el reparto común con el panel. La prueba de la API cubre el resumen.
- **Límites** — No hay red entrenada con correcciones reales. Los mínimos y umbrales se eligieron por criterio.
- **Decisión** — Adoptar la herramienta. La tarea 34a sigue abierta hasta reunir correcciones.
- **Aprendizaje transferible** — Obedecer al experto y mejorar el resultado son cosas distintas. Hay que medir ambas, y contra un control entrenado con el mismo esfuerzo.

### 23/12/2026 · Daño en la transcripción

- **Cambio y fundamento** — No hay animaciones entre turnos, así que la transcripción explica qué ocurrió. Indica el porcentaje de PS perdido o recuperado, lo que queda, la causa, la eficacia, los críticos, los golpes múltiples y los fallos o protecciones. Se muestran los dos últimos turnos durante el combate y cada turno completo al corregir.
- **Información oculta** — Usa el registro público que recibe el jugador. Los PS del rival son los porcentajes visibles y nunca valores exactos.
- **Verificación** — Dos casos nuevos en `tests/ai/practice-session.test.cjs`, uno de ellos con partidas completas en las que los PS de la transcripción coinciden con los del campo. Visto en el panel con una partida de M-C.
- **Límites** — Son porcentajes redondeados. No cambian las redes, las opciones ni el formato de exportación.
- **Decisión** — Adoptar.
- **Aprendizaje transferible** — Quien corrige a un sistema necesita ver las consecuencias de cada acción con la misma precisión que el propio sistema.

### 23/12/2026 · Importar equipos de Champions

- **Cambio y fundamento** — Un equipo importado con «Floette» se rechazaba porque en Champions solo existe Floette-Eternal. Al normalizar, una forma base ausente se sustituye si el reglamento admite una única forma, y una megaevolución se convierte en la forma que lleva su megapiedra. Los avisos más comunes del validador se traducen e indican si otro reglamento del mismo simulador admite lo prohibido.
- **Datos** — Assault Vest está en la lista de prohibiciones de M-C de Showdown. No aparece en ninguna de las 1.003 salas de M-C guardadas y sí en 11 de las 28 de M-D. La regla se mantiene.
- **Verificación** — Caso nuevo en `tests/ai/champions-next.test.cjs` y pruebas de editor, constructor y colecciones de los tres reglamentos. Las colecciones y las redes no cambian.
- **Límites** — Los avisos menos frecuentes de Showdown siguen en inglés.
- **Decisión** — Adoptar.
- **Aprendizaje transferible** — Antes de tratar un rechazo como un error, conviene contrastar la regla con datos reales. Un buen aviso distingue un nombre mal reconocido de algo no permitido.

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
