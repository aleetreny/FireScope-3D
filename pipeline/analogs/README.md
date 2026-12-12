# Análogos históricos

El [panel](../../frontend/src/modules/compare/index.tsx) usa CaseToolsProps y carga una colección cada vez en un Web Worker. Las fichas con un punto, una huella o una trayectoria sirven como consulta. Al elegir otro catálogo se usan solo variables compatibles que la ficha tenga disponibles. Cada búsqueda devuelve hasta 20 candidatos, sin rellenar si los filtros dejan menos. Es un análisis retrospectivo. La superficie final y las fechas finales pueden condicionar la selección.

| Colección | Registros buscables | Observación |
|---|---:|---|
| Estudios | 286 | 155 PT-FireSprd v2, 103 FireSpread_MedEU v2, 28 GOFER-Combined. Hay 266 series con varios mapas. |
| Regional | 1.399 | 302 puntos EGIF y 1.097 registros de Bombers con precisión anual. Se excluyen las 9.557 copias españolas de EFFIS. |
| EFFIS | 109.675 | Huella final y fechas de cartografía. Dos áreas inutilizables quedan ausentes. |
| GlobFire | 49.102 | Muestra anual de 12.567.011 registros de 2002–2025. Hay 41.489 series con varias fechas y 69 registros con fechas incompletas. |

Las fuentes, créditos y limitaciones de las capas originales se describen en [laboratorio](../../docs/ATLAS_LAB.md), [EFFIS](../../docs/EFFIS_PROFILES.md), [España](../../docs/SPAIN_ATLAS.md) y [GlobFire](../../docs/CHRONICLE.md). La ficha del análogo permite inspeccionar su fuente. Los puntos representan localizaciones de catálogo. No se fusionan incidentes por proximidad.

## Reproducción

Ejecutar desde la raíz. ATLAS_ROOT señala el árbol de solo lectura con frontend/public/atlas ya preparado. El muestreo necesita Modal configurado. El segundo comando y el navegador no llaman a Modal. Se usa Python 3.12 y NumPy para la lectura independiente de control. La parte web usa las dependencias actuales del frontend, Node con soporte de TypeScript nativo y Chrome instalado para el ensayo de integración.

```sh
modal run pipeline/analogs/world.py --root "$ATLAS_ROOT"
python -m pipeline.analogs.build "$ATLAS_ROOT"
ATLAS_ROOT="$ATLAS_ROOT" python -m unittest pipeline.analogs.test_build
cd frontend
node --test src/modules/compare/engine.test.mjs src/modules/twoClocks/clock.test.mjs
node src/modules/compare/panels.test.mjs
MOBILE=1 node src/modules/compare/panels.test.mjs
```

El ensayo de los paneles necesita también [los datos de los dos relojes](../two_clocks/README.md). Monta los componentes con React y MapLibre reales, un anfitrión de prueba y peticiones interceptadas por Playwright. Comprueba las capas, la restitución del mapa, el corte temporal, la navegación, la traducción, filtros, exportación, 24 totales anuales y anchos de 300, 360 y 430 px, con y sin emulación táctil de Chrome. No hace una publicación ni requiere un servidor local.

Publicar `data/cache/v2/analogs/` bajo `atlas/v2/analogs/`. El índice contiene tamaños, hashes y recuentos. Las cuatro colecciones son JSON gzip con sufijo .json.gz. Se admiten respuestas ya descomprimidas por HTTP. CORS es necesario si se sirven desde otro origen. El componente no descarga la colección global hasta que se elige o se abre desde una ficha mundial.

## Muestreo y coste

