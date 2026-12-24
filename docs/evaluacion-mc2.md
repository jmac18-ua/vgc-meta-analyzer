# Segundo piloto de Champions M-C · 18/12/2026

## Datos y criterio de selección

Usamos la exportación acumulativa `vgc-replay-1-gen9championsvgc2026regmc-1797545310295.jsonl`, con su manifiesto congelado (huella canónica `fc9ef439146e94cc5cf08db28acf950c8e7381d6a64cdc8207d7513f78b9ff4c`). Cada serie pertenece a una única partición. No se añadieron exportaciones anteriores ni partidas de M-D.

| Partición | Salas | Grupos | Decisiones utilizables |
|---|---:|---:|---:|
| Entrenamiento | 711 | 324 | 10.719 |
| Validación | 149 | 63 | 2.134 |
| Prueba tras selección | 10 | 6 | 89 |
| Reserva | 130 | 59 | Sin usar |

Hay 996 BO3 con ambas hojas, 838 con ambas hojas y ambos Elo, y cuatro BO1 sin hojas. El 100 % de las decisiones reales de entrenamiento y validación procede de BO3. No se dedujeron equipos a partir de turnos futuros para rescatar los BO1. Tampoco se usaron hojas tardías para etiquetar la selección inicial. Subir el peso real aumenta la influencia de BO3, pero con estos datos no podemos separar el efecto de la modalidad del de la fuente. Hace falta una muestra BO1 con información suficiente para medirlo.

Se reservaron 143 equipos para entrenar, 34 para validar y 23 para prueba simulada. Cada variante recibió las mismas 200 partidas simuladas de entrenamiento (3.533 decisiones) y 40 de validación del heurístico. Los pesos de política se normalizaron por acciones supervisadas (16.000 reales y 7.866 simuladas) y los de valor por decisión. La segunda acción se condiciona a una primera conocida. Se comparó la media simple de las dos pérdidas de validación por acción (NLL) en la época 8, fijada antes de abrir la prueba. Menor es mejor.

| Peso real / simulado | NLL real | NLL simulada | Media | Acierto real A / B | Tiempo | Pico Python |
|---|---:|---:|---:|---:|---:|---:|
| 35 / 65 % | 1,622 | 1,551 | 1,586 | 37,42 / 39,68 % | 105,5 s | 452,6 MiB |
| 70 / 30 % | 1,720 | 1,516 | 1,618 | 38,20 / 40,40 % | 125,3 s | 452,4 MiB |

Se eligió el 35 %. El 70 % acertó algo más la primera elección de cada hueco, pero asignó peor probabilidad a las etiquetas reales. Los mínimos de la media se dieron antes, en épocas 2 y 3 respectivamente (1,484 y 1,483). Hay indicios de sobreajuste. No se reabrió la selección. Conviene prefijar parada temprana en el próximo ensayo y usar una nueva prueba independiente.

## Evaluación competitiva

