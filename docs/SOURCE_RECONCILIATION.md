# Qué mostraban los archivos originales

[Tabla de las 48 comprobaciones](lab/source_reconciliation.csv) · [286 expedientes de la auditoría inicial](https://github.com/aleetreny/fireline-atlas/releases/download/atlas-evidence-v1/reconstruction-audit.zip) · [Método](EVIDENCE_AUDIT.md)

La primera revisión mecánica separó las diferencias de cobertura de 48 señales que requerían examinar 33 reconstrucciones concretas. Esta tabla devuelve para cada señal el archivo primario, la referencia dentro del archivo y la medida que permite comprobarla. El índice de paso de la auditoría empieza en cero. La numeración propia de cada fuente se conserva en `primary_ref`.

| Resultado | Señales | Implicación |
|---|---:|---|
| Diferencia ya visible en la fuente | 37 | Conservar la medida y el dato publicado por separado. |
| Pequeño movimiento del contorno amplificado por la rejilla | 4 | En GOFER una celda sale al cambiar la posición del borde respecto al centro de la celda. |
| Código sin definición verificable | 4 | Mantener la abreviatura original de PT-FireSprd. |
| Contraste espectral que requiere contexto | 3 | Comparar el cambio dentro y fuera del perímetro y las fechas de ambas escenas. |

## Consecuencias para el análisis

- **Superficies de MedEU.** En el primer mapa de `medeu-10213` los dos exteriores miden 177,0923 y 161,6451 ha. La suma da 338,7374 ha. La tabla publica 15,45 ha, compatible con restar ambas partes. En `medeu-42096` se repite la relación. El archivo permite observar esa coincidencia, pero no reconstruir el proceso editorial.
- **Cobertura del suelo.** Siete filas de `medeu-217170` y `medeu-219406` contienen porcentajes que exceden el 100 %. Se conservan los originales sin normalizarlos ni decidir por deducción qué categoría eliminar.
- **Portugal.** En `pt-152` la pieza 3036 ocupa 1.112,42 ha y lleva un valor tabulado de −1. El catálogo indica 2.961 ha y la huella completa mide 4.072,11 ha. En `pt-127` conviven dos fechas que afectan a la meteorología. El [cruce independiente con ICNF](PORTUGAL_LINKS.md) permite comprobarlas. Se conservaron los códigos `s`, `p` y `vs` sin desarrollar.
- **California.** En cuatro cambios de GOFER el centro de una celda cruza un contorno desplazado menos de un metro. Se conserva la geometría original. Forzar una acumulación monótona ocultaría esta diferencia.
- **Sentinel-2.** En `medeu-199436` las imágenes abarcan 110 días entre invierno y primavera. El dNBR mediano interior es −0,0817 y el exterior es −0,2331. Se añadieron cautelas a esta ficha y a `medeu-42738` y `medeu-43938`. El [contraste de reflectancia con una segunda distribución](SPECTRAL_REVISION.md) corrigió otros cuatro expedientes.

## Reproducción

Ejecutar `python -m pipeline.reconciliation.reconcile_sources` tras la auditoría y la preparación de [las capas de investigación](GIS.md). Se necesitan los ZIP originales de MedEU, PT-FireSprd y GOFER, los ficheros espectrales y metadatos STAC usados por el laboratorio, y `pyshp` además del entorno del laboratorio. El lector de la hoja de cálculo se limita al formato del libro BIFF8 de esa edición. El informe extendido local en `data/cache/reconciliation/reconciliation_evidence.json` registra los SHA-256 de las entradas y las mediciones auxiliares. Los juicios de contexto y las referencias a filas se revisaron para esta versión concreta.
