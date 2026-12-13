# Sistema visual del atlas

La disposición elegida es la lámina de atlas. En escritorio el índice de registros, el mapa y la leyenda tienen márgenes independientes. La regla de años solo ocupa el ancho del mapa. La selección desplaza la leyenda dentro del margen, sin cambiar el tamaño del lienzo. La columna de la derecha pasa a la izquierda en tableta. En teléfono la hoja se acopla por debajo del mapa. El diseño conserva la tipografía Inter, cifras tabulares, papel crema, tinta y rojo teja. El atlas sigue siendo un mapa interactivo.

## Dónde hacer un cambio

- La paleta compartida y el movimiento reducido viven en [paper.css](../frontend/src/paper.css), importado desde la aplicación y desde Métodos. Cambiar `--panel` afecta a paneles, controles y reproductores. `--bg` controla el fondo del papel. Mantener el contraste del texto pequeño también sobre papel secundario. El gris más claro queda para indicadores inactivos sin texto. Mantener el foco visible.
- [index.css](../frontend/src/index.css) contiene filas de capas, pestañas, tablas, gráficas, títulos, controles y escenarios de los dos reproductores. [plate.css](../frontend/src/atlas/plate.css) define la lámina de entrada. [atlas.css](../frontend/src/atlas/atlas.css) distribuye el visor, la leyenda, los estados y el reloj. [tools.css](../frontend/src/atlas/tools.css) gobierna el índice y el selector común de herramientas. Los estilos de cada módulo solo deben expresar su contenido específico.
- Los colores que representan mediciones o clases necesitan su propia leyenda. Consultar `map/style.ts`, `map/raster.ts`, `map/footprints.ts`, las series de cada instrumento y los materiales de `scene/FireScene.ts`. Una sustitución global de color por texto podría alterar las clases de una medición. El marco y la leyenda de una escena de referencia deben identificar al proveedor y la fecha.
- Componentes rectos, filetes compartidos, notas a la derecha y fuentes subrayadas. Se conservan las insignias de procedencia, los círculos para agregados y los tiradores que representan posiciones. Un punto de inspección subpíxel debe identificarse como tal. El rojo de la escala de datos no sirve como color universal del texto.
- Traducciones generales en `i18n/field.ts`, leyendas y referencias en el componente correspondiente. La fecha de un día MODIS se presenta sin hora. El idioma del documento sigue a la interfaz. Los títulos propios y textos de procedencia se conservan en el idioma original. Los reproductores especializados y la memoria de métodos mantienen su redacción inglesa.

## Catálogo de componentes en funcionamiento

| Superficie | Componente | Variaciones y acciones | Comprobación reproducible en frontend/scripts |
|---|---|---|---|
| Globo | Atlas, Search, World, Years | filtro, vacío, índice, tabla, marcador, agrupación, fuente parcial, reintento | atlas-test, archive-flows-test, qa/catalogue-failures, qa/interaction |
| Tarjeta y ficha | Selected, CaseBrief, WithoutLocation, LoadNotice | ausente, punto, perímetro, secuencia, dato parcial | qa/recovery, qa/survey, qa/dossier |
| Cartografía | Stage, RegionalOrtho, Credits, Legend, CaseControls | referencia, relieve parcial, resuelto, fallo, ilustración, regreso | ortho-loading, qa/context, qa/layout |
| Cronología | Timeline, caseSeries, caseFormat, MiniChart | captura, entrega, hora, día, cambios negativos, CSV | qa/signed-change, atlas-test, qa/interaction |
| Panel | LayerRow, Section, GroundStrip, ToolBar, ToolBody | capa, opacidad, fuentes, datos locales y descarga | atlas-test, qa/access |
| Ocho herramientas | dossier, twoClocks, compare, twin3d, analyst, proTools, vision, lab | cabecera, contenido, cambio de idioma, retorno | qa/access, atlas-test |
| Especialistas | TopBar, Timeline, PhoneShell, Presenter | incidente, drones, medios, simulación y presentación | replay-controls-test, qa/access |
| Métodos | methods.html, methods.css | lectura y vuelta al atlas | qa/access |

La prueba `qa/access.mjs` captura los estados en la aplicación empaquetada. En cada pantalla modifica una variable de papel en la raíz, mide el fondo de un componente real, elimina el cambio, verifica el color original y ejecuta axe-core. Los resultados inconclusos del motor se registran por separado. Las capturas y las pruebas de teclado y toque complementan el análisis automático. No constituyen una certificación de accesibilidad. `qa/layout.mjs` verifica intersecciones y dimensiones en cinco anchos. `qa/interaction.mjs` comprueba la acción de cada control probado mediante el cambio de la vista o de los datos.
