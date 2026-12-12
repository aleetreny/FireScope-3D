"""Report same-cell, same-day FIRMS coincidences for every competing MODIS date."""

import argparse
import json
from pathlib import Path
from zipfile import ZipFile

import duckdb

from .acquire import OUT, ROOT, digest

INDEX = ROOT / "data/processed/chronicle/index.json"
PUBLIC = ROOT / "data/processed/modis-audit"


def classify(con):
    con.execute("""
        CREATE TEMP TABLE classified AS
        WITH counts AS (
            SELECT *,
               count(*) OVER cell AS candidate_count,
               count(*) FILTER(WHERE same_day>0) OVER cell AS dates_with_heat,
               count(*) FILTER(WHERE viirs_nh>0) OVER cell AS dates_with_viirs_nh
            FROM observations
            WINDOW cell AS (PARTITION BY start_year,event,ordinal)
        )
        SELECT *,
            CASE WHEN dates_with_viirs_nh=0 THEN 'none'
                 WHEN dates_with_viirs_nh>1 THEN 'multiple_dates'
                 ELSE 'one_date' END AS viirs_support
        FROM counts
    """)


def run(heat, review, output):
    output.mkdir(exist_ok=True, parents=True)
    frozen = json.loads(INDEX.read_bytes())
    with ZipFile(review) as z:
        (output / "input.csv").write_bytes(z.read("date-review.csv"))
    with duckdb.connect(config=dict(threads=4)) as db:
        db.execute(
            """CREATE TEMP TABLE candidates AS
              SELECT year::INTEGER AS start_year,event::UINTEGER AS event,ordinal::UINTEGER AS ordinal,
                grid_key::UINTEGER AS grid_key,candidate_date::DATE AS candidate_date,
                uncertainty_days::UTINYINT AS uncertainty_days,qa::UTINYINT AS qa
              FROM read_csv(?,all_varchar=true) WHERE v2='conflict'""",
            [str(output / "input.csv")],
        )
        for i, year in enumerate(frozen["years"]):
            y = year["year"]
            file = heat / f"{y}.parquet"
            if digest(file) != year["heat"]["sha256"]:
                raise ValueError(file)
            prefix = "CREATE TEMP TABLE observations AS " if i == 0 else "INSERT INTO observations "
            db.execute(
                prefix
                + f"""
                WITH selected AS (SELECT * FROM candidates WHERE start_year={int(y)}),
                nearby AS (
                    SELECT event,acquired_utc::DATE AS utc_day,acquired_utc,satellite,instrument,
                           confidence,frp,
                           CAST(86400*(21600+floor(240*lat))+(43200+floor(240*lon*cos(radians(lat)))) AS UINTEGER) AS grid_key
                    FROM read_parquet(?) SEMI JOIN selected USING (event)
                )
                SELECT c.*,
                       count(n.acquired_utc)::INTEGER AS same_day,
                       count(*) FILTER(WHERE n.instrument='MODIS')::INTEGER AS modis,
                       count(*) FILTER(WHERE n.instrument='VIIRS')::INTEGER AS viirs,
                       count(*) FILTER(WHERE n.instrument='VIIRS' AND n.confidence IN ('n','h'))::INTEGER AS viirs_nh,
                       count(DISTINCT n.satellite)::INTEGER AS platforms,
                       min(n.acquired_utc) AS first_utc,max(n.acquired_utc) AS last_utc,
                       max(n.frp) FILTER(n.frp>=0) AS peak_pixel_mw
                FROM selected c LEFT JOIN nearby n ON n.event=c.event AND n.grid_key=c.grid_key AND n.utc_day=c.candidate_date
                GROUP BY ALL""",
                [str(file)],
            )
        classify(db)
        summary = (
            db.execute("""SELECT count(*) AS alternatives,
             count(DISTINCT (start_year,event,ordinal)) AS cells,
             count(DISTINCT (start_year,event)) AS events,
             count(DISTINCT (start_year,event,ordinal)) FILTER(dates_with_heat=1) AS one_with_heat,
             count(DISTINCT (start_year,event,ordinal)) FILTER(dates_with_heat>1) AS several_with_heat,
             count(DISTINCT (start_year,event,ordinal)) FILTER(viirs_support='one_date') AS one_with_viirs_nh,
             count(DISTINCT (start_year,event,ordinal)) FILTER(viirs_support='multiple_dates') AS several_with_viirs_nh,
             count(DISTINCT (start_year,event,ordinal)) FILTER(viirs_support='none') AS none_with_viirs_nh,
             count(*) FILTER(WHERE candidate_count<2 OR modis+viirs<>same_day OR viirs_nh>viirs OR dates_with_viirs_nh>dates_with_heat OR viirs_nh IS NULL) AS bad,
             count(DISTINCT (start_year,event,ordinal,candidate_date)) AS distinct_rows
             FROM classified""")
            .fetchdf()
            .to_dict("records")[0]
        )
        if (
            summary["bad"]
            or summary["alternatives"] != 218684
            or summary["distinct_rows"] != 218684
            or summary["cells"] != 109339
        ):
            raise ValueError(summary)
        dest = output / "candidate-evidence.parquet"
        db.execute(
            """COPY (SELECT * FROM classified ORDER BY start_year,event,ordinal,candidate_date) TO ?
                      (FORMAT parquet, COMPRESSION zstd)""",
            [str(dest)],
        )
        summary.update(sha256=digest(dest), reviewSHA256=digest(review))
        (PUBLIC / "candidate-evidence.json").write_text(json.dumps(summary, indent=2) + "\n")
        print(summary, flush=True)


if __name__ == "__main__":
    opt = argparse.ArgumentParser()
    opt.add_argument("--heat", type=Path, default=OUT / "heat")
    opt.add_argument("--review", type=Path, default=OUT / "native/date-review.zip")
    opt.add_argument("--output", type=Path, default=OUT / "candidate-evidence")
    a = opt.parse_args()
    run(a.heat, a.review, a.output)
