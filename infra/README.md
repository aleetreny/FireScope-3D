# Fireline Atlas distribution

The site and the data have separate lifetimes. A Pages build contains its own JS, CSS, fonts, local WASM and HTML, the service worker and a small public release pin. Data trees `atlas/`, `incidents/`, `models/` and optional `media/` keep their original relative paths beneath immutable HTTPS editions. Offline builds include the staged trees. Cloud credentials belong only in the publishing environment.

## Cloudflare Pages deployment

The primary URL is https://fireline-atlas.pages.dev/. The project uses a direct upload from the local checkout. The version is the local Git commit. Publishing does not need a push to GitHub. Keep a copy of the matching source and the data edition pins. Production on Pages is a compiled client and cannot replace source control.

The ONNX runtime exceeds the [single-file limit](https://developers.cloudflare.com/pages/platform/limits/).
Vite packs one static gzip file shared across the inference workers. The client verifies the decompressed WebAssembly before using it.
No model, user video or credential belongs in the staging directory.

From the repository root with a verified checkout, Node and an authenticated Wrangler, use a fresh output directory per release.

```sh
export GITHUB_SHA="$(git rev-parse HEAD)"
out="data/cache/cloudflare-pages/$GITHUB_SHA"
npm run build --prefix frontend
node infra/cloudflare-pages.mjs "$out"
node infra/check-mirror.mjs "$out"
wrangler pages deploy "$out" --project-name fireline-atlas --branch main --commit-hash "$GITHUB_SHA"
node infra/check-mirror.mjs "$out" https://fireline-atlas.pages.dev/
```

The last check compares the public runtime with the local build and checks its decompressed SHA-256 against the installed ONNX module. Verify the deployment-specific URL and the primary domain before announcing a release. Rollback uses the previous Cloudflare deployment and its matching R2 versions. Keep older versions on the Worker allowlist.

Pushes to main run the full verification jobs. Cloudflare is the only application host. The separate legacy-links workflow publishes just the redirect and the data edition pointer on GitHub Pages when those files change on main or by manual dispatch. The redirect keeps search parameters and fragments. Visitors with notes in the old origin can save a private JSON backup before leaving. The redirect never uploads browser storage. GitHub Releases holds downloads and build inputs. GitHub Actions runs tests and a daily observation capture. Retiring any of those services requires an explicit migration of its consumers.

## Build and reproduce

Run from the repository root with Python 3.11+ (CI uses 3.13), Node 22 and Chrome. Use a fresh ignored staging directory for each release.

```sh
python -m pip install -r infra/requirements.txt ./sdk
npm ci --prefix infra
npm ci --prefix frontend
npm run build:offline --prefix frontend
python -m infra.release pack frontend/dist data/cache/staged
python -m unittest infra.test_release infra.test_integration
node infra/loader-test.mjs
node infra/browser.mjs data/cache/staged
```

`pack` copies every original data file, creates the interoperable products in `atlas/open/`, and runs `index`. For a separately assembled **staging copy** containing these products and any additional collections run `python -m infra.release index data/cache/staged` last, before the hosting packer. It rewrites only the staging manifest. Do not index a live directory. The digest printed by the command authenticates the compressed file `atlas/open/manifest.json.gz`. The hosting layer separately hashes its pack index to produce the edition ID. This avoids circular hashes.

The compressed manifest is a sorted Fireline v2 AssetManifest. Each URL is relative to the pinned edition directory. Digests and sizes describe original wire bytes, including gzip-stored JSON and binary. The manifest itself is authenticated by the pin. No implicit decoding, redirects, signed URLs or mutable aliases. Repacking identical input with the same toolchain is deterministic. Rebuilding the application can change the two incident `packaged` timestamps. The comparison with a fresh local export ignores only those fields and equivalent gzip encodings. Every published byte still has to match its pinned SHA-256. Different GDAL, zlib or Arrow releases can change derivative bytes.

## Promotion and rollback

1. The hosting maintainer verifies the packs, enables the new digest alongside previous digests and supplies the public HTTPS directory. Serve identity bytes even for gzip files. Allow anonymous GET, HEAD and OPTIONS, single byte ranges and If-Match, expose Content-Range, Content-Length, Accept-Ranges and ETag. The browser integration probe uses a second origin and requires public CORS.
2. Commit **one** `infra/data-base.json` containing `{"base":"https://HOST/EDITION/","manifestSha256":"SHA256"}`. Both placeholders for digests represent 64 lowercase hex characters. An absent or invalid file blocks deployment. No placeholder edition is shipped. The Pages build copies the validated pair to `data-base.json`.
3. Verify the pin, then recompile against that exact URL. The application smoke test must allow requests to the pinned origin while offline fixtures are enabled. It still reads its expectations from the full dist. The publishing directory is generated separately, leaving dist intact.

```sh
set -eu
export VITE_DATA_BASE="$(python -m infra.release base)"
python -m infra.release gate frontend/dist
node infra/browser.mjs "$VITE_DATA_BASE"
(cd frontend && npx --no-install vite build && ATLAS_OFFLINE=1 node scripts/atlas-test.mjs)
python -m infra.release shell frontend/dist data/cache/pages
```

The gate downloads the entire pinned inventory, verifies hashes, checks all local data paths and performs additional 206 reads on range-dependent assets. Chrome decodes an MVT, queries GeoParquet with full-file fallback disabled and reads a single real raster cell. The shell gate requires a compiled reference to the pin and a payload strictly below 50,000,000 bytes. Only the deployment job receives Pages write permission, after both build and reusable tests succeed. Monday audits do not deploy.

Keep the last working commit, its source archives, packs, digest allowlist entry and shard index. For rollback revert the promotion on main through normal review, including coupled application or data-export changes. Re-run all gates against the previous immutable edition. An expired artifact can be rebuilt from the retained commit. Leave older editions readable for clients that already loaded them. Never overwrite a pack or retarget a digest. If verification fails, the prior Pages deployment remains in place.

## Coverage matrix

The machine-readable matrix is `atlas/open/coverage.json` under each edition and is available via `Atlas.coverage()`. Baseline from the complete 12 December 2026 export follows. Catalogues overlap. Dates have different meanings, and absent fields remain unknown.

| Source register | Records | Evidence and limitations |
| --- | ---: | --- |
| European research | 258 | 238 with multiple steps, 2015–2024 |
| Spain | 10,956 | 10,654 mapped and 302 approximate points. Earliest reported year 1800 is unconfirmed |
| GOFER California | 28 | Hourly reconstructions, 2019–2021 |
| GlobFire worldwide | 12,567,011 | 2002–2025, 12,567,007 with dated cells, 5,876,493 with thermal matches |
| International EFFIS | 109,675 | Product dates 2016–2026, two unavailable areas |
| Incident packages | 2 | Regional and drone replays |
| European lab | 258 | 256 spectral and 239 thermal flags, overlaps the European register |

The first three registers yield 11,242 source locations in `atlas/open/cases.parquet` (GeoParquet 1.1, WKB points, OGC:CRS84) and `atlas/open/cases.pmtiles` (v3, MVT layer `cases`, z0–7). Use collection and source ID together. `atlas/open/larouco.tif` is a tiled 1,432 × 1,400 COG with nearest-neighbour overviews in EPSG:4326. Values are reconstructed minutes after 2025-08-12 00:00 UTC, 65535 is nodata. Keep `atlas/open/credits/`, source links in the records, the incident methods, the model notice and the [source-specific terms](../docs/ATLAS_DATA.md) with the products. The code licence does not override them.

The second edition adds 684,865 records from nine registers. Only records with trustworthy coordinates participate in spatial search. The full 14-section registry includes 13,363,239 source records, before 9,557 Spanish EFFIS aliases. The data overlap and cannot be added to the baseline counts. The coverage matrix includes per-register geometry counts, linked protocol sizes, the training, calibration and test counts for MODIS, and smoke controls.

## Rebuilding the compressed research release

Assemble a fresh folder containing only `analogs`, `dossier`, `expanded`, `lab`, `relief`, `two-clocks` and `vision`. Use the two deployment JSON files for the prediction lab. Keep raw imagery, training samples, credentials, full predictions and working files private. Build the dossier ranges with `python -m distribution.dossiers PATH_TO_WEB OUTPUT/dossier`. Then run `python -m distribution.research OUTPUT RELEASE_DIR VERSION analogs dossier expanded lab relief two-clocks vision`. A publication must have a new tag. Verify each hosted archive against the output manifest before promoting it as `infra/research.json`.

The official `npm run build` creates only the client and public pin. `npm run build:offline` reconstructs all the data used by that client from local files and hash-checked GitHub releases. A static host serving the offline files must implement single byte ranges for dossier and terrain archives. Optional external basemaps and on-demand satellite searches still require network access.

## Daily prospective observations

`python -m infra.observe` retrieves the current [NASA FIRMS NOAA-20 global CSV](https://firms.modaps.eosdis.nasa.gov/data/active_fire/viirs-noaa20/csv/J1_VIIRS_C2_Global_24h.csv) without authentication. Credit NASA FIRMS, part of NASA EOSDIS LANCE, and [cite the product](https://www.earthdata.nasa.gov/data/tools/firms). Each UTC reception day can create one local tar.gz in `data/cache/observations/`. Inspect it with `python -m infra.observe --verify PATH`. The archive stores original CSV bytes, SHA-256, provider versions, collector version, request and reception instants, acquisition bounds and selected response headers. It has no historical-date parameter. Never use a record at a forecast cutoff earlier than `receivedAt`. Neither acquisition nor Last-Modified establishes delivery. Source availability is unknown. Revisions must remain separate observations.

The Action runs at 13:37 UTC, retains a run-specific artifact for up to 90 days, and logs its digest. Scheduled jobs can be delayed or skipped. One rolling feed snapshot per day can overlap or miss observations. Hotspots do not establish burned area. For durable archival, enable the repository variable `FIRELINE_PRESERVE_OBSERVATIONS=true`. The job creates a release named `observations-YYYY` when needed. Only that optional job uses the built-in repository token to append the daily file, without overwrite. A second capture on the same day keeps its own run artifact and leaves the first release asset untouched. The archive is independent of the pinned scientific catalogues and never silently revises them.

## Resource budget

A complete v2 gate reads about 3.4 GB across about 17,200 objects plus range checks and browser reads. Five full runs could consume nearly the entire [Workers Free allowance](https://developers.cloudflare.com/workers/platform/pricing/) of 100,000 requests/day before visitor traffic. Account-level traffic and CPU limits matter. [R2 Standard pricing](https://developers.cloudflare.com/r2/pricing/) includes 10 GB-month, 1 million class A and 10 million class B operations monthly, with no egress fee. Retained unique packs count against storage. The 1,222,389-byte daily sample would imply about 446 MB/year at constant volume. Actual volumes vary. CI runtime, artifact retention, hosting plan and other account usage were not measured.