**Nota del 23/12.** Los equipos de esta evaluación empezaban con la habilidad de su megaevolución. Las cifras se conservan como histórico. La [tarea 35](ia-vgc.md#registro-de-cambios) recoge la referencia con equipos corregidos.

Se usaron Showdown Champions 71f3f31, estadísticas M-C de noviembre a 1760, una colección de 100 equipos legales (huella 7fafceb1e435), 20 parejas sorteadas con semilla 20261217, semillas de combate 7 y 19 y cuatro combinaciones de lado y equipo por pareja y semilla. Cero equipos idénticos al conjunto de generación del piloto. Ocho comparten las seis especies con configuraciones diferentes. MCTS usó 200 iteraciones. El 6/40 histórico del primer piloto se conserva como referencia aparte.

| Red | Rival | Victorias / 160 | % | IC 95 % Wilson | IC 95 % por parejas | p50 / p95 red (ms) | p50 / p95 rival (ms) |
|---|---|---:|---:|---|---|---|---|
| Segunda | Primera | 105 | 65,6 | 58,0–72,5 | 56,2–74,4 | 5,30 / 11,11 | 5,28 / 10,97 |
| Segunda | Heurístico | 41 | 25,6 | 19,5–32,9 | 17,5–34,4 | 5,91 / 10,18 | 1,45 / 4,07 |
| Segunda | MCTS | 27 | 16,9 | 11,9–23,4 | 9,4–25,0 | 5,41 / 9,37 | 60,29 / 152,44 |
| Primera | Heurístico | 11 | 6,9 | 3,9–11,9 | 1,9–13,1 | 6,01 / 10,79 | 1,98 / 4,66 |
| Primera | MCTS | 13 | 8,1 | 4,8–13,4 | 3,1–13,8 | 5,43 / 7,94 | 71,31 / 141,10 |

Terminaron las 800 partidas sin empates ni acciones rechazadas en ningún lado. Los tres cruces de la segunda red duraron 157,1 s con pico de 209 MiB y los dos de la primera 122,7 s con 207,2 MiB. Son medidas del proceso Python sin Node. Latencias de decisión en CPU con PyTorch. El intervalo Wilson se muestra como orientación. Para reflejar repeticiones se promediaron las ocho partidas de cada pareja y se remuestrearon las 20 parejas 2.000 veces con semilla 7. Algunos equipos pueden aparecer en varias parejas.

La diferencia emparejada frente al heurístico fue +18,75 puntos porcentuales (IC 95 % de +8,75 a +28,13). Frente a MCTS fue +8,75 puntos (−1,25 a +19,38), con incertidumbre suficiente para incluir cero. No se puede trasladar esta tasa al juego contra personas.

| Red y rival | Equilibrio (84) | Viento Afín (48) | Espacio Raro (28) |
|---|---:|---:|---:|
| Segunda contra primera | 70,2 % | 70,8 % | 42,9 % |
| Segunda contra heurístico | 31,0 % | 12,5 % | 32,1 % |
| Segunda contra MCTS | 22,6 % | 4,2 % | 21,4 % |
| Primera contra heurístico | 10,7 % | 0 % | 7,1 % |
| Primera contra MCTS | 8,3 % | 6,2 % | 10,7 % |

Viento Afín sigue siendo el punto débil frente a ambos agentes de referencia. Los resultados detallados están en `runs/eval/mc2-20261218` y los informes de entrenamiento junto a los pesos locales.

## Prueba real cerrada durante la selección

Las dos salas compartidas con la antigua exportación del primer piloto no tienen hojas ni aportan decisiones. Se comprobó que ninguna serie que aporta etiquetas aparece en esa exportación previa. Quedaron cuatro series BO3 con hojas, 66 acciones A y 50 B. La NLL del modelo elegido fue 1,736 frente a 2,134 del primero. El acierto A pasó de 33,33 % a 40,91 % y el B quedó en 22 % en ambos. Con varias opciones legales, la segunda red obtuvo 31,58 % y 13,33 % respectivamente. La muestra es pequeña y no permite valorar líderes ni separar el efecto de Elo.

## Integración opcional en prácticas

Se consideró suficiente para ofrecer un rival adicional que el límite inferior del intervalo por parejas superase el 50 % frente al primer piloto y que la diferencia frente al heurístico fuese positiva con el mismo nivel de confianza, sin acciones rechazadas. La mejora cumple ambos criterios. El heurístico sigue siendo más fuerte. Desde el 23/12, «Jugar» propone la red para recoger correcciones. El copiloto de la aplicación sigue limitado a Reg. G.

En Jugar, seleccionar Champions M-C y después Red neuronal. El servidor comprueba el reglamento, los grafos, las salidas de referencia, el Pokédex y el vocabulario. El modelo local `mc2-r35-20261218` usa la época 8 y ONNX FP32. El checkpoint original registra la configuración y las dimensiones, pero no la huella del vocabulario. Se exportó en el mismo entorno del entrenamiento, sin cambiar el Pokédex. Los próximos pilotos guardarán también la huella de observación. El manifiesto de servicio incluye la huella del checkpoint, la versión y el vocabulario.

La red elige primero A y luego B condicionada a A. La diferencia máxima de ambos grafos fue 4,30 × 10⁻⁶ o menor, comprobando las 35 acciones posibles de A en cuatro observaciones. Al repetir las 160 partidas contra el heurístico coincidieron las 1.423 decisiones de la red PyTorch y ONNX y todos los resultados. Estas repeticiones no amplían la muestra estadística. En la primera práctica completa de M-C se midieron 11 decisiones, mediana 1,54 ms, p95 2,72 ms y 68 MiB, sin errores, rechazos ni sustituciones. La segunda dio 5,34 ms p95. Las cifras de práctica incluyen el seguimiento del estado en Python y excluyen el arranque.

La API mantuvo el heurístico por defecto y permitió iniciar una práctica M-C y después una de Reg. G. La prueba de caída del rival verifica que el agente por reglas resuelve el turno. Si la verificación inicial falla, la interfaz vuelve a seleccionar el heurístico. Ver [recuperación](recuperacion.md) para restaurar o retirar el modelo.

## Reproducción y siguiente fase

En una copia restaurada con los datos del 18/12 y el simulador de M-C, usar PowerShell. Mantener las descargas pausadas y ejecutar una sola operación cada vez. Conservar los destinos originales. La colección de evaluación restaurada ya está creada. Si falta, generarla una sola vez con `--make-pool --pool-size 100` y comprobar la huella antes de comparar.

```powershell
$env:OPENBLAS_NUM_THREADS='1'
$env:OMP_NUM_THREADS='2'
$env:MKL_NUM_THREADS='2'
$env:PYTHONUTF8='1'
$env:VGC_FORMAT='gen9championsvgc2026regmc'
$py='sim/vendor/train-win/Scripts/python.exe'
$file='data/exports/vgc-replay-1-gen9championsvgc2026regmc-1797545310295.jsonl'
$old='pilot-gen9championsvgc2026regmc-20261217'
$run='mc2-r35-20261218'
& $py -B -m vgc_ai.train.pilot --real $file --manifest "$file.split.json" --real-weight 0.35 --sim-train 200 --sim-eval 40 --games 0 --epochs 8 --bs 128 --threads 2 --seed 7 --out checkpoints/mc2-replica35
& $py -B -m vgc_ai.train.pilot --real $file --manifest "$file.split.json" --real-weight 0.70 --sim-train 200 --sim-eval 40 --games 0 --epochs 8 --bs 128 --threads 2 --seed 7 --out checkpoints/mc2-replica70
& $py -B -m vgc_ai.agents.suite --a $run --b $old heuristic mcts --pairs 20 --seeds 7 19 --mcts-iterations 200 --out runs/eval/replica
& $py -B -m vgc_ai.agents.suite --a $old --b heuristic mcts --pairs 20 --seeds 7 19 --mcts-iterations 200 --out runs/eval/replica
& $py -B -m vgc_ai.serve.export_onnx --pilot "checkpoints/$run/pilot.pt" --out "checkpoints/$run/replica-onnx"
```

La fase con MCTS está preparada y queda sin ejecutar. Reinicia el optimizador, carga los pesos seleccionados, verifica el reglamento, los equipos y el manifiesto, y registra la huella del padre. Usa estadísticas en modo de lectura y mantiene al heurístico como referencia de validación. MCTS etiqueta los turnos, su heurística decide líderes y cambios obligados. Estimación inicial para 200 partidas y dos épocas de 7–15 minutos, dos hilos de CPU y un margen de 1,3 GiB libres. Volver a estimar antes de iniciar. No usar la prueba ya vista para ajustar esta fase.

```powershell
& $py -B -m vgc_ai.train.pilot --init "checkpoints/$run/pilot.pt" --teacher mcts --iterations 200 --real $file --manifest "$file.split.json" --real-weight 0.35 --sim-train 200 --sim-eval 40 --games 0 --epochs 2 --lr 0.0002 --bs 128 --threads 2 --seed 7 --out checkpoints/mc2-profesor01
```
