# Entrega de consolidación · Fireline Atlas

La versión de aplicación `b65856edb1994bb63614750a7206468be6b4cc63` conserva la edición científica anterior. El proyecto usa publicación directa en Cloudflare y mantiene sus cambios de código e historial en el repositorio local. No se incorporaron nuevas fuentes o herramientas. Se conservaron los dos reproductores especializados y los originales de diseño.

## Qué cambia al abrir una ficha

La búsqueda, la selección y la apertura parten de los mismos cuatro modos. Se puede encontrar un registro sin posición fiable sin situarlo arbitrariamente en el mapa. Se conserva la distinción entre un punto, un perímetro y una secuencia. Una imagen aérea de referencia, el fuego ilustrado, una observación térmica y el avance cartografiado se identifican por separado.

- Si se corta la corrección de [Australia](https://fireline-atlas.pages.dev/?case=au-v4-20253&lang=es), el atlas conserva que existe una huella, indica qué falló y permite recuperarla sin volver al globo. No usa el polígono descartado.
- En [GlobFire 2025](https://fireline-atlas.pages.dev/?case=21391187&gy=2025&lang=es), se conservan los 12 días con celdas fechadas dentro de una ventana de 14 días. Una interrupción de un recurso no invalida los demás.
- En [Losse](https://fireline-atlas.pages.dev/?case=effis-14935&lang=es) hay cuatro detecciones, tres de baja confianza. La ficha distingue una lectura interrumpida, cobertura ausente y cero observado. Una serie de detecciones no construye una propagación entre horas.
- El mapa puede recuperarse tras perder WebGL o cambiar de incendio sin reutilizar la respuesta tardía del anterior. En ausencia de proveedores externos conserva el contexto local. Cuando llega una foto más detallada se mantiene el nivel de resolución anterior mientras cubra la vista.
- La lámina del atlas separa mapa, lista, leyenda y escala de años. La hoja móvil queda acoplada. Las ocho herramientas mantienen un acceso común. El visor conserva sus tres idiomas. Los nombres propios, la memoria de métodos y las interfaces especializadas mantienen textos originales en inglés.

## Alcance científico

Se recorrieron **13.363.239 registros canónicos**. Los 9.557 alias no se cuentan de nuevo. Los 88.506 vínculos incluyen 86.126 candidatos, 2.360 coincidencias de identificador y 20 relaciones de parte. El recuento expresa registros de distintas fuentes y puede incluir el mismo incendio físico varias veces.

| Universo | Resultado del recorrido integral |
|---|---|
| 12.567.011 registros mundiales de 2002 a 2025 | 424.565.217 celdas y 143.384.347 detecciones en el contraste de índices y archivos anuales |
| 684.865 registros de los nueve archivos regionales | 647.742 polígonos, 33.757 puntos y 3.366 registros sin posición. Se verificaron 46.242 correcciones, incluidas 811 recuperaciones de contorno. En 744 casos fue necesario ajustar el punto mostrado para situarlo en la huella |
| 111.363 registros restantes | Incluyen 109.675 EFFIS, con 656.813 asociaciones térmicas. 40.171 ceros observados y 20.190 sin cobertura completa, diferenciados en la validación. El verificador de GOFER reconstruye 20.302 pasos a partir de 1.376.132 cambios |
| Integridad | 17.205 objetos contrastados por tamaño y SHA-256 en el espejo, 90.027 grupos de expedientes y paridad de relaciones. Contrato de 14 apartados, 1.792 combinaciones y 50 estados comprobados entre TypeScript y Python |

El censo por capacidades comprende 3.366 fichas sin posición, 34.061 puntos, 2.718.493 perímetros únicos y 10.607.319 secuencias. En el último grupo se distinguen 10.607.050 series diarias, 28 horarias, 240 de mapas y una de vídeo. La integridad de archivo no certifica que todas las fechas, causas o delimitaciones de un organismo sean correctas sobre el terreno.

## Validación visible

En las 14 regresiones de recuperación, ocho fallaban en la referencia. El candidato supera las 14 y las 14 de interrupciones y respuestas tardías. Se conservaron ensayos de carga normal y deteriorada, enlace directo, navegación, teclado, toque, descarga, idioma, pérdida de contexto gráfico y regreso de la conexión. Se comprobaron 25 combinaciones de diseño en cinco anchos y 18 vistas con axe-core y cambio reversible de paleta. No equivalen a una certificación de accesibilidad.

**Chrome con datos archivados** abrió 1.237 fichas y otras 253 con una segunda semilla disjunta. Son 1.490 identificadores de 77 códigos de país, incluidos los 28 estudios de California. Se inspeccionaron capas, proyección y píxeles en 1.471 mapas. Las 19 fichas sin ubicación se comprobaron sin exigir mapa. Hubo 124 puntos, 972 perímetros y 375 secuencias. No se inspeccionaron manualmente trece millones de pantallas.

Se repitieron las 1.490 aperturas después de reconstruir el índice local para los 419 accesos rápidos inicialmente ausentes. Con el espejo completo hubo cero recursos fallidos en la muestra. Se compararon por separado las 436 fichas de GlobFire con y sin la ruta rápida. Coincidieron modo, activación de la máscara y cantidad de geometrías en los 436 pares. El cambio de cobertura de la red no alteró la clasificación.

**Cartografía en red** se probó en cinco países en escritorio y móvil emulado. La primera vista coherente tardó entre 0,66 y 4,93 s y el detalle entre 0,70 y 9,65 s en esa tanda. El caso portugués fue el más lento. En California hubo 18 estados de zoom con más teselas solicitadas que dibujadas. En una repetición instrumentada, en los 14 estados equivalentes había una tesela antecesora cubriendo cada hija pendiente. Tres ensayos con detalle detenido confirmaron cero huecos y cero dameros mediante colores de control. Se comprobó también el relieve real de Pinhão. Las condiciones de red cambian entre usuarios.

**Controles y exportación.** Pasaron 139 pruebas Python, 40 de módulos Node y 40 controles de los reproductores. En Covilhã se comprobaron las 16 capas aplicables y la lectura independiente de CSV, PDF, GeoJSON, GeoPackage, GeoParquet, GeoTIFF y vídeo WebM. El GeoTIFF se comparó píxel a píxel con el modelo archivado. Los cortes parciales respetan la información disponible hasta ese momento.

La comprobación óptica reprodujo los valores por píxel de los 2.769 rásteres contrastados. Se conservan 109 de 2.776 cruces estrictos sin estimación válida, identificados como tales. Un ráster adicional de otra fecha no equivale a otro incendio.

## Comparación con la referencia

Chrome 158.0.8127.108, cuatro fichas por cinco repeticiones, 20 aperturas en frío y 20 con reutilización en cada versión. El transporte local simula 40 ms por solicitud sin acierto. Los mapas de control y el relieve son sintéticos en este banco. La caché se simula por URL e intervalo. Las dos cifras de cada celda son mediana y percentil 95. El índice temporal del detalle es el inicio de un periodo estable de 300 ms.

| Métrica | Frío anterior | Frío publicado | Reutilizado anterior | Reutilizado publicado |
|---|---:|---:|---:|---:|
| Ficha útil, ms | 490 / 617 | 510 / 631 | 368 / 445 | 413 / 468 |
| Geometría, ms | 538 / 721 | 563 / 731 | 416 / 549 | 454 / 560 |
| Detalle, ms | 755 / 934 | 773 / 970 | 497 / 697 | 525 / 725 |
| Intervalo p95 entre fotogramas, ms | 17 / 17 | 17 / 17 | 17 / 17 | 17 / 17 |
| JavaScript antes de recoger basura, bytes | 50.300.525 / 95.121.961 | 49.246.212 / 65.666.471 | 92.106.562 / 157.462.841 | 92.704.571 / 156.690.512 |
| Solicitudes sin acierto | 84 / 113 | 88 / 117 | 0 / 1 | 0 / 1 |
| Cuerpo servido, bytes | 4.252.466 / 5.521.750 | 4.277.480 / 5.546.764 | 0 / 2.375 | 0 / 2.375 |

La apertura en frío incorpora cuatro solicitudes de recursos del cliente y 25.014 bytes descomprimidos en el desglose de las cuatro fichas. El empaquetado separa el reloj, el perfil, el terreno y el módulo común de herramientas con sus estilos en lugar de agruparlos en la ficha y el fragmento anterior del expediente. No aumentó el número de accesos científicos o cartográficos de esas cuatro primeras aperturas. La prueba de servicio sin conexión verificó una recarga controlada por el trabajador en Losse.

La memoria de JavaScript cambia según el momento de recolección. En un ensayo separado con 16 visitas por versión y dos recolecciones explícitas por visita, la mediana retenida en recarga fue de 12.976.008 bytes antes y 12.972.126 después. No se midió memoria de GPU. La variación de una tanda de 20 aperturas no basta para prometer una mejora general de velocidad.

### Repetición alternada

Para distinguir un coste persistente de las variaciones entre momentos se ejecutaron otras 80 visitas al final de la sesión. A corresponde a la referencia local y B al cliente publicado. Se alternaron cinco rondas de cuatro fichas por versión, con un acceso en frío y una recarga en cada una. Orden A B B A A B B A A B. La vista útil en frío pasó de 509 a 510 ms de mediana. No se observa un aumento uniforme de latencia. La diferencia se calcula dentro de cada par de visitas a la misma ficha y con el mismo estado de caché. Se conserva también la primera medición.

| Muestra controlada, ms | Anterior, mediana y p95 | Publicado, mediana y p95 | Mediana de las diferencias por pareja, ms |
|---|---:|---:|---:|
| En frío · ficha | 509 / 621 | 510 / 631 | +0,5 |
| En frío · geometría | 566 / 727 | 543 / 735 | -8 |
| En frío · detalle | 779 / 981 | 780 / 984 | -8 |
| Reutilizado · ficha | 390 / 452 | 387 / 459 | +1,5 |
| Reutilizado · geometría | 449 / 536 | 430 / 558 | +3 |
| Reutilizado · detalle | 512 / 715 | 501 / 716 | -6 |

## Publicación y reversión

Se comprobó la [previsualización](https://0bea9bbb.fireline-atlas.pages.dev) antes de promover el mismo paquete al [dominio público](https://fireline-atlas.pages.dev) y a su [dirección inmutable](https://69cabfc7.fireline-atlas.pages.dev). La versión local contiene 3.209 archivos, 49.973.684 bytes en total y un máximo individual de 6.676.271 bytes. Quedan 26.316 bytes hasta el límite estricto de 50 MB. Se verificaron el runtime, las rutas de lectura, cabeceras, CORS, el hash del manifiesto y ocho lecturas 206 por dirección. La comprobación remota se limita a los recursos seleccionados.

En el dominio público se abrió el globo en español, se buscó Losse, se seleccionó su contorno, se inició el vuelo, se cambió de vista y se salió al expediente. Se verificaron las cuatro detecciones y el texto sobre confianza. En GlobFire se retrocedió al día 11 y se reabrió el enlace en portugués con la misma máscara. La ficha de Australia cargó el expediente enriquecido y el contorno corregido. En 390 × 844, SHIRTTAIL apareció sin marcador y Covilhã avanzó del mapa 3 al 4 y volvió al atlas. En Larouco se comprobaron las capas de avance y de Sentinel-2, la reproducción y el enlace a la ficha común. Pinhão reprodujo y pausó vídeo de 960 × 540 desde el segundo 240. Los dos reproductores completaron los dos anillos de terreno. El registro local de estas comprobaciones se conserva en final/live.json.

La [publicación previa](https://3b328356.fireline-atlas.pages.dev) corresponde a la revisión 76bd3ad5 y permite restablecer el cliente anterior sin cambiar los datos. El paquete anterior permanece en data/cache/map-rounds y el publicado en data/cache/consolidacion. El archivo de Git de la entrega es incremental respecto de 10d803b1. Los originales de diseño y el objetivo coinciden con sus SHA-256 iniciales.

- [Arquitectura](ARQUITECTURA_ATLAS.md) y [decisiones y alta de fuentes](DECISIONES_ATLAS.md)
- [Sistema visual y catálogo de componentes](SISTEMA_VISUAL.md)
- [Registro de incidencias](CONSOLIDACION.md), [comandos de validación](VALIDACION_ATLAS.md) y [resultados estructurados](VERIFICACION_ATLAS.json)
