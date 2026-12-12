# Portugal official burned-area archive (ICNF, 1975–2025)

[Download all layers and the CSV](https://github.com/aleetreny/fireline-atlas/releases/tag/atlas-portugal-v1) · [Per-layer attribution and checksums](../data/processed/portugal-official/index.json)

**Credit for this edition.** ICNF, Áreas ardidas (desde 1975), [WFS](https://si.icnf.pt/wfs/areas_ardidas), downloaded 2026-12-12. Use the layer name and full GetFeature URL in each entry of the index alongside this date when reusing the data. See [ICNF terms](https://geocatalogo.icnf.pt/dados/condicoes_utilizacao.pdf). Fireline Atlas transforms the coordinates, repairs invalid geometry, filters personal fields and adds quality flags. The mapped area summed across years can include recurrent burning of the same land.


Snapshot retrieved 12 December 2026. This standalone extension archives the complete national burned-area perimeter series published by the **Instituto da Conservação da Natureza e das Florestas, I.P. (ICNF)** through its official INSPIRE / SNIG OGC WFS 2.0.0 service (`https://si.icnf.pt/wfs/areas_ardidas`). It covers **51 contiguous years (1975–2025)** across all **20 published layers** and **68,435 MultiPolygon records**, totaling **5,883,438.657 ha** of mapped burned area across Mainland Portugal.

This dataset is strictly **independent**. No records are pooled with, deduplicated against, or matched by inferred identity to GlobFire, EFFIS, FireSpread_MedEU, or PT-FireSprd. Overlapping historical catalogues observe many of the same events under different sensors, thresholds, dates, and definitions; do not sum counts or areas across catalogues.

## Source selection and live reuse verification

Before selecting a Portugal source, live licensing and reuse conditions were verified across official ICNF and national open-data channels on 12 December 2026.

### Evaluated but excluded SGIF tabular sources

1. **ICNF SGIF individual fire-occurrence Excel archives** ([`www.icnf.pt/florestas/gfr/gfrgestaoinformacao/estatisticas`](https://www.icnf.pt/florestas/gfr/gfrgestaoinformacao/estatisticas)):
   - Publicly downloadable ZIP files covering 1980–2000 and 2001–2025 (`12-Registos-Incendios-SGIF-2001-2010.zip`, `13-Registos-Incendios-SGIF-2011-2020.zip`, `RegistoIncendiosSGIF-2021-2025.zip`, `21-Registos-1980-2000.zip`, `FOGOS-1980-2000.zip`).
   - **Reuse limit:** Inspection of `RegistoIncendiosSGIF-2021-2025.zip` confirms it contains only an `.xlsx` workbook with no overriding open-data licence. The live legal notice on [`https://www.icnf.pt/avisoslegais`](https://www.icnf.pt/avisoslegais) (*Proteção dos direitos de autor*) restricts website content to personal or educational non-profit use (*"para uso pessoal ou para fins educativos ... A utilização que se fizer da informação não deverá ter fins lucrativos ou ofensivos"*). Because this non-commercial / personal-and-educational clause prohibits unrestricted public redistribution, these files are **not** ingested or redistributed here.
2. **Legacy SGIF XML webservice** ([`https://fogos.icnf.pt/localizador/webserviceocorrencias.asp`](https://fogos.icnf.pt/localizador/webserviceocorrencias.asp)):
   - Serves annual XML occurrence feeds (including provisional 2026 records), but `fogos.icnf.pt` publishes no licence or reuse declaration (default IIS landing page) and exposes an internal `<OPERADOR>` staff/operator identifier. Excluded on both licensing and privacy grounds.
3. **Cross-Forest RDF deposit on `dados.gov.pt`** ([`60cb10e2078190f47a15522d`](https://dados.gov.pt/api/1/datasets/60cb10e2078190f47a15522d/)):
   - Published by Direção-Geral do Território (DGT) under `CC BY`, but frozen as a June 2021 derived RDF snapshot rather than the current national ICNF series through 2025. Not selected.

### Selected open official source: ICNF Áreas Ardidas WFS (1975–2025)

- **Provider and statutory basis:** Instituto da Conservação da Natureza e das Florestas, I.P. (ICNF), published pursuant to **Decreto-Lei n.º 124/2006 (art. 2.º, n.º 5)** and its successor **Decreto-Lei n.º 82/2021 (art. 37.º, n.º 9)** mandating public dissemination of national burned-area cartography.
- **Live endpoint:** [`https://si.icnf.pt/wfs/areas_ardidas`](https://si.icnf.pt/wfs/areas_ardidas?service=WFS&version=2.0.0&request=GetCapabilities) (public, unauthenticated OGC WFS 2.0.0).
- **Verified machine-readable access and reuse declarations:**
  - **WFS 2.0.0 `GetCapabilities`**: `ows:ProviderName = "ICNF, I. P."`, `ows:Fees = "sem restrições"`, `ows:AccessConstraints = "Nenhum"`.
  - **SNIG ISO 19115 metadata** (dataset [`35948082-0647-4085-ab4c-5c76d87a07da`](https://snig.dgterritorio.gov.pt/rndg/srv/por/csw?service=CSW&version=2.0.2&request=GetRecordById&id=35948082-0647-4085-ab4c-5c76d87a07da&outputSchema=http://www.isotc211.org/2005/gmd&elementSetName=full) and WFS service [`71281789-7b91-487a-9956-90b13a9fa53a`](https://snig.dgterritorio.gov.pt/rndg/srv/por/csw?service=CSW&version=2.0.2&request=GetRecordById&id=71281789-7b91-487a-9956-90b13a9fa53a&outputSchema=http://www.isotc211.org/2005/gmd&elementSetName=full), `dateStamp = 2026-04-13`):
    - `gmd:accessConstraints` → INSPIRE `noLimitations`: **"Acesso público sem restrições"**.
    - `gmd:useConstraints` → **"Sem restrições"**.
  - **Portugal Open Data Portal (`dados.gov.pt`)** ([`653be9ddb318b3ef7b1529db`](https://dados.gov.pt/api/1/datasets/653be9ddb318b3ef7b1529db/)): harvests the SNIG constraints verbatim (`["Acesso público sem restrições", "Sem restrições"]`), but leaves the SPDX `license` field as `notspecified`.
- **Attribution and licence caveat:** Although SNIG and WFS metadata explicitly declare no access or use restrictions, no standard SPDX identifier (such as CC BY 4.0) is attached to the catalogue record. Retain full attribution in all derivatives:
  > *ICNF, I.P. — Cartografia Nacional de Áreas Ardidas (1975–2025), WFS `https://si.icnf.pt/wfs/areas_ardidas` (SNIG / INSPIRE).*

## Coverage, periods, and missing data

The archive comprises two distinct schema eras across Mainland Portugal (**Portugal Continental**; the Autonomous Regions of **Azores and Madeira are absent**):

| Era | Layers | Records | SGIF-linked (`cod_sgif`) | Mapped area (`area_ha_sig`) | Schema contents |
| --- | --- | ---: | ---: | ---: | --- |
| 1975–2013 | 8 (`1975_1989`, `1990_1999`, `2000_2008`, `2009`–`2013`) | 47,960 | 0 | 4,354,246.865 ha | `Ano`, `AreaHaSIG`, MultiPolygon geometry (`EPSG:3763`) |
| 2014–2025 | 12 (`2014`–`2025`) | 20,475 | 19,574 | 1,529,191.792 ha | Geometry + SGIF/ANEPC IDs, UTC start/first-intervention/end timestamps, duration, DICOFRE/NUTS3/district/municipality/parish, cause code/type/description, GIS/SGIF/forest/shrub/agriculture areas, edit timestamp |
| **Total** | **20 layers (51 years)** | **68,435** | **19,574** | **5,883,438.657 ha** | Full-resolution GeoParquet + CSV + JSON index |

### Missing attributes and verified anomalies

- **Unlinked 2014–2025 burn scars (`no_sgif_link`, 901 records):** Satellite/GIS-mapped perimeters in 2014–2022 with null `Cod_SGIF` (141 in 2014, 162 in 2015, 348 in 2016, 185 in 2017, 42 in 2018, 10 in 2019, 4 in 2020, 3 in 2021, 6 in 2022; 0 in 2023–2025). Seven of these in 2018 still carry a midnight-truncated `DH_Inicio` (`date_without_sgif_id`).
- **Partial SGIF links (`sgif_partial_attributes`, 6 records):** Six 2023 polygons carry a `Cod_SGIF` (`20230760774`, `20230875670`, `20230946911`, `20230946916`, `20230957092`, `20231059751`) while `Cod_ANEPC`, timestamps, administrative fields, cause fields, and `AreaHaSGIF` are null.
- **Missing cause classifications:** Within the 20,475 records of 2014–2025, 18,955 carry `cause_type` (`Negligente`: 8,392; `Intencional`: 4,838; `Desconhecida`: 4,498; `Reacendimento`: 1,049; `Natural`: 178) and 1,520 are null. Four `cause_desc` labels in the upstream table retain a trailing underscore verbatim (e.g. `Queimadas extensivas - Outras_`).
- **Timestamps and DST duration offsets:** WFS GeoJSON serializes `DH_Inicio`, `DH_1Interv`, `DH_Fim`, and `Edicao` in UTC (`Z`, converted from `Europe/Lisbon` by ICNF GeoServer). Comparing `duration_min_utc` against upstream `duration_min_reported` (`Duracao_m`) reveals exactly 28 discrepancies exceeding 2 minutes:
  - **12 records (`dst_duration_offset`)** cross a March or October `Europe/Lisbon` daylight-saving transition, proving `Duracao_m` was computed upstream as a naive local wall-clock difference (±60 min vs elapsed UTC time).
  - **16 records in 2025 (`midnight_truncated_timestamps`)** have date-only timestamps truncated to `00:00:00` local Lisbon time (`23:00:00Z` during summer WEST, `00:00:00Z` during winter WET), while `Duracao_m` retains the reported minute count.
- **GIS area vs SGIF area (`area_sig_sgif_divergence`, 2,308 records; `zero_sgif_area`, 39 records):** `area_ha_sig` matches planar `area_ha_epsg3763` within `0.102%` across all 68,435 polygons (`sum_area_ha_sig = sum_area_ha_epsg3763 = 5,883,438.657 ha`; equal-area `sum_area_ha_epsg3035 = 5,883,057.387 ha`). By contrast, `area_ha_sgif` (reported incident-table area) differs from `area_ha_sig` by more than 2× on 2,308 polygons (1,673 with `area_ha_sig > 2 × area_ha_sgif`, 635 with `area_ha_sgif > 2 × area_ha_sig`) and equals `0` on 39 positive-area polygons. Both values are preserved independently. Whenever land-cover components are present, `area_ha_forest + area_ha_shrub + area_ha_agri` matches `area_ha_sgif` within `0.05 ha` on 100% of rows.
- **District casing:** Source administrative strings are kept verbatim, including 46 records spelling `'Viana Do Castelo'` alongside 2,460 spelling `'Viana do Castelo'`.
- **Geometry repair (`geometry_repaired`, 1,478 records):** 1,478 source polygons contained ring self-intersections and were repaired in native `EPSG:3763` via GEOS `MakeValid` and oriented into `MultiPolygon` with `0.000000 ha` maximum area drift.
- **Methodological non-stationarity:** Mapping platforms, minimum mapping units, and field/satellite protocols evolved markedly from 1975 to 2025 (e.g. historical Landsat vs Sentinel-2 + GNR/GTF field GPS). Multi-year sums also double-count recurring burns over the same land.
- **Zero personal data:** Free-text `PI_Local` contained 575 entries matching street-level addresses with house numbers or 7-digit Portuguese postal codes (`XXXX-XXX`) in the 2014–2025 layers. `PI_Local` is deliberately excluded from all derived outputs; official administrative units (`dicofre`, `nuts3`, `district`, `municipality`, `parish`) are retained and screened against email, telephone, NIF, and postal-code patterns (0 matches).

## Output artifacts (ready for separate release / Pages publication)

All outputs are written deterministically under `data/cache/portugal-official/` (every file strictly below 1 GB):

| Artifact | Format | Records | Size (bytes) | SHA-256 |
| --- | --- | ---: | ---: | --- |
| `portugal_icnf_areas_ardidas_1975_2025.parquet` | GeoParquet 1.1.0 (`EPSG:4326`, ZSTD, covering `bbox`) | 68,435 | 187,950,369 | `9a65de2f3b3295042565ee9dd1dadb3c3238c2af38dbf1bb2b7a2d51cbb66954` |
| `portugal_icnf_areas_ardidas_1975_2025_index.csv` | UTF-8 CSV tabular index (no geometry) | 68,435 | 16,447,336 | `38242d5d00098621f86839cf20a2c32827ad496f51217afce775d33b8dd09c6e` |
| `index.json` | Structured catalogue, legal audit, per-layer & per-year summary | 68,435 | 41,164 | `025457e15e12967041f613089af94426c91683666c14b4220caa0f74071f3b4e` |
| `SHA256SUMS` | `shasum -a 256 -c` verification manifest | 3 files | 303 | — |

Key schema notes:
- `record_id` uses deterministic `pt-icnf-{layer_slug}-{source_feature_key}`. Layers `2022` and `2023` emit random GeoServer WFS FIDs (`ardida_2022.fid-...`), so their stable integer property `id` is used as `source_feature_key`; all other layers use the numeric WFS feature-ID suffix.
- All 68,435 geometries are valid, 2D, oriented `MultiPolygon` features in `EPSG:4326` bounded inside `[-9.494991, 37.010915, -6.192349, 42.147193]`, with `rep_lon`/`rep_lat` placed on the largest polygon part via `representative_point()`.

## Raw snapshot provenance and SHA-256 digests

Raw inputs are cached under `data/raw/portugal-official/` (327.51 MB across 20 GeoJSON layers plus 5 metadata snapshots). Live WFS layers are mutable; preserve the raw snapshot for bit-for-bit reconstruction and review count/schema/licence changes before refreshing.

### Metadata snapshots (`data/raw/portugal-official/metadata/`)

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `wfs_capabilities.xml` | 98,761 | `77073f688f67026c54ac228b2d46535a23b9f51d3bdfa69879187567039ab18b` |
| `wfs_describe_feature_type.xml` | 39,309 | `bbf49e2174423a9c59a27e43ab6a8fa6a37d4bf098e12e165bcdbf27fa03305a` |
| `snig_dataset_iso19115.xml` | 27,021 | `446c3bb2458084ead7dff4242cff1484a3f46cf1bc6116dcbfa329fd271015bf` |
| `snig_wfs_iso19115.xml` | 26,849 | `e01f0a571daae37c5576b989e69f6e3818e8283f81fdb3027c5c7d824c63ca43` |
| `dados_gov_dataset.json` | 6,511 | `9d658fb6353b010948dcb0fbccda63456d8d73c37ed134630880d797314756c5` |

### WFS GeoJSON layers (`data/raw/portugal-official/layers/`)

Base URL: `https://si.icnf.pt/wfs/areas_ardidas?service=WFS&version=2.0.0&request=GetFeature&typeNames={Layer}&outputFormat=application%2Fjson`

| Layer | Period | Records | SGIF-linked | Repaired | Area (`AreaHaSIG`, ha) | Raw bytes | Raw SHA-256 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| `BDG:ardida_1975_1989` | 1975–1989 | 12,654 | 0 | 179 | 1,421,785.305 | 32,635,118 | `e5f666b3f783308b584ce0af5c71fb1dd7bfdc183b26949cce1705538481a104` |
| `BDG:ardida_1990_1999` | 1990–1999 | 10,564 | 0 | 431 | 966,569.295 | 21,805,295 | `51adeb90ba045dac2557eccaa26afc2637df7e0b33d787c8fb5b3eecae553952` |
| `BDG:ardida_2000_2008` | 2000–2008 | 10,981 | 0 | 201 | 1,398,281.590 | 37,357,793 | `0601eab90866d9c1131557721272f4d74edba032de21834e6e7aaf1a6a62b521` |
| `BDG:ardida_2009` | 2009 | 1,441 | 0 | 22 | 93,197.426 | 4,370,394 | `255175d50feda7b0480bbdd6077cb30728ff6c8b0039dee2b8f7f60a902c2e6e` |
| `BDG:ardida_2010` | 2010 | 2,513 | 0 | 40 | 131,268.336 | 14,027,282 | `88140a797664cba2854d8499c952b6bff0f26368b18323b67911aa1eae11e73f` |
| `BDG:ardida_2011` | 2011 | 3,686 | 0 | 33 | 80,229.324 | 17,454,032 | `f30f0012e1f08fb8ef37328ed738d53594ba56dd2ca9cff7b169f35c373d40d3` |
| `BDG:ardida_2012` | 2012 | 2,971 | 0 | 41 | 113,575.963 | 16,664,891 | `77dd5f0d3f2ebd6e99ac0ffcec1ef3da4af07dc0c7b64efa09adcfb8298faae1` |
| `BDG:ardida_2013` | 2013 | 3,150 | 0 | 111 | 149,339.626 | 21,158,340 | `78c514bcf975ff57d06ec90874e194fa341daaa9d516430382b2cb2f19953e4c` |
| `BDG:ardida_2014` | 2014 | 1,100 | 959 | 72 | 18,326.744 | 4,364,997 | `25b560f45180cca9b3416c3a3dc38b3fcfa136c67ef34f77a7870a1d4f03e939` |
| `BDG:ardida_2015` | 2015 | 1,651 | 1,489 | 83 | 56,401.739 | 8,371,745 | `499538d0b2fa3112b9cd58be6ec53f76110a7fcc2cebe6b15835d3d6e7ec483f` |
| `BDG:ardida_2016` | 2016 | 2,838 | 2,490 | 111 | 158,292.975 | 14,096,184 | `7aefab0bea6987db3898cf6aa72f9bd04b3d34c59ec1c456beae416efa81d5b8` |
| `BDG:ardida_2017` | 2017 | 2,765 | 2,580 | 27 | 561,009.796 | 76,731,236 | `9a42bdf1d31e96623f0cb9be96900ad45cc2a498dd8b809ecf530c78bfb797ec` |
| `BDG:ardida_2018` | 2018 | 537 | 495 | 24 | 40,279.521 | 3,893,811 | `dea3626b053a6c644fef97ad73df573358a01ee85a5ae596bd36bb6af769b2bd` |
| `BDG:ardida_2019` | 2019 | 1,725 | 1,715 | 54 | 40,189.603 | 6,795,507 | `dcf6b5f28323be828a0cd795ea79993626a7935ce319602e53fa76deabeb1109` |
| `BDG:ardida_2020` | 2020 | 1,777 | 1,773 | 22 | 66,167.115 | 6,721,894 | `e35f711eed2decad33f3cff93f5d02e5da507b8c345c2a813ca35abfd7ce6d50` |
| `BDG:ardida_2021` | 2021 | 918 | 915 | 1 | 27,374.629 | 4,237,731 | `64b4dacc794b6c7154d9309a0b022c511b8743e8f07631c59f0deb3f7ab2ef34` |
| `BDG:ardida_2022` | 2022 | 1,786 | 1,780 | 13 | 115,148.601 | 9,503,192 | `f6c6b55602d995e081394ab29b5b4e6cf9f7209623a04a3680ec4c9c635d89ef` |
| `BDG:ardida_2023` | 2023 | 1,736 | 1,736 | 11 | 34,151.106 | 5,982,093 | `f6199092d4a7a0c08407a4c162195abfff4957beff7eeea8a92396e71356d3f` |
| `BDG:ardida_2024` | 2024 | 1,558 | 1,558 | 0 | 139,396.849 | 8,352,082 | `868ee2a61468d3bd6bc726b10c1c83a547d27756c9aa5641fe1b7a13da8afbb5` |
| `BDG:ardida_2025` | 2025 | 2,084 | 2,084 | 2 | 272,453.115 | 12,983,785 | `a5be8f2676c506336abf723564325af0e17009f2e1bcdde17ee778d59fbbab80` |

## Build and offline validation

From the repository root using the local Python 3.12 environment (`geopandas 1.2.1`, `pyarrow 26.0.1`, `shapely 2.2.0`, `pyproj 3.8.0`, `duckdb 2.0.1`, `pytest 9.2.0`) and `curl`:

```sh
# Rebuild deterministically from cached raw snapshots (no network)
data/cache/context/env/bin/python -m pipeline.portugal_official --offline

# Or fetch missing raw snapshots / force a fresh WFS pull
data/cache/context/env/bin/python -m pipeline.portugal_official
data/cache/context/env/bin/python -m pipeline.portugal_official --refresh

# Verify checksums and run all offline tests
(cd data/cache/portugal-official && shasum -a 256 -c SHA256SUMS)
data/cache/context/env/bin/python -m pytest -p no:cacheprovider -v pipeline/tests/test_portugal_official.py
```

The offline tests validate unit helpers, all artifact SHA-256 digests and `< 1 GB` size budgets, GeoParquet 1.1.0 schema and covering bounding boxes, DuckDB aggregation parity, 1-to-1 Parquet/CSV ID alignment, strict exclusion of `PI_Local` and zero PII pattern matches, legal/independence metadata, and validity, Mainland Portugal bounds, representative-point containment, and `EPSG:3763` area parity across all 68,435 polygons.
