"""After full: compare the quick and annual GlobFire paths in the same Chrome sample."""

import json
import os
import subprocess
import tempfile
from pathlib import Path

root = Path.cwd()
out = Path(os.getenv("QA_OUT", "data/cache/consolidacion/full")).resolve()
client = root / "frontend"
pin = json.loads((client / "src/atlas/globfireLookup.json").read_text())
rows = [
    row
    for sample in ("survey", "reserved")
    for row in json.loads((out / f"{sample}.json").read_text())
    if row["source"] == "world"
]
assert __debug__ and len(rows) >= 24
assert len({row["id"] for row in rows}) == len(rows)
blocks = {f"{r['year']}/{int(r['id']) % pin['groups']}" for r in rows}
(out / "world-sample.json").write_text(json.dumps(rows))
env = {**os.environ, "QA_OUT": str(out), "QA_SET": "world-sample", "QA_JOBS": "3"}
if os.getenv("QA_ISOLATED") == "1":
    env["ATLAS_DIST"] = str(out / "client")
for key in ["QA_IDS", "QA_LIMIT", "QA_BATCH", "QA_TAG", "GLOBFIRE_MIRROR"]:
    env.pop(key, None)
subprocess.run(
    ["node", "distribution/globfire_lookup.mjs", "--check"],
    env={**env, "GLOBFIRE_FIXTURES": json.dumps(sorted(blocks))},
    check=True,
)
results = {}
with tempfile.TemporaryDirectory(dir=out) as empty:
    for route in ("direct", "annual"):
        # Never delete a real mirror. Only the second run sees an empty host.
        settings = {"GLOBFIRE_MIRROR": empty} if route == "annual" else {}
        subprocess.run(
            [
                "node",
                "frontend/scripts/qa/chrome-run.mjs",
                "frontend/scripts/qa/survey.mjs",
            ],
            env={**env, **settings, "QA_TAG": route},
            check=True,
        )
        data = [
            json.loads(s)
            for s in (out / route / "result.jsonl").read_text().splitlines()
        ]
        assert len(data) == len(rows)
        failures = [p for r in data for p in r["missing"]]
        assert all(p.startswith("atlas/globfire-lookup/") for p in failures)
        assert bool(failures) == (route == "annual")
        results[route] = {
            r["id"]: (
                r["year"],
                r["viewport"],
                r["data"]["mode"],
                r["data"]["masked"],
                r["data"]["features"],
            )
            for r in data
        }
        assert len(results[route]) == len(rows)
        print(route, len(data), len(failures), flush=True)
assert results["annual"] == results["direct"]
print(len(rows), "matching pairs over", len(blocks), "blocks")
