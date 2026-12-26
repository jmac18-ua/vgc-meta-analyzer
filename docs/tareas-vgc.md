# VGC · Plan de trabajo único

Revisión del 26 de diciembre de 2026. **La aplicación funciona de principio a fin en Reg. G, M-A, M-C y M-D, esta última con equipos provisionales y la red de M-C. El objetivo actual es que la red supere a la IA por reglas, a la que la red publicada gana el 14 % de las partidas en M-C.** Esa cifra es con la IA por reglas corregida el 25/12, que ya megaevoluciona. Con la anterior era cerca del 20 % en M-C y M-D. La de 32f, entrenada el 26/12, gana el 41 % y espera la decisión del jugador. Desde el 25/12 trabajan tres modelos a la vez, con el [reparto por encargos](encargos.md).

## Cómo continuar

**Requisito permanente de documentación de IA.** Cada modificación de la IA debe incluir en la misma entrega la actualización de la [guía de construcción](ia-vgc.md) y una entrada fechada en su [registro de cambios](ia-vgc.md#registro-de-cambios). Antes de cerrar la tarea, comprobar que explica el motivo, el funcionamiento, la evidencia, los límites y el aprendizaje reutilizable. Se aplica también a experimentos y cambios de modelo. Véase [AGENTS.md](../AGENTS.md).

- Esta es la única lista activa. Cada modelo trabaja en una tarea cada vez, siguiendo las prioridades y dependencias de este documento y los [archivos y reglas de su encargo](encargos.md). Las antiguas [notas de datos](modelo-a.md) y [notas de IA](modelo-b.md) conservan las pruebas y decisiones históricas.
- Al cerrar una tarea, conservar su ID, marcarla y registrar fecha, pruebas, resultado y limitaciones aquí. Si queda una parte pendiente, darle un criterio de cierre propio.
- Comprobar memoria y estado antes de iniciar procesos. Alternar importación, captura, simulación intensiva y entrenamiento. Usar pruebas en serie y bases temporales. Mantener las copias del historial y los modelos publicados.
- Consultar `npm run data:status` y `npm run capture:status`. Antes de entrenar usar `npm run data:pause` y confirmar la parada. Cuando termine cualquier entrenamiento y haya memoria, `npm run data:resume` permite reanudar las descargas. No retirar manualmente las reservas de procesos.

## Próximos pasos

Orden revisado el 26/12/2026. El detalle y el criterio de cierre de cada tarea están en P0, P1 y P2.

| Orden | Tarea | Quién | Depende de | Qué se obtiene |
|---:|---|---|---|---|
| 1 | Exportar la red de **32f** y ponerla en la aplicación | Opus | Permiso del jugador. Cumple la regla en M-C. En M-D, una medida previa de 400 partidas da un 40,5 % contra la IA por reglas, frente al 16,5 % de la actual | Mejor rival y copiloto en M-C y M-D |
| 2 | Revisar la regla del autojuego y **46** Series | Astra | Nada | Permite empezar 37. Series BO3 con marcador |
| 3 | **15** Probar el copiloto en Showdown | Astra y jugador | Una partida privada permitida | Copiloto validado con el cliente oficial |
| 4 | **37** Autojuego en M-C | Opus | Preparado, partiendo de la red de 32f. Falta la revisión de la regla por Astra y el permiso del jugador | Intento de superar a la IA por reglas |
| 5 | **38** Prueba final independiente | Opus | Red elegida en la decisión 1 o en 37 | Medida con partidas reales que ninguna red ha visto |
| 6 | **45** Correcciones más rápidas | Hydrogen | Nada | [Análisis de interfaz](analisis-interfaz.md) |

**En paralelo**

- **34a** · El jugador juega y corrige en M-C. Hay una partida de M-C guardada, sin marcas ni correcciones. Lo que corrija ahora sirve también para las redes siguientes, porque se guarda la partida completa y no lo que veía la red.
- **40** · Pruebas sin ejecutar. Caben mientras no haya un entrenamiento en marcha.
- **25b** · Consultar en enero las estadísticas de diciembre. Si incluyen M-D, sustituir la colección provisional de **02c**.

**Por qué este orden**

- **36 y 41 antes que 32c.** Cambiar la observación o el profesor invalida la comparación entre redes. Hacerlo después obligaría a repetir 32c y 37. La red actual tampoco sabe cuántos turnos quedan de Viento Afín, el arquetipo con peores resultados el 18/12, aunque no está demostrado que sea la causa.
- **Más partidas.** La red actual aprendió de 200 partidas simuladas. En Reg. G se usaron 3.500 y la imitación llegó al 36 % contra la IA por reglas.
- **Autojuego después.** En Reg. G fue lo que llevó la red del 36 % a alrededor del 60 %. En M-C no se ha probado. Los reglamentos no son comparables, así que es un indicio y no una previsión.
- **No insistir ahora con MCTS como profesor.** Dos ensayos (32a y 32b) no demostraron mejora y la ventaja desapareció con los equipos corregidos.

**Decisiones del jugador**

1. Decidir si el constructor debe entender lenguaje libre, lo que implica un modelo de lenguaje con su coste o descarga (10c).
2. Elegir el alcance de las tareas aplazadas 23 y 24 cuando la red de M-C esté adoptada.

## Estado de la aplicación

| Reglamento | Equipos locales | Crear y practicar | Red neuronal |
|---|---:|---|---|
| Reg. G | 200 | Sí | Disponible con ONNX nativo en Windows |
| Champions M-A | 200 | Sí | Sin modelo publicado |
| Champions M-C | 200 | Sí | ONNX experimental. «Jugar» la propone para poder corregirla, con la IA por reglas como alternativa |
| Champions M-D | 200 provisionales | Sí, con aviso | La de M-C, prestada. Sin entrenamiento propio |

El constructor conversacional aplica reglas a equipos existentes. El copiloto funciona en Reg. G, M-C y M-D, y se ha probado en prácticas y con salas locales. Falta validar la conexión con el cliente oficial en una partida privada permitida.

| Historial | Salas totales | Cronología válida | Ambas hojas | Ambas hojas y ambos Elo | Decisiones reconstruidas |
|---|---:|---:|---:|---:|---:|
| M-C, incluido BO3 | 1.003 | 1.000 | 996 | 838 | 12.942 |
| M-D, incluido BO3 | 29 | 20 | 17 | 17 | 268 |
| Total | 1.032 | 1.020 | 1.013 | 855 | 13.210 |

Último corte auditado. Las 12 salas anteriores sin cronología siguen en el análisis del meta. Siete salas válidas carecen de hojas. Las decisiones incluyen acciones parcialmente desconocidas y excluyen las salas en reserva. Hay 26 muestras agregadas de Smogon, 24 de ellas de M-C y M-C BO3 entre septiembre y noviembre. Los cortes de Elo de un mismo periodo se solapan.

## P0 · Datos fiables y entrenamiento reproducible

- [x] **29. Validar la reconstrucción**. 17/12. Se eliminaron la anticipación de reservas y hojas tardías y la persistencia de estimaciones sintéticas. Se verificaron objetivos, habilidades, formas, Encore y máscaras. Pasaron 28 pruebas de test_replays.py y test_sim.py. Véase el [contrato](datos-v1.md).
- [x] **31. Fijar la evaluación**. 17/12. Se congelaron manifiestos .jsonl.split.json en data/exports para M-C (21/2/10 salas de entrenamiento, validación y prueba) y M-D (10/1/3). El piloto consume solo entrenamiento y validación reales. Se comprobaron estabilidad, exclusión BO3 sin vínculo y rechazo de duplicados. Las dos series del primer piloto M-C quedan fuera de prueba. Muestras pequeñas, sin garantía de diversidad.
- [x] **27a. Ampliar M-C por lotes**. 17/12. Se alcanzaron 1.000 de 1.000 salas válidas con copias verificadas y lotes de hasta 25. M-D alcanza 20 salas y 14 grupos, 11 con hojas. Véase el cierre de 27a.
- [x] **05b. Proteger y reproducir el estado actual**. 18/12. [Recuperación](recuperacion.md). El índice original denegó escritura. Se conservó el historial y un commit de 220 archivos en un repositorio local independiente, sin publicar. Paquete Git verificado y clonado. npm ci en raíz, sim y web, compilación de servidor, Vite y panel, datos regenerados y prácticas de Reg. G y M-A en Windows. En el clon pasaron 28 pruebas de Python y se omitió M-C sin el simulador adicional. En el árbol principal pasaron las 29, incluidas las de M-C, y 100 de Node con tres opcionales omitidas. ONNX de Reg. G terminó la partida sin rechazos. Se verificaron tres bases y 119 archivos de copia en total. Restauración aislada de 1.032 salas y 1.031 detalles con la huella original. No se ejecutó el flujo remoto de CI ni se hizo una copia externa.
- [x] **39. Proteger el trabajo actual**. 24/12. Código y documentación en la rama `consolidacion` de GitHub, repositorio público, sin datos personales, partidas ni pesos. `main` tiene un cambio del README que choca con el de esta rama y habrá que resolver al integrarla. Los datos van cifrados a otro repositorio, `vgc-datos`, privado, con `scripts/private-backup.cjs`. Ensayo local con los datos reales correcto: 196 archivos, 105 MB cifrados, huellas iguales, y se abren las bases, 78 puntos de control y 14 modelos ONNX restaurados. Primera copia real `copia-20261224-0830` subida, descargada y verificada el 24/12. Repetirla tras cada tanda de correcciones o cada red nueva. [Uso y restauración](recuperacion.md).
- [ ] **25b. Obtener estadísticas M-D**. Consultar la disponibilidad sin mezclar periodos, cortes ni reglamentos. Importar cuando exista una referencia compatible y verificar procedencia e integridad. Esta espera no bloquea M-C. Consultado el 23/12: noviembre de 2026 solo incluye M-C y diciembre no está publicado. Próxima consulta en enero de 2027. 25/12: diciembre sigue sin publicar.
- [ ] **02c. Completar M-D**. 25/12: habilitado en el panel con 200 equipos provisionales, los 12 distintos vistos en hojas abiertas y 188 derivados de la colección de M-C, todos legales y separados de los 100 de evaluación. No se admiten para entrenar. Usa la red de M-C, porque los dos Pokédex son idénticos. En 400 partidas gana el 22,8 % a la IA por reglas (18,2–27,0). [Detalle](ia-vgc.md#registro-de-cambios). **Falta** sustituir la colección cuando haya estadísticas (25b), capturar más partidas de M-D, con permiso del jugador, y entrenar una red propia.

## P1 · Crear equipos, practicar y recibir asistencia

- [x] **32. Segundo piloto M-C**. 18/12. [Informe y comandos](evaluacion-mc2.md). Entrenamiento secuencial con 10.719 decisiones reales y 3.533 simuladas por variante. El peso real de 35 % ganó por NLL media de validación (1,586 frente a 1,618 con 70 %). Hay sobreajuste y el 100 % de decisiones reales procede de BO3. La prueba se abrió después de seleccionar la red. NLL de 1,736 frente a 2,134 del primer piloto, con solo cuatro series útiles. Las 130 salas en reserva siguen sin utilizar. Se preservaron los pesos previos y se verificó la copia posterior de 14 archivos.
- [x] **16. Evaluación del segundo piloto**. 18/12. 800 partidas completas en cinco cruces, tres arquetipos, dos semillas, lados y equipos alternados. Cero rechazos. La segunda red ganó 105/160 al primer piloto, 41/160 al heurístico y 27/160 a MCTS. El primero ganó 11/160 y 13/160 respectivamente contra esos dos rivales. Mejora frente al heurístico de 18,75 puntos (IC 95 % por parejas de +8,75 a +28,13). El intervalo de mejora frente a MCTS incluye el cero. Véanse latencias, memoria y desglose en el informe.
- [x] **11d. Servir el modelo de Champions M-C**. 18/12. ONNX local opcional en prácticas, con verificación de formato, vocabulario, Pokédex, grafos y salidas. Se rechazó el modelo de Reg. G al solicitar M-C. Las 1.423 decisiones de las 160 partidas repetidas contra el heurístico coincidieron con PyTorch. Prácticas de ambos reglamentos y selección por API verificadas. El heurístico sigue siendo el predeterminado. Servidor, web y panel compilados. Pasaron 43 pruebas de Python. En Node pasaron 100 de 104, tres de servidor privado quedaron omitidas y se corrigió una referencia de prueba fuera de ámbito. Las siete del bloque afectado pasaron al repetirlo. No se comprobó visualmente el navegador.
- [x] **34. Enseñar a la IA**. 23/12. Apartado del panel para jugar contra la red, marcar fallos y corregirlos al terminar. Archivo permanente en `data/teaching.sqlite`, exportación con `npm run teach:export` y opción `--teach` en el piloto. Pruebas de Node y Python superadas y recorrido completo en M-C. [Diseño y límites](ia-vgc.md#enseñar-con-partidas-propias).
- [ ] **34a. Entrenar con correcciones**. Herramienta preparada y ensayada con lecciones sintéticas (`vgc_ai.train.teach_trial`), con control y regla de decisión fijada. El panel muestra el avance, avisa de ataques sin efecto o contra el compañero y, desde el 24/12, enseña los dos equipos con sus estadísticas y si cada ataque derrotaba a su objetivo (`teach.test.cjs` 8/8). Durante el combate se ven los seis Pokémon de la IA con lo que ya se sabe de cada uno. **Falta** reunir correcciones del jugador en M-C, al menos 60 para entrenar, 12 reservadas y 10 emparejamientos. A 24/12 hay cero. Partir de la mejor red disponible en ese momento. Cierre: ejecutar el ensayo con correcciones reales y registrar la decisión. [Pasos](ia-vgc.md#enseñar-con-partidas-propias).
- [x] **32a. Ajuste con profesor MCTS**. 23/12. Ejecutado con 200 partidas, control, parada temprana y regla prefijada. 16,3 % contra el heurístico frente a 10,6 % de la red anterior, con un intervalo que incluye cero, y 46,3 % contra ella. **No se adopta.** [Resultado](ia-vgc.md#registro-de-cambios).
- [x] **32b. Segundo intento con MCTS**. 23/12. 1.000 partidas del profesor, tres semillas y 60 parejas. 24,2 % contra el heurístico frente al 17,9 % de la red anterior (mejora de 6,3 puntos, IC 95 % de −0,3 a 12,8). No cumple la regla y **no se adopta**. Con los equipos corregidos de 35, la ventaja sobre el control desaparece. [Resultado](ia-vgc.md#registro-de-cambios).
- [x] **35. Habilidades anteriores a la megaevolución**. 23/12. Corregidos la práctica, el generador, las colecciones M-A y M-C y la muestra de evaluación. El validador rechaza el error (`test_champions.py` 7/7). Nueva referencia de `mc2-r35-20261218` con 60 parejas, 15,2 % contra el heurístico y 14,6 % contra MCTS. Las redes no se han vuelto a entrenar. [Detalle](ia-vgc.md#registro-de-cambios).
- [x] **36. Ampliar la observación de la red**. 24/12. Recoge el hallazgo A5, antes en 22. La versión 2 añade diez efectos temporales y los turnos restantes de clima, campo, Espacio Raro, Viento Afín y pantallas, solo con información pública. Sin discrepancias con el simulador ni incoherencias en 1.000 partidas reales. Las redes actuales conservan su observación y repiten 640 partidas idénticas. Pasan `test_sim.py`, `test_train.py`, `test_replays.py`, `test_teach.py`, `test_champions.py` y las de práctica neuronal. En Windows no se ejecutaron `test_api`, la prueba del servidor web ni la del bot, por falta de bibliotecas. No se ha medido si mejora el juego, eso corresponde a 32c. [Detalle](ia-vgc.md#registro-de-cambios).
- [x] **41. Daño con campos y pantallas**. 24/12. La IA por reglas ya los tiene en cuenta, contrastado con el simulador en 28.872 casos. Contra la anterior gana el 52,9 % en M-C (49,6–55,8) y el 49,8 % en Reg. G, sin mejora demostrada. Adoptada como profesora de 32c. Las redes actuales reciben lo mismo que antes, con 480 partidas idénticas. MCTS conserva el cálculo anterior. [Detalle](ia-vgc.md#registro-de-cambios). Planteamiento original, descubierto en 36. La calculadora de la IA por reglas no tiene en cuenta campos, presentes en el 42 % de los turnos reales de M-C, ni Reflejo, Pantalla de Luz o Velo Aurora. Hacerlo antes de 32c, porque esa IA genera los ejemplos con los que aprende la red. Una entrada de las redes actuales sale de esta calculadora, así que deben seguir recibiendo el cálculo anterior. Cierre: contraste con el simulador, comparación por 60 parejas de la IA por reglas nueva contra la anterior y nueva referencia si se adopta.
- [x] **32c. Nueva red base con equipos corregidos**. 24/12. **No adoptada.** La mejor de 18 redes gana el 59,4 % a la actual y mejora 8,3 puntos contra MCTS, pero su mejora contra la IA por reglas (+5,2 puntos, de −2,3 a 12,9) no cumple la regla fijada. Más partidas simuladas sí ayudan: 12,8 % con 200, 21,0 % con 1.000 y 25,9 % con 3.500. La observación ampliada no muestra diferencia. [Detalle](ia-vgc.md#registro-de-cambios). Planteamiento original: La observación de 36 y la IA por reglas de 41 están listas. La red actual aprendió de 200 partidas simuladas con el error de 35. Entrenar con las decisiones reales y partidas nuevas de la IA por reglas en tres tamaños (por ejemplo 200, 1.000 y 3.500), con parada temprana y tres semillas. Comparar la observación antigua y la nueva con las mismas partidas para saber qué aporta cada cambio. Fijar la regla antes de empezar y usar la referencia de 60 parejas (14,6 % contra la IA por reglas nueva y 14,6 % contra MCTS). Cierre: red adoptada o descartada, con la curva de tamaño registrada.
- [x] **32d. Red base con más partidas**. 24/12. **No adoptada por la regla, aunque es mucho mejor.** Gana el 43,3 % a la IA por reglas frente al 18,2 % de la actual (+25,1 puntos, de 21,5 a 28,8) y el 74,5 % a la red actual. Incumple la condición de cero jugadas rechazadas por 3 rechazos en una sola partida, causados por Sellar y no por una jugada prohibida que la red conociera. [Detalle](ia-vgc.md#registro-de-cambios). Planteamiento original: Continúa 32c, cuya curva aún subía con 3.500 partidas. Probar 10.000 y un peso menor de las decisiones reales, porque la red parece memorizarlas. Antes de empezar, medir la memoria (32c llegó a 730 MB con 3.500), fijar por escrito la regla, usar sorteos nuevos y unas 120 parejas en la confirmación para detectar mejoras de 5 o 6 puntos. No repetir la confirmación de 32c. Cierre: red adoptada o descartada.
- [x] **32e. Repetir la confirmación de la red de 32d**. 24/12. **No adoptada por la regla.** En 4.652 parejas nuevas gana el 42,5 % a la IA por reglas frente al 19,3 % de la actual (+23,2 puntos, de 22,4 a 24,1) y el 74,8 % a la red actual. Incumple la condición de cero jugadas ilegales por 12 jugadas en 2 de 74.432 partidas. La causa era la máscara, que no dejaba elegir la única jugada legal, y está corregida, también en la aplicación. No quedan parejas para otra confirmación. **Decisión del jugador:** usar la red como excepción o seguir con la actual. [Detalle](ia-vgc.md#registro-de-cambios).
- [x] **32f. Red base con la profesora corregida**. 26/12. **Cumple la regla, sin adoptar todavía.** Con la receta de 32d y 10.000 partidas nuevas, gana el 41,0 % a la IA por reglas frente al 35,2 % de la de 32d (+5,8 puntos, de 3,1 a 8,4) y el 14,5 % de la actual (+26,5, de 24,0 a 28,8). En directo gana el 55,6 % a la de 32d y el 77,3 % a la actual. Megaevoluciona en 2.127 de los 2.131 turnos en que puede, frente a 116 de 5.980 la de 32d. Sin jugadas ilegales. **Decisión del jugador:** exportarla y ponerla en la aplicación. [Detalle](ia-vgc.md#registro-de-cambios). Planteamiento original: La IA por reglas no megaevolucionaba en Champions, y las redes de M-C lo aprendieron de ella: la de 32d no lo hizo en 131 turnos simulados en los que podía. Repetir la receta de 32d (10.000 partidas, observación v2 y peso real de 0,15) con la IA corregida. Hay que generar de nuevo las partidas simuladas en cualquier caso. Escribir antes la regla, con la frecuencia de megas como dato informativo. Cierre: red elegida como partida de 37, o descartada.
- [ ] **37. Autojuego en M-C**. 25/12: **preparado y ensayado, sin entrenar**. `run_local.py --init` parte de una red ya entrenada y funciona en M-C. Ensayo con 15.556 decisiones: sin jugadas ilegales, unas 165 decisiones por segundo y 1,3 GB entre Python y Node. Cien actualizaciones serían algo más de media hora. La regla está escrita en `vgc_ai/train/selfplay_trial.py` y probada en pequeño. La NLL real empeora unas 0,0034 por actualización, así que hay candidatas tempranas. Al comprobar las mecánicas se corrigió la IA por reglas, que nunca megaevolucionaba. [Detalle](ia-vgc.md#registro-de-cambios). **Falta** que Astra revise la regla, y permiso del jugador para entrenar. La red de partida es `pilot-mc5f-20261226-2`, elegida por la regla de 32f. Cierre: comparación contra la IA por reglas, MCTS y la red de partida según la regla. Hito: superar el 50 % contra la IA por reglas con el intervalo por encima de esa cifra.
- [ ] **38. Prueba independiente con partidas reales**. Separada de 32c. Hay 130 salas de M-C en reserva sin convertir, 106 con hojas y ambos Elo. Definir por escrito métrica, cortes de Elo y criterio antes de abrirlas y usarlas una sola vez, con la red ya elegida. Todas las decisiones reales proceden de BO3. Las cuatro BO1 guardadas no traen hojas, así que el resultado no se podrá extender a BO1.
- [x] **10b. Mejorar la creación asistida**. 23/12. Entiende peticiones directas (añadir, cambiar, quitar, otro objeto, ataques o set, funciones, resistencias, sin megas) y no toca el equipo si no las entiende. Consulta el meta y la calculadora y propone sets de fuera de la colección. Ocho pruebas de Node y recorrido en el panel. [Detalle y límites](ia-vgc.md#registro-de-cambios).
- [ ] **10c. Lenguaje libre en la creación asistida**. Pendiente de decisión del jugador. Comparar un modelo de lenguaje local y uno externo para preguntas y peticiones abiertas, con su coste, privacidad y funcionamiento sin conexión. Las propuestas deben seguir pasando por el validador.
- [x] **22. Completar las pruebas de fiabilidad**. 24/12. Corregidos A6, A8, A9, A10 y A13, con una prueba por hallazgo. A5 pasó a 36. `Bridge.recv` cierra el simulador a los 60 segundos sin respuesta, con una prueba que comprueba que no quedan procesos huérfanos. PostgreSQL, S3 y Redis reales se comprobarán en 23, porque la aplicación local no los usa. [Revisión de arquitectura](revision-arquitectura.md) al día.
- [ ] **13. Integrar el copiloto con el cliente oficial**. 25/12: apartado propio en el panel, ventana estrecha y pasos de conexión. Funciona en Reg. G, M-C y M-D, tanto en la práctica como en directo, con la red experimental de M-C para los dos últimos. **Falta** validar en una sala privada permitida la lectura autorizada de la petición del jugador, sin credenciales almacenadas. Ofrece hasta tres acciones legales y descarta las antiguas al cambiar de turno. Elección manual.
- [x] **14. Explicaciones en directo**. 25/12. Cada sugerencia muestra a quién ataca, su rango de daño, el riesgo de un cambio, lo que puede hacer el rival y quién va antes, con las hojas abiertas si las hay. Separa lo ya usado, lo que está en la hoja y lo supuesto. Contrastado con la práctica en 2.156 opciones, con dos diferencias, ambas de Final Gambit, que no se puede estimar y ahora se omite. **Límites.** No cuenta críticos, prioridad de movimientos ni objetos sin revelar, y la vista previa no lleva explicación. [Detalle](ia-vgc.md#registro-de-cambios).
- [ ] **15. Validar el uso real permitido**. Comprobar ambos lados, BO3, temporizador, reconexión y rechazo de acciones. Suspender sugerencias si el estado es dudoso. Mantener el bloqueo de partidas puntuadas y ofrecer revisión posterior cuando la asistencia esté prohibida. 25/12: probado con tres salas simuladas, BO3 con hoja abierta incluida, con respuesta en unos 0,4 segundos. Falta el cliente oficial.

## P2 · Experiencia de uso y mantenimiento

- [x] **33. Rediseñar la interfaz de IA**. 23/12. Cinco apartados con dirección propia (Inicio, Jugar, Enseñar a la IA, Mis equipos y Metajuego). Combate con campo, PS, estados, clima y botones por movimiento, corrección con el mismo selector y modo oscuro. Comprobado en el panel con una partida completa de M-C contra la red y una corrección guardada, a unos 1.200 y 390 px y sin desbordamiento horizontal. **Límites.** La prueba de navegador se adaptó, pero no se ha ejecutado porque Playwright no está instalado. El editor, la calculadora y el copiloto heredan los estilos sin rediseño propio. **Ampliación del 23/12.** La transcripción incluye el porcentaje de daño y su causa. El contraste del texto cumple 4,5:1 (3:1 en texto grande) en ambos temas en los cinco apartados, el combate, la corrección, el editor, la calculadora, la creación guiada, el copiloto y la revisión de jugadas, medido con un script en el navegador. Al confirmar un turno se perdía el foco del teclado y ahora vuelve a la pregunta del turno. No se ha probado con lector de pantalla. Los nombres de movimientos y objetos siguen en inglés.
- [x] **19. Verificar imágenes**. 23/12. Se contrastaron los identificadores con el directorio de Showdown. Todas las especies legales de los cuatro reglamentos tienen identificador. Faltaban las imágenes de 11 megaevoluciones de M-C y M-D (entre ellas Raichu, Staraptor y Falinks), que ahora se toman de la carpeta de animados. Con las animaciones del sistema desactivadas se muestra el primer fotograma. Si todo falla queda el dibujo generado, con el nombre siempre visible. Solo Rockruff-Dusk carece de imagen en Reg. G. Las imágenes se cargan de Showdown bajo demanda y no se redistribuyen.
Las tareas 42 a 47 salen del [análisis de interfaz](analisis-interfaz.md) del 25/12.

- [x] **42. Combate en una sola pantalla**. 25/12. Campo y acciones a la izquierda, transcripción y equipo de la IA a la derecha. La transcripción se abre al principio de lo que acaba de pasar. Atajos de teclado, que se pueden desactivar, y sin el puesto vacío en los cambios obligados. Cuatro partidas completas y otras parciales en Reg. G, M-C y M-D, jugadas con el teclado: a 1280×900 el botón de confirmar queda como mucho a 867 px, y a 1280×720, a 718. En móvil (390×844) caben el campo y los ataques, con el botón de confirmar siempre visible, aunque los cambios pueden quedar debajo. Con el copiloto activado, el lateral se desplaza por dentro. **Límites.** No se ha probado en un teléfono real ni con lector de pantalla. La prueba automática de navegador está adaptada, pero no ejecutada en Windows.
- [x] **43. Información del campo**. 26/12. Hecha por Astra y revisada en una práctica de M-D a 1280×900 y 390 px, sin desplazamiento horizontal. Si la duración depende de un objeto oculto del rival, enseña las dos posibilidades. Las pruebas de `field.test.cjs` comparan lo mostrado con el simulador en Reg. G y M-C, y comprueban que los datos ocultos del rival no cambian la vista. Ninguna descripción de los movimientos de las cuatro colecciones queda en inglés. **Límites:** el orden es una estimación a igual prioridad y no cuenta objetos ni habilidades ocultos. Falta probarlo en un teléfono real. Planteamiento original: Turnos restantes de clima, campo, Viento Afín y Espacio Raro, subidas y bajadas, orden de velocidad, PS y objeto propios, y descripción de cada movimiento. Lo que el jugador no pueda saber se marca como desconocido.
- [x] **44. Elegir equipo**. 25/12. Hecha por Hydrogen y revisada en 1280×900 y 390 px, sin desplazamiento horizontal: búsqueda, inicio de partida y equipo recordado tras recargar. **Límites:** con un equipo elegido, el botón de jugar puede quedar por debajo de la ventana. Falta probarlo en un teléfono real. Planteamiento original: Buscador por nombre o Pokémon con los seis iconos, último equipo recordado y equipos propios arriba. Explicar qué rival es más fuerte.
- [ ] **45. Correcciones más rápidas**. Resaltar los turnos con KO o cambios bruscos y abrir en el primero, con los equipos y el daño desplegados.
- [ ] **46. Series y resultados**. BO3, hoja abierta opcional, marcador y últimas partidas por reglamento y rival.
- [x] **47. Metajuego directo**. 26/12. Hecha por Hydrogen y revisada a 1280×900 y 390 px: recuentos y tabla antes que los filtros, con la última captura junto al título. Planteamiento original: Datos antes que filtros y paneles, con la fecha de la última captura visible.
- [ ] **40. Ejecutar las pruebas pendientes**. 24/12. La primera ejecución en GitHub falló en tres pruebas del copiloto porque el copiloto simulado podía proponer el mismo cambio en los dos puestos. Reproducida la CI en un clon limpio. Con los arreglos pasan Node, el panel y Python 3.10 en Linux, incluidas `test_api`, `test_dist.py` y las del servidor y el bot. El trabajo de pruebas ya pasa entero en GitHub (`fd1047b`), con 119 pruebas de Node, 95 de Python y el recorrido en navegador. Las cinco imágenes de Docker se construyen (`392eb31`), después de actualizar su `pip` e incluir `sim/showdown.cjs`. No se ha arrancado ninguna. Con permiso para instalar `httpx`, Playwright y el navegador de prueba, ejecutar `test_data.py::test_api` en Windows, la prueba de navegador adaptada al rediseño, `test_dist.py` en WSL y las tres del servidor privado. Al subir la rama (39), revisar también la CI, que nunca se ha ejecutado con estos cambios. Cierre: resultado de cada una registrado aquí y fallos corregidos.
- [ ] **04b. Verificar la protección de memoria en vivo**. Las copias y restauración están probadas. Registrar pausa por debajo de 768 MiB y reanudación a 896 MiB durante una sesión conectada si se dan las condiciones. No forzar falta de memoria.
- [ ] **04a. Caducidad en LocalStack**. Con un entorno temporal, comprobar eliminación efectiva de registros incompletos y conservación de partidas terminadas. Independiente del historial SQLite.

## Aplazadas

- [ ] **23. Despliegue y fuentes adicionales**. Revisar infraestructura, servicios, permisos, persistencia y restauración. Incluye probar PostgreSQL, S3 y Redis reales. Valorar equipos de torneos verificados.
- [ ] **24. Funciones sociales y torneos**. Decidir el alcance de usuarios, chat, entrenadores y torneos antes de diseñarlos.

## Entregas completadas

- [x] **11c. Rival neuronal de Reg. G**. Inferencia ONNX en Windows, selección del agente y comprobaciones de compatibilidad. La extensión a Champions se sigue en 11d.
- [x] **32a. Primer piloto M-C**. Entrenamiento y evaluación experimentales documentados arriba.
- [x] **01. Centralizar el reglamento**. Se comparte el registro de formatos y se comprueba la compatibilidad. Reg. G y M-C tienen modelos neuronales separados. M-A y M-C permiten construcción y práctica por reglas.
- [x] **02a. Validar equipos de Reg. G**. Se corrigieron las especies base repetidas. Los 200 equipos regenerados pasaron la validación de Showdown.
- [x] **02b. Habilitar Champions M-A para construir y practicar**. 200 equipos validados, 66 puntos, formas duplicadas, megaevolución y partidas completas comprobadas. Sin entrenamiento neuronal.
- [x] **03. Unificar el cálculo del meta**. Paginación de DynamoDB, filtros comunes, empates y Elo probados. El panel local distingue los equipos de vista previa, los observados en campo y las salidas completas.
- [x] **04. Recuperar capturas y evitar duplicados**. Se comprobaron reenvíos, fallos de escritura, recuperación de conexión, Elo tardío y persistencia. Véanse las evidencias del anexo.
- [x] **05a. Separar compilaciones**. TypeScript del servidor y React comprobados. El panel local arranca con `npm run panel` sin los binarios nativos de Vite.
- [x] **06. Conectar las fichas al historial y a Smogon local**. Express consulta SQLite y la referencia de Smogon por especie. La ficha identifica el mes, corte, reglamento y tamaño de la muestra y avisa si pertenece a otro formato.
- [x] **06a. Revisar la interfaz de principio a fin**. Probar en pantalla estrecha y de escritorio, con ratón y teclado. Verificar contraste, persistencia del tema al recargar, cierre de fichas, filtros conservados, ausencia de datos y retorno del asistente al panel. Completar una práctica y comprobar que no altera el historial público.
- [x] **06b. Comparar fuentes**. Añadir la clasificación ponderada de Smogon por periodo y reglamento junto al uso observado. Mostrar las selecciones aplicadas, incluidas fechas y Elo. Mantener independientes corte de Smogon y Elo medio. Si faltan datos compatibles, indicar la ausencia.
- [x] **07. Tendencias y cobertura**. Comparar periodos equivalentes en puntos porcentuales con sus recuentos. Identificar partidas sin observaciones, selecciones de cuatro desconocidas y series BO3 solo cuando se puedan vincular. Distinguir resultados por sala y por serie.
- [x] **08. Composiciones e incertidumbre**. Ampliar las parejas a tríos y equipos de seis. Abrir la composición desde una ficha conservando filtros, mostrar muestra e incertidumbre de victorias y distinguir los sets conocidos de los inferidos.
- [x] **09a. Seleccionar y exportar equipos**. Se pueden fijar especies, elegir estrategia, recorrer propuestas y copiar el texto del equipo.
- [x] **09b. Crear un editor compartido**. Importar texto de Showdown, editar sets y guardar versiones locales. Validar por campo y reglamento. Verificar que exportar y volver a importar conserva los datos competitivos y que se puede practicar con la versión guardada.
- [x] **10. Construir en conversación**. Conservar el equipo parcial, estilo, amenazas y restricciones. Generar dos alternativas legales con explicaciones de sinergia, velocidad y daño. Permitir aceptar, rechazar y deshacer. Probar la petición «mantén estos dos y mejora el cruce contra lluvia».
- [x] **11a. Abrir una práctica contra un rival por reglas**. React usa `/api/practice` y `sim/practice.cjs`. Se verificaron la selección inicial, turnos, final de partida y abandono.
- [x] **11b. Mejorar la práctica**. Añadir revancha con el mismo equipo y recuperación tras recargar. Probar acciones inválidas, pérdida de conexión y caducidad. Comprobar que el cliente solo recibe información visible para el jugador.
- [x] **12. Añadir revisión posterior.** Guardar el registro por turnos y permitir comparar la jugada propia con alternativas legales usando solo lo conocido en ese momento. **Aceptación** — se puede repetir un turno con la misma semilla y probar otra línea sin modificar la partida guardada.
- [x] **17. Guardar equipos destacados por Elo y BO3**. Permitir elegir los primeros X equipos observados por Elo y guardar una selección BO3 separada. Mostrar filtro, fecha, criterio de orden, tratamiento de empates y Elo desconocido. Evitar duplicados y distinguir una sala de una serie.
- [x] **18. Personalizar la clasificación**. Permitir ponderar uso, victorias y otros criterios disponibles, explicar la puntuación y restablecer el orden original. Mostrar el tamaño de muestra.
- [x] **20. Biblioteca de equipos propios**. Crear una pantalla para listar, abrir, duplicar y versionar los equipos guardados por el editor 09b. Recuperarlos al reiniciar y enviarlos a práctica tras validar el reglamento.
- [x] **21. Integrar la calculadora de daño**. Atacante, defensor, campo, movimiento y rangos comprobados con el simulador. Se reutiliza en 10. La incorporación al futuro copiloto se verifica en 14.
- [x] **25a. Smogon M-C**. Se incorporaron 24 cortes mensuales con procedencia y huella verificadas. Las variantes BO3 tienen identificador propio.
- [x] **26. Actualización incremental**. Catálogo, lotes acotados, copia y conservación de periodos y equipos.
- [x] **27. Repeticiones públicas**. Importador con pausa, cursor persistente por periodo, deduplicación, control de recursos y copias.
- [x] **28. Eventos y hojas abiertas**. Registro v1 de repeticiones y capturador local. 40 salas con ambas hojas. Las doce salas anteriores conservan sus resúmenes.
- [x] **30. Validación y exportación parcial**. Cobertura por formato, incidencias, eventos y ejemplos. JSONL separado por lado y turno con agrupación de series identificadas. El piloto posterior utilizó partidas completas.
- [x] **30a. Exportación vgc-replay/1**. Importador de Python probado con 47 salas de ambos reglamentos y modalidades. 836 decisiones. Exportación parcial conservada.

## Registro de revisión

24/12/2026 · Se contrastó el plan con el código, los informes de entrenamiento, el archivo de enseñanza, las copias y el repositorio remoto. Se añadió «Próximos pasos», se crearon 36 a 40, A5 y la prueba independiente se separaron de 22 y 32c, y los cierres del 17/12 pasaron a un anexo sin cambios de texto. No se ejecutaron pruebas ni entrenamientos.

17/12/2026 · Se verificaron los dos JSONL más recientes con el importador Python y pasaron 21 pruebas seleccionadas de datos, constructor, simulador de Champions y sesiones de práctica. No se repitió el entrenamiento ni la suite completa.

## Anexo · Cierres del 17/12/2026

### Comprobación de 29 y 31 · 17/12/2026

Se usaron 12 combates por reglamento con sim/sample-replays.cjs, semillas iniciales 21 para Reg. G y 3 para M-C. La referencia privada se guarda solo en truth del simulador. Se contrastaron directamente los tokens de observación de los activos propios en los turnos reconstruidos. Coincidieron especie, habilidad, estado y PS con margen de dos puntos porcentuales en 322 activos de Reg. G y 376 de M-C. Los controles detectaron y permitieron corregir los componentes de As One, las formas de Terapagos y Floette y una acción impuesta por Encore.

| Acción etiquetada sobre el total de referencia | Reg. G | M-C |
|---|---:|---:|
| Parejas iniciales | 24/24 | 24/24 |
| Ataques con objetivo compatible | 226/320 | 291/398 |
| Cambios voluntarios y sustituciones | 48/102 | 35/85 |
| Mecánica especial, incluida en ataques | 20/24 | 15/18 |

Todas las etiquetas anteriores coincidieron en esta muestra. Un objetivo redirigido desde un hueco vacío se admite si el original no era elegible en la máscara. El resultado no garantiza que se recupere el objetivo original. La cobertura de cambios es baja porque se excluyen entradas de reservas no vistas. En registros reales con la hoja posterior a teampreview se omite la selección. Los tests alteran la continuación, las hojas y los metadatos y comprueban observaciones y máscaras. Las muestras de prueba congeladas son pequeñas. No comparar sus porcentajes con la tasa de victoria de una partida.

### Cierre de 27a · 17/12/2026

Se alcanzaron 1.000 salas válidas de M-C en 452 grupos, 448 de ellos series vinculadas con ambas hojas. 842 salas cuentan con los dos Elo. La muestra está sesgada hacia BO3 y fechas próximas al fin de mes. Por mes de publicación UTC hay 300 de septiembre, 300 de octubre, 367 de noviembre y 33 de diciembre. Las cuatro BO1 no aportan decisiones por falta de hojas. No extrapolar los porcentajes a toda la clasificación.

| Conjunto M-C | Salas | Grupos | Hojas y Elo completos | Decisiones utilizables | Con primera acción conocida |
|---|---:|---:|---:|---:|---:|
| Entrenamiento | 711 | 324 | 598 | 10.719 | 8.913 |
| Validación | 149 | 63 | 134 | 2.134 | 1.780 |
| Prueba fija | 10 | 6 | 0 | 89 | 66 |
| Reserva sin convertir | 130 | 59 | 106 | — | — |

No hay grupos compartidos ni cronologías idénticas. Las 10 salas de prueba coinciden con las originales. Ninguna permite evaluar a la vez por Elo y hojas, por lo que la prueba fija no respalda conclusiones por nivel competitivo. Conservarla y definir por separado una prueba complementaria con series reservadas antes de consultar sus resultados. Cuatro decisiones de entrenamiento conservaron solo la parte compatible con sus máscaras. El piloto condiciona la segunda acción a la primera. Si esta falta, la fila puede contribuir al valor, pero no a la política.

La exportación local es `data/exports/vgc-replay-1-gen9championsvgc2026regmc-1797545310295.jsonl`. Sus archivos adjuntos añaden los sufijos `.split.json` y `.audit.json`. Contienen las particiones, los recuentos y las huellas SHA-256. El lector JSONL procesa una sala cada vez. La auditoría tardó 14,03 s con un pico de 42,7 MiB en Python. No incluye la acumulación de tensores del entrenamiento. Última verificación con 29 pruebas de Python en test_replays.py y test_sim.py y 6 de Node en tests/meta/dataset.test.cjs.

Se verificó la copia final `data/backups/mc1000-20261217.sqlite` con 1.032 salas y 1.031 observaciones. Integridad y claves externas correctas, sin pérdida de filas frente a la copia de 983 válidas. Importador y capturador detenidos. Descargas en pausa. Los cursores permiten continuar sin repetir salas.

### Piloto de M-C del 17/12/2026

El informe local `checkpoints/pilot-gen9championsvgc2026regmc-20261217/report.json` y el archivo `pilot.pt` confirman una ejecución de ocho épocas. Se usó una exportación anterior de 8 salas, con dos series con hojas, una para entrenar y otra para evaluar. De 3.510 decisiones de entrenamiento, 3.461 eran simuladas y 49 reales. El piloto ganó 6 de 40 partidas contra el heurístico (15 %), con 0 acciones rechazadas en 341 decisiones. Esta prueba demuestra que el proceso funciona. Mantener el rival por reglas hasta disponer de una mejora reproducible.

## Anexo · Evidencias de la primera sesión y pruebas de captura

### Evidencia de captura · P0-04

- [x] **Partida individual.** En la ejecución de `npm run test:live` de la sala `battle-gen9championsvgc2026regmdbo3-2728984703` se observaron los turnos 1 y 2, dos equipos de seis y una victoria. El registro no determina quién ganó la serie BO3.
- [x] **Almacenamiento temporal.** Tras finalizar la partida, el worker procesó los mensajes de SQS. La lectura de DynamoDB confirmó los dos equipos y el resultado en la revisión 2 del mismo registro. La prueba eliminó el contenedor temporal al salir y no incorporó la partida al histórico del panel.
- [x] **Recuperación simulada.** El capturador conserva las salas activas aunque desaparezcan del listado tras una desconexión. Las pruebas verifican la reconexión, la vista previa repetida, el resultado y una sola partida en la API.
- [x] **Captura continua en vivo.** En `battle-gen9championsvgc2026regmd-2728989920` se guardaron ambas plantillas en el turno 1, se interrumpió la conexión del espectador y se recuperó la misma sala. La vista previa repetida mantuvo los equipos y la caducidad. Tras el turno 8, DynamoDB devolvió una victoria y un único registro en revisión 3 sin caducidad.
- [x] **Persistencia local con servicios simulados.** Una partida completa se conserva al cerrar el capturador y abrir la API en otro proceso. Los reenvíos conservan una sola fila por sala. Las pruebas temporales anteriores no alimentan el histórico.
- [x] **Primera captura persistente real.** Al reabrir SQLite se confirmó una partida de Reg M-D con dos equipos de seis, resultado y Elo de ambos jugadores. La agregación para ese reglamento contó 12 apariciones.

### Capturador automático local

- [x] Inicio y parada bajo demanda, consulta de estado, una instancia por historial y cierre sin servicio residente.
- [x] Rotación de formatos, límite de dos salas, reconexión y guardado en SQLite sin Docker. Comprobados con servidor simulado.
- [x] Registro por lado de salidas, especies visibles y movimientos observados para las próximas capturas automáticas.
- [x] Sesión real del 14/12/2026 con hasta dos salas y 45–51 MiB de RAM del proceso en las lecturas registradas. El historial pasó de 1 a 10 partidas completas. La parada preventiva descartó dos salas sin resultado. Se añadió después el registro de RAM libre y la pausa de búsqueda por memoria.
- [x] Mostrar estas observaciones en el panel y distinguir tamaño de muestra de vista previa y de participación efectiva. Ejecutar `npm run panel`.

## Anexo · Diagnóstico anterior a las correcciones

Los resultados de esta sección corresponden al estado inicial. El fallo de 44 equipos se corrigió en 02a. El ejemplo de validación consulta la colección actual.

React consulta Express y las partidas de DynamoDB. Python usa estadísticas mensuales de Smogon, genera equipos y expone una política de combate por WebSocket. La web todavía no conecta estas capacidades. La política elige acciones y el generador combina frecuencias. Crear equipos en conversación requiere una capa que conserve las decisiones del usuario y consulte esas herramientas.

| Comprobación local | Resultado | Consecuencia |
|---|---|---|
| Base SQLite y archivo de Smogon | Reg G, octubre de 2026, corte 1760, 1.864 partidas | Es una referencia histórica. No describe Champions. |
| Validador de Showdown instalado sobre los 200 equipos de data/pool.json | 156 válidos en Reg G. Los 44 rechazados incumplen Species Clause, por ejemplo por dos formas de Ogerpon. | El 22 % falla incluso en el formato de origen. |
| Mismos equipos en Champions Reg M-A y su variante BO3 | 0 válidos en cada formato. Entre los errores hay Pokémon prohibidos y límites de puntos de estadísticas. | Hace falta generar equipos específicos y adaptar las mecánicas. |
| TypeScript sin emitir archivos | Pasa el proyecto de la aplicación React. Falla la configuración raíz, que también incluye archivos del frontend. | Separar configuraciones y corregir importaciones y valores posiblemente indefinidos. |
| Pruebas Python | El Python de Windows no tiene pytest y WSL denegó el acceso. | No se ha repetido la suite ni verificado el servicio en vivo en esta revisión. |

Para repetir la validación desde la raíz con las dependencias de sim instaladas, ejecutar en Node.js el siguiente código.

```js
const { TeamValidator, Teams } = require('./sim/node_modules/pokemon-showdown')
const data = require('./data/pool.json')
const pool = data.teams ?? data
for (const id of ['gen9vgc2024regg', 'gen9championsvgc2026regma', 'gen9championsvgc2026regmabo3']) {
  const validator = TeamValidator.get(id)
  const errors = pool.map(([, team]) => validator.validateTeam(Teams.unpack(team))).filter(Boolean)
  console.log(id, pool.length - errors.length, 'válidos de', pool.length,
    errors.filter(e => e.join(' ').includes('Species Clause')).length, 'con especies repetidas')
}
```
