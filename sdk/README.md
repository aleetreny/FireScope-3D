# fireline-atlas

Install the checkout with `python -m pip install ./sdk`. For GeoParquet, PMTiles and COG helpers use `python -m pip install './sdk[geo]'`. Python 3.11 or newer. No API key or cloud account.

```python
import json
from pathlib import Path
from fireline_atlas import Atlas

# Reviewed release pin from the same revision as the application.
atlas = Atlas.from_pin(json.loads(Path("infra/data-base.json").read_text()))
print(atlas.coverage()["collections"])
print(atlas.dossier("effis-281119")["sections"]["weather"])
print(atlas.dossier(21391187, year=2025)["links"])
print(atlas.json("atlas/euro-atlas/index.json")[0])
print(atlas.cases(country="PT").select(["id", "source", "ha"]))
print(atlas.arrival(-7.05, 42.44))
tile = atlas.tile(0, 0, 0)  # uncompressed MVT bytes
atlas.download("atlas/open/cases.parquet", Path("data/cache/cases.parquet"))
```

The dossier reader verifies a small directory against the manifest, then verifies the requested gzip member against its own SHA-256. It reads the member by byte range and rejects an unrequested whole-file response. Numeric GlobFire identifiers need a year. The result represents the frozen source record. Interactive tools can add evidence from the currently open replay. Cross-references are candidates whose confidence and temporal precision vary.

For a local release use `Atlas(Path("data/cache/staged"), manifest_sha256)` with the digest printed by `python -m infra.release pack`. The published Pages companion `data-base.json` has the same fields as the repository pin. Keep an independently verified pin for reproducible analysis. The client checks the manifest before interpreting paths, then the size and SHA-256 of each object. It downloads complete objects to authenticate them. Browser examples in `infra/readers.js` demonstrate random access where the client trusts the verified gateway.

`cases()` returns an Arrow table. Geometry is WKB in OGC:CRS84. Use the pair `collection, id` as the source key. Different records can refer to the same fire. Preserve source precision, notes, links and credit. Approximate point records have null case paths. Arrival returns reconstructed minutes after the returned UTC origin or `None` outside the reconstructed burn. It rejects coordinates outside the grid.
