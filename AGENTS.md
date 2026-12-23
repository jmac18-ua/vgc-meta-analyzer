# Instrucciones del proyecto VGC

Consulta el [plan de trabajo único](docs/tareas-vgc.md) para conocer el estado y las prioridades.

## Requisito permanente para cambios de IA

Cuando modifiques la IA de VGC, actualiza [Cómo construimos la IA de VGC](docs/ia-vgc.md) en la misma entrega, aunque el cambio sea experimental o se descarte. Se aplica a datos para aprendizaje, observaciones, acciones, reglas, simulación, constructor, agentes, entrenamiento, evaluación, modelos, inferencia, recomendaciones e integración que cambie su comportamiento.

1. Revisa la explicación vigente y corrige las secciones afectadas. Conserva los resultados históricos identificando su versión.
2. Añade una entrada fechada a «Registro de cambios» con la plantilla de la guía. Explica la motivación, las pruebas, el resultado, los límites y la enseñanza reutilizable. Si algo no se ha verificado, dilo. Enlaza informes detallados cuando existan.
3. Revisa enlaces, cifras y reproducibilidad antes de cerrar la tarea. No incluyas credenciales, partidas privadas ni archivos de pesos.
4. Si introduces una nueva ruta de implementación de IA, revisa la cobertura de `scripts/check-ai-docs.cjs`. La comprobación de rutas complementa la revisión del contenido. También hay que documentar cambios de IA realizados fuera de esas rutas.

Los cambios exclusivamente visuales, de redacción o de pruebas sin efectos sobre la IA no requieren una nueva entrada.
