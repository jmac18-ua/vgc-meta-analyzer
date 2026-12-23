# Contrato de datos competitivos v1 · 17/12/2026

## Partidas completas · vgc-replay/1

Para el importador de Python utilizar `npm.cmd run data:games -- gen9championsvgc2026regmc`, o cambiar la última c por d. Seleccionar solo el JSONL generado en esa ejecución. Cada archivo es una instantánea completa. La exportación de prefijos `data:export` sigue disponible para otras pruebas.

Mantener `format` igual a VGC_FORMAT en las dos modalidades, por ejemplo gen9championsvgc2026regmc. `roomFormat` conserva el sufijo bo3 de Showdown. `mode` vale bo1 o bo3. `id` es la sala completa con prefijo battle-. Cada partida de una serie ocupa su propia fila, con `game` si se conoce. Dividir por `splitGroup` antes de convertir a NPZ. El importador conserva el grupo en el campo `group` del NPZ. Comprobar la separación al cargarlo. No mezclar salas de una serie entre entrenamiento y evaluación.

El resultado se traduce a winner p1, p2 o null para empate. ratings conserva los Elo individuales o null (NaN en los NPZ nuevos). rated procede del registro de puntuación de la sala y es null para capturas antiguas sin ese dato. No imputar una puntuación agregada a ambos jugadores. La cronología conserva las hojas en su posición y normaliza los sufijos de color de PS. Una sala sin hojas produce cero decisiones.

El conversor usa la primera hoja propia solo desde su publicación. Si aparece después de teampreview se omite la selección. Los líderes son etiquetas y las reservas solo se incorporan al aparecer en campo. La primera entrada de un suplente desconocido no enseña un índice de cambio ficticio. Los índices posteriores son relativos al orden reconstruido. El estado rival se limita al protocolo público, incluso si hay hoja rival. Las peticiones sintéticas se aplican sobre una copia del tracker. No se aplican a turnos posteriores. Las máscaras son parciales, los PS y PP aproximados y las decisiones forzadas o ambiguas se marcan con -1. El resultado solo se usa como etiqueta de valor.

## Particiones vgc-split/1

Fijar VGC_FORMAT al reglamento base. Ejecutar `python -B -m vgc_ai.data.partitions archivo.jsonl nuevo.split.json --previous anterior.split.json`. Omitir --previous solo en la primera congelación. La distribución por huella de grupo es 70 % entrenamiento, 15 % validación y 15 % prueba en expectativa. La prueba original permanece fija. Las nuevas salas asignadas a prueba quedan en reserva. Un BO3 sin vínculo fiable se excluye. Se rechazan salas repetidas, cronologías idénticas aun bajo otro ID, números de partida duplicados, modificaciones y pérdidas respecto al manifiesto anterior. El piloto exige una sola exportación y su manifiesto a través de --real y --manifest. La prueba real queda fuera del ajuste. El reparto de equipos simulados usa la huella de sus seis sets ordenados y semillas separadas. Aún pueden coincidir arquetipos.

Antes de entrenar, pausar las descargas, comprobar que el importador está detenido y verificar que no existe `data/.import`. El piloto reserva `data/.training` durante la ejecución. No ejecutar a la vez la captura, la importación y el entrenamiento.

El intercambio se realiza en JSONL UTF-8. El adaptador de referencia para las líneas públicas es `vgc_ai.sim.tracker.Tracker(me).feed(lines)`.

## Dos niveles de información

1. Archivo de investigación. Una sala pública se identifica por `battle-<formatid>-<número>`, sin sufijos privados. La variante bo3 conserva su identificador. Se reutilizan `battles` y `observations.details` de Showdown. El campo opcional `public` contiene `version: 1`, `source: live | replay`, `events` ordenados, `issues` y, para una repetición, `uploadedAt` en UTC. El índice del evento es su secuencia. Cada evento tiene `turn` (0 antes del primer turno) y `line` pública saneada del protocolo. Una hoja abierta usa en su lugar `sheet: {side, team}`, con especie, objeto, habilidad, movimientos y naturaleza o teratipo solo si se publicaron. Una hoja tardía solo está disponible a partir de ese índice. No se guarda chat, HTML, comandos privados, inputlog, nombres de jugadores ni motes. El resultado y el Elo pertenecen a los metadatos de investigación. Las filas antiguas sin eventos sirven para estadísticas, nunca para entrenar por turnos.
2. Ejemplo de imitación. Una línea por sala, turno y lado con al menos un movimiento observable. Campos externos `version`, `room`, `splitGroup`, `observation` y `labels`. Agrupar por splitGroup antes de dividir entrenamiento y evaluación. Nunca usar identificadores o etiquetas como atributos. Para series identificadas se agrupan todas las salas de la serie. Mantener reglamentos separados. No mezclar una distribución de Smogon posterior al combate con sus observaciones.

## Corte temporal

`observation` solo contiene `format`, `side`, `turn`, `lines` y `sheets`. El prefijo termina en el anuncio de turno, antes de resolver cualquier acción de ambos lados. Crear un Tracker nuevo por prefijo y llamar a feed con lines. Las hojas se consultan aparte y no se inyectan como movimientos usados. Las identidades se asignan según su primera aparición pública, sin corregir hacia atrás una ilusión. Los PS públicos mantienen la precisión del protocolo. Desconocido no equivale a cero ni a objeto ausente.

`labels` contiene movimientos ejecutados observables, con `slot` y `move`. No representa la orden original, la máscara legal, el objetivo elegido ni las decisiones de reemplazo. Se excluyen invocaciones indirectas, cambios de ocupante y decisiones ambiguas. No usar la ausencia de etiqueta como acción de pasar. Esta fuente sirve para imitación parcial. No se deben inventar request privados, EV, IV, semillas o sets ocultos. Adaptar las entradas parciales antes de usarlas con una política que necesite información privada.

## Verificación y cambios de versión

La lectura del formato se ha comprobado en las 47 salas con cronología. Las tareas 29 y 31 del [plan único](tareas-vgc.md) cubren la causalidad, las acciones desconocidas y las particiones independientes. Documentar aquí cualquier cambio incompatible y versionar conjuntamente el exportador, el importador y sus pruebas.

## Prueba histórica de prefijos del 17/12

Ejecutar `node scripts/check-tracker.cjs data/exports/public-v1-all-1797506202608.jsonl` desde la raíz. El lector crea un Tracker por observación, alimenta el prefijo completo y comprueba el turno y el lado etiquetado. Pasaron 288 ejemplos de 16 salas. Se eliminan los indicadores de color g e y del denominador de PS en la exportación para que el lector acepte valores como 65/100y. La cronología SQLite conserva esos indicadores. El primer borrador incompatible quedó fuera de los JSONL utilizables.

Ejemplo de consumo con una fila JSON ya decodificada en Python.

```python
from vgc_ai.sim.tracker import Tracker
o = row["observation"]
tracker = Tracker(o["side"])
tracker.feed(o["lines"])
assert tracker.turn == o["turn"]
public_sheets = {s["side"]: s["team"] for s in o["sheets"]}
targets = {m["slot"]: m["move"] for m in row["labels"]}
```

Separar los grupos antes de crear ventanas. Si falta el vínculo de serie, splitGroup conserva la sala. Excluir las BO3 sin vínculo de una evaluación estricta. La muestra actual tiene 14 grupos y 427 etiquetas. Validar por separado movimientos forzados y efectos de varios turnos antes de interpretar una etiqueta como decisión. La lectura correcta del prefijo no garantiza equivalencia del estado interno con el servidor. No hay observaciones privadas de selección de equipo ni de sustituciones obligatorias.
