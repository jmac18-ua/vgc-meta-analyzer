# Encargos por modelo

Reparto del 25 de diciembre de 2026, actualizado el 26, para trabajar con tres modelos a la vez. El [plan de trabajo](tareas-vgc.md) sigue siendo la única lista de tareas y contiene el criterio de cierre de cada una. Este archivo solo dice quién hace qué, en qué orden y sobre qué archivos.

| Modelo | Tipo de trabajo | Ahora | Después |
|---|---|---|---|
| Opus 5.6 Alto | IA, entrenamiento, evaluación e integración | Exportar la red de **32f**, con permiso del jugador. La **37** está preparada | **37** entrenar, **38**, red propia de M-D (**02c**) y **34a** |
| 6.3 Astra Alto | Motor de combate, API y copiloto | Revisar la regla del autojuego y **46** series y resultados. La **43** está unida | **13** y **15** con el jugador |
| Gemini Hydrogen Medio | Pantallas concretas y pruebas | **45** correcciones. La **44** y la **47** están unidas | **40** pruebas y **25b** en enero |

**Por qué así.** Un error en la IA no se ve: una evaluación mal planteada da por buena una red peor. Ese trabajo va al modelo que ya conoce los ensayos anteriores. El motor y el copiloto cruzan varias capas y necesitan razonamiento alto, pero el simulador comprueba el resultado. Las pantallas tienen un cierre claro, tocan pocos archivos y se revisan a simple vista, así que encajan con un esfuerzo medio.

## Carpeta de cada uno

| Modelo | Carpeta | Rama | Puerto |
|---|---|---|---:|
| Opus | `C:\Users\xxlem\Desktop\ZERO\VGC-opus` | `opus` | 3055 |
| Astra | `C:\Users\xxlem\Desktop\ZERO\VGC-astra` | `astra` | 3056 |
| Hydrogen | `C:\Users\xxlem\Desktop\ZERO\VGC-hydrogen` | `hydrogen` | 3057 |

La carpeta `VGC`, en la rama `consolidacion`, es la del jugador. Ahí se unen las entregas.

Para compilar y abrir la aplicación desde la carpeta propia, con su puerto:

```powershell
$env:PORT = '3056'; npm run panel
```

- **Datos propios.** Cada carpeta tiene su copia de los equipos, el historial de partidas públicas y los modelos. No contiene las partidas ni los equipos guardados del jugador. Opus tiene además los puntos de control, las partidas simuladas y las bases de estadísticas.
- **Dependencias compartidas.** `node_modules`, el simulador y los entornos de Python son enlaces a la carpeta `VGC`. No ejecutar `npm install`, `npm ci`, `pip install` ni `git clean`: afectarían a todas.
- **Redes nuevas.** Los pesos no van en Git. Las redes que se adopten hay que copiarlas a `VGC` para que la aplicación y la copia de seguridad las incluyan.
- **Al terminar.** No borrar una carpeta desde el Explorador ni con `git worktree remove` sin quitar antes sus enlaces, porque podría borrar las dependencias compartidas.

## Archivos de cada uno

| Modelo | Puede modificar |
|---|---|
| Opus | `vgc_ai/`, `tests/*.py`, `models/`, `checkpoints/`, `runs/`, `docs/ia-vgc.md`, `docs/tareas-vgc.md` |
| Astra | `sim/*.cjs`, `src/`, `tests/ai/`, `tests/practice.test.cjs`, `Assistant.tsx` y, en `vgc-frontend/src/assistant/`, `Battle.tsx`, `Actions.tsx`, `Log.tsx`, `Copilot.tsx` y `LivePanel.tsx` |
| Hydrogen | `Showdown.tsx` y, en `vgc-frontend/src/assistant/`, `PlaySetup.tsx`, `Teach.tsx`, `Matchup.tsx` y `Home.tsx`. También `tests/meta/` y `.github/` |

