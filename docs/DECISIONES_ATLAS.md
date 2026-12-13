# Guía de decisiones de Fireline Atlas

## Cambiar una regla

Los contratos de datos son `pipeline/contracts_v2.py` y `frontend/src/contracts/atlasV2.ts`. Lo publicado lleva su versión, unidades, precisión temporal y atribuciones. Una sección del expediente conserva su estado en origen aunque su transferencia falle. `evidence(origin, transfer, visible)` separa significado, transporte y uso visible. `qa/parity.mjs` enfrenta las dos implementaciones con los mismos vectores. La validación GIS y los escenarios de red son oráculos adicionales e independientes.

| Evidencia de origen | Resultado en el cliente | Presentación |
|---|---|---|
| Desconocida | unknown | Sin atribuir valor |
| No aplicable | not_applicable | No ofrecer una acción sin resultado |
| Ausencia en origen | absent | Indicar la falta de cobertura |
| Conteo completo de cero | zero | Mostrar cero y su ventana |
| Transferencia pendiente | pending | Indicar carga y mantener lo independiente |
| Parte de la información | partial | Identificar la parte que falta y ofrecer recuperación |
| Error recuperable | error | Conservar la expectativa y reintentar |
| Disponible | available | Verificar además visibilidad, instante y escala |

## Alcance de una ficha

La regla en `atlas/capabilities.ts` se aplica al registro ligero del trabajador y a la ficha. El selector de GlobFire conserva el paso intermedio de selección para que se vea la edición anual antes de abrir el mapa. Las franjas de investigación agrupan colecciones y no declaran por sí solas que haya o falte una cronología.

| Modo | Regla | Uso |
|---|---|---|
| Sin ubicación | Sin longitud y latitud válidas | Expediente consultable, sin marcador ni vuelo |
| Punto | Posición sin polígono | Ubicación y mediciones, sin asignación de superficie a un círculo |
| Perímetro | Huella publicada sin serie utilizable | Contorno, fecha con su precisión, observaciones independientes |
| Secuencia | Dos o más cortes de evidencia fechada | Respetar mapas, días únicos de celdas MODIS, reconstrucción horaria o anotaciones de vídeo |

Un polígono anunciado con carga fallida conserva el modo perímetro. Los días de MODIS se cuentan por fechas distintas entre celdas unívocas, excluyendo códigos 254 y 255. El número de detecciones térmicas no decide el modo. Los intervalos en el reloj de entrega conservan el índice original de la geometría y ordenan por disponibilidad. `caseData.ts` interpreta las observaciones y `Case.tsx` sincroniza cámara, reloj y controles. El modo de ilustración y los escenarios simulados se identifican como tales.

Los ocho módulos pasan por `Tools.tsx`. El expediente, terreno, exportación, analista, visión y laboratorio pueden usar datos enriquecidos. Copernicus y comparación consultan sus propios archivos. Las lecturas de expediente completo se comprueban por rango, tamaño, digest, identificador y esquema. La evidencia local permanece accesible ante una interrupción. El estado de red se transmite mediante propiedades, sin interpretar textos localizados. Las vistas de análisis retrospectivo se distinguen del reloj animado.

## Incorporar una fuente

1. Documentar proveedor, versión, fecha de recuperación, licencia, atribución, zona horaria, precisión, unidades, banderas de calidad y permisos de redistribución. Mantener intactos los archivos primarios.
2. Normalizar en el adaptador del proveedor. Conservar nulos y ceros, no reconstruir fechas ausentes con el nombre y aislar fechas centinela o posiciones incompatibles. Mantener los valores cuestionados en calidad. Conservar la separación de identidad, relación candidata y parte.
3. Emitir GIS, índices ligeros, grupos verificables y catorce secciones. Validar identificadores y alias, piezas, huecos, cortes y enlaces contra originales. Publicar la edición inmutable solo tras reconciliar cardinalidades y métricas.
4. Adaptar el cargador a Entry y RecordEvidence. Declarar la evidencia disponible sin descargar el expediente. Compartir las decisiones comunes. Evitar condiciones por identificador en los controles. Añadir fixtures de recuperación y una muestra independiente en navegador.
5. Probar atribuciones, descargas, navegación entre fichas, móvil, falta de conexión y reconstrucción de enlaces anteriores. Comparar el presupuesto con la edición previa.
