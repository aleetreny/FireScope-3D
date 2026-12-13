# Atlas public data origin

## Direct EFFIS records

A direct link such as `?case=effis-14935` can read one small block before the user ever visits the globe. The optional lookup contains only the original public EFFIS index tuples and their European replay identifiers. It uses the same last-link rule as the globe. Geometry, scene and profile requests still refer to the original edition. The globe keeps its existing indexes and never builds a partial spatial index from the lookup.

Run `python3 -m distribution.effis_lookup` from the repository root with the pinned distribution manifest and both public source indexes on disk. It checks both input digests, assigns numeric IDs modulo 128, verifies all tuples and links after decoding, and packs the blocks as a separate immutable edition. Publish that digest with the procedure below. Copy the generated `data/cache/effis-lookup/effisLookup.json` into `frontend/src/atlas/` and include the new digest in the reader allowlist. The block hashes cover the decoded UTF-8 bytes so gzip implementations can differ across platforms.

Run `node frontend/scripts/effis-lookup-test.mjs` with the offline data installed. It checks every original row against the block hashes, compares worker responses including every linked replay and tests damaged blocks, a failed service and a stalled request. The worker uses the original indexes if the archive version changes, a block fails verification or the lookup exceeds 3.5 seconds. Already loaded or loading indexes take priority. Unversioned installations keep the original local path. The full catalogues remain the source of truth.

## Immutable editions

The frontend can use the original colocated build or read a complete immutable snapshot via
`VITE_DATA_BASE`. Only the contents of `atlas/`, `incidents/`, `models/` and
`media/` in a **public distribution** are eligible for packing. Never point the packer at a
raw cache or a folder containing private video. Review additions and source rights first.

1. Build the full data tree and run its release checks. Use `python3 distribution/edition.py pack frontend/dist` from the repository root.
   Sorted content, offsets, sizes and SHA-256 values determine the edition. The output lives under
   `data/cache/distribution`. The suggested pack size is 64 MiB. A larger single file occupies its own object.
2. An authorised maintainer with Wrangler can publish with
   `python3 distribution/edition.py publish DIGEST`. Set `WRANGLER` to an absolute executable path if needed.
   The private Standard bucket is `fireline-atlas-public-v2`. This process downloads each newly uploaded
   object again and verifies it before submitting any edition indexes. Verified local markers are per
   digest and bucket. Discard these markers to force a new round trip after remote recovery.
3. Append the digest to the comma-separated allowlist in [wrangler.jsonc](wrangler.jsonc), retaining
   previously served editions. Run `node --test distribution/reader.test.mjs` then
   `wrangler deploy --config distribution/wrangler.jsonc`. Use the resulting HTTPS origin plus
   `/DIGEST/` as the absolute base. The Worker has no public write route, login or arbitrary object access.
4. Before activating, run `python3 distribution/check.py https://HOST/DIGEST/` to verify every local packed
   file and a representative set of GET, HEAD, CORS, ETag and Range responses. Use a Python installation
   with a system CA bundle. On macOS, `SSL_CERT_FILE=/etc/ssl/cert.pem` works with the system store.
   Run the browser suite with `VITE_DATA_BASE` and `ATLAS_LIVE_DATA=1` on a full build before switching
   the public reference. Roll back by pinning the previous base, with its previous digest.
5. A failed fetch serves an explicit failure. The service worker can reuse a previously loaded file from
   the exact same edition, except for videos, models, WebAssembly and range reads. The gateway does not
   recompress pre-gzipped files. Model weights and any private user uploads have separate lifetimes.

Metered resources include requests and Standard storage. Monitor total account and origin usage before
adding large new editions. Identical packs can be reused between editions. No forecast or observation
availability timestamp can be inferred from the date of a release.
