# Alcance mundial de las observaciones de superficie quemada

[Descargar el inventario y los datos fuera del catálogo](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-modis-audit-v1) · [Resultados anuales](../data/processed/modis-audit/index.json) · [SHA-256](../data/processed/modis-audit/SHA256SUMS) · [Cronologías por incendio](CHRONICLE.md)

El archivo de **2002 a 2025** comprende 77.184 ficheros originales de [MCD64A1.061](https://doi.org/10.5067/MODIS/MCD64A1.061). Para saber qué parte recoge GlobFire contamos cada combinación de ubicación en la malla nativa y día estimado una sola vez. Una misma ubicación puede volver a quemarse. Una observación puede aparecer en más de un perímetro.

| Qué se cuenta | Total |
|---|---:|
| Observaciones positivas de Burn Date en los 288 meses | 445.483.242 |
| Observaciones distintas compatibles con al menos un perímetro y ventana GlobFire | 424.150.805 |
| Observaciones positivas sin esa correspondencia | 21.332.437 |
| Fracción de observaciones positivas vinculadas | 95,21 % |

Esta fracción describe la relación entre dos productos que comparten datos de entrada. No mide la detección de todos los incendios reales. El sensor, los criterios de clasificación y el proceso de agrupación en eventos condicionan ambos resultados. No se deben sumar estas filas como incendios ni asignar automáticamente el perímetro más cercano.

## Cómo se cerró el recuento

Para cada uno de los 24 años hay 12 meses con las mismas 268 teselas de tierra. El inventario del equipo de [Universidad de Maryland](https://modis-fire.umd.edu/ba.html) aporta la referencia de nombres, marcas de procesamiento y tamaños. El total es 146.960.607.276 bytes, antes de copias de contraste.

- Se leyeron 75.490 ficheros completos en el almacenamiento de [Planetary Computer](https://planetarycomputer.microsoft.com/api/stac/v1/collections/modis-64A1-061) y 1.694 en el archivo de Maryland tras respuestas HTTP 404 del primero. Otras 463 lecturas por las dos vías coincidieron en todos los campos y SHA-256. Cada fichero se cuenta una sola vez.
- El lector HDF4 de referencia leyó las cinco capas de cada fichero a 2.400 × 2.400. Se comprobó la igualdad de todos los píxeles de fecha, incertidumbre y QA frente al lector parcial de la aplicación. Para First Day y Last Day se verificó la lectura y el tamaño. Los 31.453 prefijos usados en la edición de eventos coinciden con los archivos completos.
- Las 424.455.878 celdas de evento con fecha única y las 218.684 alternativas de las 109.339 celdas ambiguas producen 424.674.562 asociaciones. Se eliminan 523.757 repeticiones de posición y fecha. Se conserva el cruce de diciembre a enero y se mantienen todas las alternativas. En el reproductor las celdas en conflicto siguen separadas.
- La extracción complementaria coteja los días y las celdas de cada tesela con los registros. Solo 2.155 observaciones positivas proceden de los 630 ficheros con positivos que nunca fue necesario consultar para los eventos. Las 21.330.282 restantes están en ficheros ya consultados, fuera de la combinación espacial y temporal de los registros. La ausencia de correspondencia no permite atribuir una causa concreta.
- Se comprobaron el contenido del ZIP frente a cada Parquet, la unicidad de las parejas, el año, las coordenadas y el QA. La incertidumbre mediana de las filas sin correspondencia es 1 día, el percentil 95 es 5 días y el máximo 68 días. El máximo observado en las celdas de eventos de fecha única es 60 días. Se conserva esa diferencia.

## Usar las descargas

`world-audit.zip` contiene `index.json` y `granules.jsonl`. Cada línea conserva la ruta del original, su hash y el del prefijo, proveedor de lectura, indicadores QA, recuentos, incertidumbre por día y contraste de las copias cuando existe. `outside.zip` contiene 24 Parquet, con `grid_key`, `burn_date`, `uncertainty_days`, `qa`, `lon`, `lat` y `granule`. Las coordenadas son centros de celda aproximados en grados WGS84. La clave entera identifica el píxel original. El día corresponde a la estimación del producto y la incertidumbre procede del [algoritmo de MODIS](https://modis-fire.umd.edu/files/MODIS_C61_BA_User_Guide_1.1.pdf). No representa un intervalo de confianza calibrado ni una hora de llegada.

Ejemplo de consulta con DuckDB una vez extraído el ZIP.

```sql
SELECT burn_date, count(*) AS observations
FROM read_parquet('outside-2025.parquet')
WHERE lon BETWEEN -10 AND 4 AND lat BETWEEN 36 AND 44
GROUP BY burn_date ORDER BY burn_date;
```

## Reproducción y coste

Desde la raíz, preparar primero la [edición nativa](CHRONICLE.md), incluidos el registro geográfico, los prefijos y la tabla de alternativas. Se necesita `pyhdf==0.11.7` para la comprobación local, el cliente de Modal para el paso remoto y la variable de acceso al archivo indicada en la guía. Las firmas de acceso se obtienen en memoria. El paso remoto consume recursos facturables. Los demás se ejecutan en local.

```sh
python -m pipeline.chronicle.world_inventory
modal run pipeline/chronicle/modal_world.py
python -m pipeline.chronicle.world_backfill
python -m pipeline.chronicle.world_report
python -m pipeline.chronicle.world_residual
```

El 12 de diciembre de 2026 se usaron como máximo 16 contenedores de CPU, con una solicitud simultánea por contenedor y 965 lotes. El informe horario de Modal para la aplicación de verificación registra **0,60231260 USD** (0,44570215 y 0,15661045 USD en los dos tramos UTC). No incluye el equipo local. La comparación se hizo sobre los datos de la edición publicada. Los proveedores pueden cambiar o reprocesar ficheros y la disponibilidad de los espejos puede variar.
