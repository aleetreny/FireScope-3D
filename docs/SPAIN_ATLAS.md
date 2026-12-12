# Spanish historical fire atlas

Snapshot retrieved 12 December 2026. The [index](../data/processed/spain-atlas/index.json) contains **10,956 source records**. Of these, 10,654 have mapped perimeters and 302 are approximate historical points. There are no reconstructed spread steps. All JSON files together contain 17,507,445 bytes, including 5,730,608 bytes for the index. Allocation on a filesystem with 4 KiB blocks can be substantially larger.

| Source | Span in this release | Records | Above 500 ha | Geometry | Linked reports |
| --- | --- | ---: | ---: | --- | ---: |
| Bombers, Generalitat de Catalunya | 1800–2015, intermittent | 1,097 | 145 | Historical outlines | 137 |
| EFFIS, European Commission JRC | 30 Apr 2016–10 Dec 2026 | 9,557 | 358 | Satellite burn scars | 14 |
| MITECO, EGIF | 7 Jul 1998–20 Dec 2015 by detection date | 302 | 299 | Approximate points | 0 |

Use the atlas for case study and visual comparison. Record counts do not estimate fire incidence. Mapping thresholds, dates, coverage and area definitions vary. A single incident can have several records and a satellite scar can encompass multiple fires. Do not aggregate these areas as official national totals. No FireSpread_MedEU, PT-FireSprd or GlobFire data enter this pipeline. Other independent catalogues may observe the same incidents.

## Sources, attribution and review

### Bombers

