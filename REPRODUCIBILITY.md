# Reproducing a Fireline Atlas result

The [archived software on Zenodo](https://doi.org/10.5281/zenodo.25231715) is the same ZIP as the scientific attachment on GitHub. Its SHA-256 is `a0a2e7105f3972bf092892abd5c92b305fe89c2307607165478c3e0edb164bcb`. Cite the version DOI above for these checks. The [series DOI](https://doi.org/10.5281/zenodo.25231714) tracks future releases.

The software release is [v1.0.0](https://github.com/aleetreny/fireline-atlas/releases/tag/v1.0.0). The data edition is a separate object. The two worked examples below use only the public edition pinned in [infra/data-base.json](infra/data-base.json).

- Edition ID `07a2e0b36f24a956b6e58a72eef3287294033d565e9c47dcc66d268a8caade37`
- SHA-256 of the compressed [asset manifest](https://fireline-atlas-data.alejandrotreny100.workers.dev/07a2e0b36f24a956b6e58a72eef3287294033d565e9c47dcc66d268a8caade37/atlas/open/manifest.json.gz) `aff568257dcc98566749a6697aa24d80c1c4ceffe800cd427681ec6ab816b8ac`

## Quick verification with Python

From the repository root or extracted scientific source archive, use Python 3.13 or 3.14. For the archive, first run `shasum -a 256 -c SHA256SUMS` inside the extracted folder. Its REVISION file identifies the exact Git commit.

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r reproducibility/requirements.txt
.venv/bin/python reproducibility/verify.py
```

The script checks the compressed manifest against the independent pin, checks each input before decoding and stops on any disagreement. It reads the manifest and seven small assets over HTTPS. No account or map service is needed. For a local edition, append `--root data/cache/staged` or specify the equivalent directory containing `atlas/`.

### 1. Which pixels can be compared?

[Open Abrantes, Portugal](https://fireline-atlas.pages.dev/?case=pt-029&tool=twin3d&cv=swipe&cva=lab-b&cvb=lab-a&lang=en). Compare the study images from 8 and 13 August 2017. Download the comparison CSV.

The verifier counts cell centres in the last dated outline, retaining holes. It uses the north-up 512 × 512 grid in the context bounding box (west, south, east, north in EPSG:4326). The dNBR PNG encodes missing values as zero. **15,307 of 35,535 cells (43.08%)** have a nonzero code. The individual scene coverages use a different denominator.

This checks the combined mask. It does not reconstruct each original spectral band or the unrounded dNBR quantiles. The count approximates an area fraction. Classes 4 and 5 in the Sentinel-2 scene classification and positive NIR and SWIR reflectance are required on both dates. The statistic describes the retained pixels only.

Credit [Benali et al., PT-FireSprd v2 (2025)](https://zenodo.org/records/16279793), CC BY 4.0, for the dated outlines. Contains modified Copernicus Sentinel data (2017), scenes `S2B_29SND_20170808_0_L2A` and `S2A_29SND_20170813_0_L2A`.

### 2. What had been delivered by a given time?

[Open Ourense at 22:30 UTC on 26 August 2025](https://fireline-atlas.pages.dev/?case=ourense&tool=twoClocks&cutoff=2025-08-26T22%3A30%3A00Z&lang=en). The verifier selects the most recent delivery up to that instant separately from the regional series and the first-version archive. Both select `EMSR837_AOI01_DEL_MONIT07_v1`. The image was acquired at 11:21 UTC. The v1 archive records delivery at 22:15:29.175502 UTC. Public availability at that time is unknown.

The regional series reports **37,840.5 ha** in a fixed study window. The full area of interest has **38,367 cells × 1.44 ha = 55,248.48 ha**. This checks product selection and the conversion of stored counts. Neither number represents one fire. The study series includes revisions and the separate comparison of first deliveries excludes them. Credit [Copernicus Emergency Management Service, EMSR837](https://mapping.emergency.copernicus.eu/activations/EMSR837/) (© European Union, 2025).

## Repeat a different query

1. Record the data edition, record ID, year, clock basis, selected timestamp, source, version and access date. **Cite** captures the public query and supplies the software citation. The site link opens the running application, which may later change. Keep the release and data identifiers with it.
2. Save the source table or original product, any comparison CSV and the methodology. For measurements, export the measurement JSON with its geometry, terrain provider, grid spacing, coverage and units. Coordinates are optional in citations. A public link omits private measurements, notes and video files.
3. Document missing observations, masks and changes of coverage. Live basemaps, elevation tiles and imagery searches can change. Preserve permitted inputs and checksums where exact reconstruction matters. An animated flame is illustrative.

## Building and auditing the software

The scientific ZIP packages code, methods, the release pin and verification programs. It excludes raw data, published frontend evidence bundles, photographs, weights, replay videos, secrets and local caches. The ZIP runs the two examples with network access. For the complete web build use the Git tree, which also supplies the tracked public assets.

```sh
git clone --branch v1.0.0 --depth 1 https://github.com/aleetreny/fireline-atlas.git
cd fireline-atlas
npm ci --prefix frontend
npm run lint --prefix frontend
npm run build --prefix frontend
```

Use Node 22. The production build reads the pinned edition on demand. For offline preparation and full pipeline tests see [Run it](README.md#run-it) and [Tests](README.md#tests). With the staged edition and Chrome available, run `node frontend/scripts/qa/chrome-run.mjs frontend/scripts/qa/citation.mjs`. It exercises three languages, four widths, the citation formats, coordinates, two clocks, scene IDs and laboratory replay. The browser test substitutes map tiles and reads real, pinned records. The Python verifier checks remote inputs independently.

## Technical references and rights

- [Architecture](docs/ARQUITECTURA_ATLAS.md), [source collections and transformations](docs/ATLAS_DATA.md), [schema and benchmark definitions](docs/ATLAS_LAB_CONTRACT.md) and [validation](docs/VALIDACION_ATLAS.md).
- [Edition transport and checksums](infra/README.md), [data credits](README.md#credits-and-licence) and [methods](https://fireline-atlas.pages.dev/methods.html).
- The [MIT licence](LICENSE) applies to the code. Data, imagery, weights and derived products keep their respective conditions. Cite the original providers alongside [the software](CITATION.cff).