El trabajo CPU [fireline-analog-v2](https://modal.com/apps/alejandrotreny100/main/ap-dIjNw3S7D0fyZOtIqRxKCY) lee únicamente copias preparadas de puntos, códigos de país, rejillas y fechas FLC1. Máximo cuatro contenedores, un núcleo y 1 GiB por tarea. El informe horario de Modal para la ejecución del 12 de diciembre de 2026 registró **0,00074208 USD** antes de créditos. Las 24 funciones sumaron 13,5143 s de trabajo interno. La estimación que imprime el programa para ese tiempo excluye el resto del ciclo de vida del contenedor. No equivale al informe de facturación.

El trabajo valida que los tamaños de los registros suman 424.565.217 celdas y produce recuentos exhaustivos anuales por superficie con límites inferiores 0, 200, 1.000 y 10.000 ha. La interfaz separa estos totales del análisis muestral. Se eligen sin reemplazo ceil(n/256) índices por año en orden del registro mediante random.Random(20261212 + año). El motor calcula vecinos exactos dentro de esa muestra. Un caso fuera de la muestra también puede consultar el índice. No se infiere que sus vecinos sean los más próximos del censo. Los casos raros pueden estar mal representados.

La caché intermedia anual vive en `data/cache/analog-world/`. Repetir el comando reutiliza años completos. Si cambia una fuente, el constructor rechaza el SHA-256 anterior. Para actualizar un año apartar su pareja .json y .json.gz de la caché antes de repetir. La prueba independiente vuelve a leer las fechas de cada uno de los 49.102 registros con un decodificador vectorizado.

## Distancia y controles

La [función de ordenación](../../frontend/src/modules/compare/engine.ts) excluye la identidad actual, normaliza el prefijo es-effis- y conserva el año como parte del identificador global. Los filtros por país, año de inicio, área y disponibilidad de series se aplican conjuntamente. Anteriores exige que el día final sea estrictamente anterior al inicio de la consulta y rechaza registros de precisión anual. No acredita disponibilidad histórica.

La distancia promedia diferencias absolutas divididas por escalas fijas y limitadas a 1. El mes usa el arco menor sobre 12 meses. El área usa log₁₀(ha) y el intervalo log₁₀(1 + horas). Una unidad corresponde a un factor diez en esas transformaciones. Las otras escalas son 6 meses, 30° de latitud, 20 años, 20° de pendiente, 1.500 m, 30 km/h, 20 °C, 60 puntos de humedad, 100 puntos de cobertura y 1 de compacidad. El año es opcional. Las variables ausentes en la consulta quedan fuera. Se exige al menos la mitad de las restantes en común y cada ausencia en el candidato cuesta 1. El modo completo exige todas. Los empates favorecen más observaciones compartidas y después el identificador.

En estudios se usa el primer mapa para pendiente, elevación, arbolado WorldCover y meteorología disponible. GOFER usa la hora meteorológica de ese primer mapa. En EFFIS el porcentaje de bosque suma las tres clases forestales CORINE si son válidas. Compacidad es 4πA/P² con área geométrica en m² y perímetro en m. Las horas entre fechas son una diferencia entre registros. Las fechas sin hora tienen resolución diaria y el año sin mes no produce una duración.

La descarga JSON contiene criterios, escalas, contribuciones, fuentes, coordenadas, series, tamaños de muestra, distribución y prueba de sensibilidad si se ejecutó. Esta última repite la búsqueda retirando una variable por turno. Con los ajustes iniciales de effis-281119 se mantienen 2 de 20 al quitar el área. El ranking depende de las decisiones de medida.

Los histogramas comparan frecuencias relativas sobre los mismos 12 intervalos, en log₁₀(1+x) para área e intervalo. El rango intercuartílico describe dispersión condicionada a filtros y selección. No estima incertidumbre predictiva. Los sensores, la resolución, la definición de fechas y las poblaciones de partida difieren. Pueden existir registros del mismo fuego con otras claves.

Las series se sincronizan desde el primer mapa o desde el inicio del registro MODIS. GlobFire multiplica el área por la fracción acumulada de celdas con día válido sobre todas las celdas. Los códigos 254 y 255 quedan fuera del numerador. El cursor conserva la última observación entre mapas, admite revisiones a la baja y deja de aportar valores fuera del periodo observado. El tamaño de muestra varía con la hora. Una huella única carece de trayectoria comparable.
