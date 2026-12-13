"""Reproducible strata from the GIS, independently of the client's routing logic."""

import gzip
import json
import os
from pathlib import Path

import duckdb

out = Path(os.environ.get("QA_OUT", "data/cache/consolidacion/current"))
out.mkdir(parents=True, exist_ok=True)
gis = Path(os.environ.get("ATLAS_GIS", "data/cache/v2/gis"))
atlas = Path(os.environ.get("ATLAS_DATA", "data/cache/staged")) / "atlas"
db = duckdb.connect()
db.execute(
    "CREATE TABLE local AS SELECT id,source,cc,lon,lat,ha,year FROM read_parquet(?)",
    [str(gis / "index.parquet")],
)
sequence = {
    r["id"]: r["steps"]
    for r in json.loads((atlas / "euro-atlas/index.json").read_text())
}
points = {
    f"effis-{r[0]}"
    for r in json.loads(gzip.decompress((atlas / "effis/index.json").read_bytes()))
    if not r[6]
}


def sample(seed, exclude, scale):
    chosen = {}

    def add(rows, reason):
        for key, src, cc, x, y, ha, year, *days in rows:
            key = str(key)
            if key in exclude or key in chosen:
                continue
            mode = (
                "unlocated"
                if x is None
                else "point"
                if src in ["ics209", "egif"] or key in points
                else "sequence"
                if src in ["emsr837", "gofer"]
                or sequence.get(key, 0) > 1
                or (days and days[0] > 1)
                else "perimeter"
            )
            chosen[key] = {
                "id": key,
                "source": src,
                "year": year if src == "world" else None,
                "mode": mode,
                "group": reason,
                "cc": cc,
                "ha": ha,
            }

    def take(where, n=1, sort=None, reason="random"):
        rows = db.sql(
            f"""SELECT * FROM local WHERE {where} ORDER BY {sort + "," if sort else ""} hash(id,{seed}),id LIMIT {n}"""
        ).fetchall()
        add(rows, reason)
        return rows

    if not exclude:
        for key in [
            "effis-288821",
            "effis-19922",
            "effis-14935",
            "pt-081",
            "effis-281119",
            "effis-558947",
            "effis-227378",
            "au-v4-20253",
            "au-v4-74948",
            "au-v4-20287",
            "medeu-203085",
            "gofer-2021-dixie",
            "ourense",
            "1999_AZ-PHD-Y760_SHIRTTAIL",
            "1999_AK-AIC-B251_MINTO",
        ]:
            assert take(f"id='{key}'", reason="known"), key
        add(
            db.sql(
                f"SELECT id,'world',cc,lon,lat,ha,year,dates FROM '{gis}/globfire-2025.parquet' WHERE id in (21391187,21451750,21426396,21567001)"
            ).fetchall(),
            "known",
        )
    for cc in ["FR", "ES", "PT", "GR", "IT", "DZ", "TR"]:
        for row in db.sql(
            f"SELECT * FROM local WHERE cc='{cc}' AND source='effis' ORDER BY hash(id,{seed}) LIMIT {scale}"
        ).fetchall():
            add([row], "neighbours")
            take(
                f"source='effis' and id!='{row[0]}'",
                1,
                f"pow((lon-({row[3]}))*cos(radians(lat)),2)+pow(lat-({row[4]}),2)",
                "neighbours",
            )
    for src in [
        "pt",
        "medeu",
        "ca",
        "icnf",
        "mtbs",
        "cems",
        "feds",
        "au",
        "ics209",
        "nifc",
        "egif",
        "bombers",
        "nbac",
        "effis",
        "gofer",
    ]:
        match = f"source='{src}'"
        take(match, scale * (22 if src == "effis" else 9))
        for sort in ["ha desc", "ha asc", "abs(lat) desc", "abs(lon) desc"]:
            take(match + " and ha>0 and lon is not null", 2, sort, "extreme")
        take(match + " and lon is null", scale, reason="unlocated")
        take(match + " and year is null", scale, reason="undated")
    for y in range(2002, 2026):
        rows = db.sql(f"""SELECT id,'world',cc,lon,lat,ha,year,dates FROM '{gis}/globfire-{y}.parquet'
             QUALIFY row_number() over(partition by dates>=2 order by hash(id,{seed}),id)<={scale + 1} OR row_number() over(order by abs(lon) desc,id)=1 OR row_number() over(order by ha desc,id)=1""").fetchall()
        add(sorted(rows), "annual")
    return list(chosen.values())


first = sample(3857461, set(), 5)
second = sample(7324673, {r["id"] for r in first}, 1)
for name, rows, minimum in [("survey", first, 1000), ("reserved", second, 200)]:
    assert len(rows) >= minimum
    (out / f"{name}.json").write_text(
        json.dumps(rows, ensure_ascii=False, allow_nan=False)
    )
    print(name, len(rows))