- `game.css` se comparte por secciones. Astra usa «Combate» y «Copiloto en partidas reales». Hydrogen usa «Preparar y elegir», «Enseñar» e «Inicio».
- Si hace falta tocar un archivo de otro, se deja escrito en la entrega y lo cambia su dueño.
- Astra anota en su entrega la entrada para el registro de `ia-vgc.md` cuando su cambio afecte a la IA. Opus la incorpora.

## Reglas comunes

1. Leer [AGENTS.md](../AGENTS.md), este archivo y la tarea en el plan antes de empezar. Una tarea cada vez.
2. Trabajar en la carpeta y la rama propias. No cambiar de rama en la carpeta de otro ni tocar `consolidacion`.
3. Commits en español, sin coautor. No subir nada ni unir ramas sin permiso del jugador.
4. El equipo tiene 8 GB de memoria. Solo un proceso pesado a la vez: entrenamiento, simulación masiva o pruebas con red. Durante un entrenamiento, los demás solo editan y ejecutan pruebas ligeras.
5. No parar el servidor del puerto 3000. Cada modelo usa el puerto de su carpeta.
6. No leer ni escribir los datos de la carpeta `VGC`. No instalar ni descargar nada sin permiso.
7. Quien hace una tarea no la da por buena. Astra revisa la regla de evaluación de Opus antes de entrenar. Opus revisa lo de Astra. Astra revisa lo de Hydrogen.
8. Entregar con: qué cambia, pruebas ejecutadas con su resultado, lo que no se ha probado y archivos tocados.

## Orden de unión

Unidas hasta el 26/12: **44**, **47**, **43** y **32f**.

1. Red de **32f** en la aplicación, de Opus, y **45** de Hydrogen, en cualquier orden.
2. **46** de Astra.
3. **37** de Opus cuando termine. No depende de las anteriores.

## Encargo para Opus 5.6 Alto

> Lee AGENTS.md, docs/encargos.md y la tarea 37 de docs/tareas-vgc.md. Prepara el autojuego en M-C: permite que `run_local.py` parta de una red ya entrenada, comprueba que funciona con las mecánicas de Champions y haz un ensayo corto que mida memoria, tiempo y jugadas ilegales. Escribe la regla de adopción antes de jugar la evaluación. No lances el entrenamiento largo ni exportes ninguna red sin permiso del jugador: falta que decida si se parte de la red de 32d. Actualiza docs/ia-vgc.md en la misma entrega.

## Encargo para 6.3 Astra Alto

> Lee AGENTS.md, docs/encargos.md y la tarea 43 de docs/tareas-vgc.md. Muestra en el campo los turnos restantes de clima, campo, Viento Afín y Espacio Raro, las subidas y bajadas, el orden de velocidad, los PS y el objeto propios y una descripción de cada movimiento. El dato sale de `sim/practice.cjs`. Reutiliza el cálculo de velocidad de `sim/briefing.cjs`. No reveles nada que el jugador no pueda saber: si una duración depende de un objeto oculto, enseña las dos posibilidades. El turno debe seguir cabiendo sin desplazamiento en 1280×900 y 1280×720. Añade pruebas que comparen lo mostrado con el simulador en Reg. G y M-C.

## Encargo para Gemini Hydrogen Medio

> Lee AGENTS.md, docs/encargos.md y la tarea 44 de docs/tareas-vgc.md. Cambia solo la elección de equipo de `PlaySetup.tsx`: un buscador por nombre o Pokémon que muestre los seis iconos, los equipos propios arriba y el último equipo usado recordado en el navegador. Explica junto al rival que la IA por reglas es más fuerte y que la red sirve para enseñarle. Conserva las peticiones a la API tal como están. Debe funcionar con teclado, en los dos temas y a 390 px sin desplazamiento horizontal. Ejecuta la comprobación de TypeScript, `node vgc-frontend/build-panel.cjs` y `node tests/meta/panel.cjs`. No empieces otra tarea al terminar.
