"""Observed area quartiles per register, country and register year, without pooling events."""

import hashlib
import json
from pathlib import Path

MIN_RECORDS = 30


def summarize(connection, relation):
    """Discrete, inclusive quantiles retain observed values and ties."""
    return connection.sql(f"""
        SELECT source, cc, year, count(*), quantile_disc(ha, [0.25,0.5,0.75])
        FROM ({relation})
        WHERE regexp_full_match(cc, '[A-Z]{{2}}') AND cc <> 'ZZ' AND year IS NOT NULL
          AND isfinite(ha) AND ha>0
          AND (source NOT IN ('au', 'ca') OR start IS DISTINCT FROM '1899-12-30')
        GROUP BY source, cc, year
        ORDER BY source, cc, year
    """).fetchall()


def build(root):
    import duckdb

    con = duckdb.connect(config={"threads": 4})
    result = {}
    try:
        files = [root / f"globfire-{year}.parquet" for year in range(2002, 2026)]
        for path in [root / "index.parquet", *files]:
            con.read_parquet(str(path)).create_view("archive", replace=True)
            source = "'globfire'" if path in files else "source"
            rows = summarize(
                con, f"SELECT {source} AS source, cc, year, start, ha FROM archive"
            )
            for register, country, year, count, quartiles in rows:
                key = f"{register}/{country}/{year}"
                if key in result:
                    raise ValueError("Repeated stratum " + key)
                result[key] = (
                    [count]
                    if count < MIN_RECORDS
                    else [count, *(int(q) if int(q) == q else q for q in quartiles)]
                )
    finally:
        con.close()
    return result


if __name__ == "__main__":
    table = build(Path("data/cache/v2/gis"))
    output = Path("frontend/src/modules/dossier/area-reference.json")
    payload = (json.dumps(table, separators=(",", ":"), sort_keys=True) + "\n").encode()
    output.write_bytes(payload)
    eligible = [r[0] for r in table.values() if len(r) > 1]
    print(len(eligible), "cohorts", sum(eligible), "records")
    print(len(payload), "bytes", hashlib.sha256(payload).hexdigest())