Source and credit — Generalitat de Catalunya, Departament d’Interior i Seguretat Pública, Bombers. [Catalogue and contributors](https://interior.gencat.cat/ca/serveis/informacio-geografica/bases-cartografiques/perimetres-del-cercador-dincendis-forestals/) updated 28 March 2019. [KML](https://interior.gencat.cat/web/.content/home/serveis/bases_cartografiques/perimetres_cercador_incendis/pericat_qgis.kml) HTTP Last-Modified 30 June 2023. The catalogue describes a compilation from several sources covering fires above 5 ha. The [Generalitat reuse terms](https://web.gencat.cat/ca/avis-legal) allow reuse and adaptation subject to attribution, update information and preservation of meaning and metadata. This is a derived display extract. The original KML remains authoritative. Reports are linked only.

- Retain every distinct ID_ACTU. Use ANY for both dates and the step time. In 1,058 records the year in DATAI disagrees with ANY. For instance, Vilopriu 2013 has DATAI 2003/07/31. The earliest value, 1800, is flagged as unconfirmed. The only other pre-1900 entry is unnamed and dated 1861. The archive has 63 missing names, displayed with their identifier.
- Preserve HECTARES and mapped PERIMETER. English tags translate 556 known EXTEN_TIPU and 599 known EXTEN_SINO values. Exactly 800 records have at least one of these descriptors. Unknown values stay unclassified.
- Compare original repaired polygons within each year using intersection area divided by union area in EPSG:3035. All seven pairs above 0.5 carry warnings. Five also share a name and are reciprocally linked as likely counterparts. These are Montpalau 1979 (1.000), Bac Cantenys 1984 (0.772), Sant Pere de Rodes 2003 (0.981), Montgrí 2004 (0.899) and Ivorra 2006 (0.895). Two differently named pairs in 1986 and 1989 remain unlinked. Montgrí retains both 626.93 and 567.71 ha outlines. The linked report gives a different area again.
- INFORME is zero throughout. The [official report archive](https://interior.gencat.cat/ca/arees_dactuacio/bombers/foc-forestal/incendis_forestals/informes-dincendis-forestals/) was checked independently through the era and year pages up to 2023. The [reviewed crosswalk](../pipeline/spain_atlas/reports.tsv) contains 151 links to 148 distinct PDFs. Each file was downloaded, checked for PDF signature and end marker, hashed and subjected to first-page text extraction. Attribution to an event uses year and locality with area, date or location checks for aliases and ambiguous names. Some reports discuss multiple fires. The crosswalk is interpretive and does not imply equality of boundaries. File names never supply KML dates.

Examples checked against the documents include [Vilopriu 2013](https://interior.gencat.cat/web/.content/home/030_arees_dactuacio/bombers/foc_forestal/consulta_incendis_forestals/informes_incendis_forestals/2010-2019/2013/20131111_REG_VILOPRIU.pdf) at 953 ha versus 952.99 in the KML and [La Jonquera 2012](https://interior.gencat.cat/web/.content/home/030_arees_dactuacio/bombers/foc_forestal/consulta_incendis_forestals/informes_incendis_forestals/2010-2019/2012/20120722_REG_LA-JONQUERA.pdf) at 12,898 versus 12,898.55. [Ventalló 2006](https://interior.gencat.cat/web/.content/home/030_arees_dactuacio/bombers/foc_forestal/consulta_incendis_forestals/informes_incendis_forestals/2000-2009/2006/20060804_REG_Ventallo.pdf) reports 1,011 ha versus 1,128.85 mapped. The KML value is retained and the discrepancy is noted on the case.

### EFFIS

Source and credit — EFFIS/WILDFIRE Database, European Commission Joint Research Centre, © European Union, 1995–2026. [Data service](https://forest-fire.emergency.copernicus.eu/applications/data-and-services) and [live shapefile](https://forest-fire.emergency.copernicus.eu/downloads/data.request.form/effis_layer.zip). The archive readme authorizes attributed reuse. The [EFFIS licence](https://forest-fire.emergency.copernicus.eu/about-effis/data-license) specifies [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) for EU-owned content unless otherwise indicated. Changes here include country selection, date formatting, regional tags, cover summaries, derived markers, simplification and the sub-hectare handling below.

- Select every COUNTRY = ES row in effis_layer/modis.ba.poly.shp, including small scars. All 9,557 IDs are distinct among 109,675 international rows. Coverage includes all 17 autonomous communities and Ceuta, with 35 Canary Island and 16 Balearic records. No Melilla record was found. Country and commune are source assignments. Cross-border footprints are retained as mapped. The 46 missing commune labels use province and ID.
- FIREDATE and FINALDATE are satellite product dates truncated to calendar days. They cannot establish ignition or extinction. A single geometry represents the latest available mapped extent. The live product can change, especially for recent events. [Methodology](https://forest-fire.emergency.copernicus.eu/about-effis/technical-background/rapid-damage-assessment) and archive readme describe detection limits, merged scars and possible prescribed or agricultural burning. Spatial detail varies with sensor and period.
- Preserve AREA_HA except for 160 zeros rounded to whole hectares. Their positive polygon areas in EPSG:3035 are supplied to 0.001 ha and identified explicitly. The largest CORINE cover class is reported where available (9,308 rows), plus PERCNA2K as the percentage overlapping Natura 2000. Land cover does not establish fire cause or severity.
- Some reports name a neighbouring locality. For example the 2019 La Torre de l’Espanyol report gives a start point at UTM 31N 301771, 4564706 inside the Flix scar, EFFIS 18630. The Artés 2017 report point is approximately 240 m from the Avinyó scar. Report estimates and EFFIS area remain independent.

### MITECO / EGIF

Source and credit — Ministerio para la Transición Ecológica y el Reto Demográfico, [Estadística General de Incendios Forestales](https://www.miteco.gob.es/es/biodiversidad/temas/incendios-forestales/estadisticas-datos.html), [public search](https://servicio.mapa.gob.es/incendios/Search/Publico). The [ministry notice](https://www.miteco.gob.es/es/atencion-al-ciudadano/aviso-legal.html) permits reuse with source credit, subject to third-party rights. Only selected factual fields are transcribed.

The public query for 1968–2025 and 500–99,999 ha of total area returned 2,200 distinct report numbers over 22 pages. The release uses only years before EFFIS coverage and excludes Catalonia to avoid overlaying the Bombers archive. This deliberately leaves gaps. Of 1,991 earlier reports, 1,641 lacked usable UTM values. Of the remaining 350, 26 were Catalan, 12 had an unspecified or other-province municipality, four named Portugal, two plotted implausibly far from their province and four used conflicting municipality names at identical coordinates on the same day. All these were withheld. The two location outliers were checked against the province outlines in the [ministry’s provisional map](https://www.miteco.gob.es/content/dam/miteco/es/biodiversidad/temas/incendios-forestales/estimacion_provisional.html). The six individual exclusions are listed in the parser.

The [EGIF manual](https://servicio.mapa.gob.es/incendios/Content/templates/InstruccionesEGIFW_2011_v%20Parte%203.6.pdf) defines UTM fields as the start location. The older entries show no datum. We interpret the reported northern UTM zone on WGS84 and round coordinates to 0.01° for orientation. This is an assumption with additional positional uncertainty. Do not infer precise origins. Dates cover detection through extinction. Total hectares can include non-forest land, and reports can cover only one province. The cause category is reproduced in Spanish as recorded. Three reports are exactly 500 ha. This selection is distinct from a threshold based solely on forest land.

## Build and validation

From the repository root with Python 3.12, GeoPandas 1.1.4, pyogrio 0.13.0 with LIBKML support, Shapely 2.1.2, pyproj 3.8.0, Beautiful Soup 4.15.0, pytest and curl available, run

```sh
python -m pipeline.spain_atlas --verify-reports
python -m pytest -p no:cacheprovider -q pipeline/tests/test_spain_atlas.py
```

Source downloads are cached under `data/raw/spain-atlas/`. The optional flag checks PDF hashes, fetching missing copies. No raw data or PDFs are needed to run the release tests. The live feeds are mutable. Preserve the cache for exact reconstruction. Review changed counts, report associations, geographic exclusions, duplicates and usage terms before refreshing. Snapshot SHA-256 values follow.

| File | SHA-256 |
| --- | --- |
| pericat.kml | `8138e03f9f86c4653e65b7facb7f0a5c75426e583e6badcdf0d12bdc6c9d5493` |
| effis.zip | `01211e2308df1fdeeb9a292af65551ea68fb8fa7e8e003a822f20681c6bce541` |
| index.json | `42b3e12bbedf80ff08bfff6a5c0ca67ad522dd684dd58c20e3dfb9ecb4705310` |

The builder removes Z values and checks validity in equal-area EPSG:3035. Zero-distance buffering repairs 156 Bombers records and one projected EFFIS geometry, with a 0.2% area-change guard. Topology-preserving simplification uses 1.2% of the square root of area in square metres, capped at 95 m. The builder retries at finer tolerances until net area after WGS84 rounding stays within 2% of repaired area. Maximum observed change was 1.99637%. This bounds area error only. Small details can change.

Each case path is relative to the index. Its sole step uses the last available date or the archive year. Rings are closed longitude/latitude pairs at six decimals, with counterclockwise shells followed by clockwise holes. Render with an even-odd fill or preserve the winding order. The map marker lies on the largest displayed polygon. Point-only records have zero steps and an empty path.

The offline tests check all IDs, dates, bounds, file references, size budgets, PDF associations, Montgrí links, ring closure, polygon validity, marker containment and geodesic area against published values with allowances for rounding and simplification. No frontend, publication or live monitoring is part of this dataset.

The published cases are stored in a deterministic ZIP in the repository. Static export unpacks the individual files under the same relative paths. For a matching EFFIS snapshot, use the original effis_layer.zip on the atlas-data-v1 release and save it as data/raw/spain-atlas/effis.zip before rebuilding.
