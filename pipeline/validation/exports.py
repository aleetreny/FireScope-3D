"""Check real browser downloads with independent GIS, PDF and media decoders."""

import csv
import json
import os
import subprocess
from datetime import datetime
from pathlib import Path

import cv2
import numpy as np
import pyarrow.parquet as pq
import pyogrio
import rasterio
import shapely
from PIL import Image

field = Path(os.environ["QA_OUT"]) / "field"
staged = Path(os.environ.get("ATLAS_DATA", "data/cache/staged"))
stem = "pt-081-40"


def table(filename):
    with (field / filename).open(encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def geometry():
    features = json.loads((field / (stem + ".geojson")).read_text())["features"]
    assert len(features) == 4
    types = ["reference", "outline", "note", "import"]
    shapes = [shapely.geometry.shape(f["geometry"]) for f in features]
    assert all(g.is_valid and not g.is_empty for g in shapes)
    assert [f["properties"]["kind"] for f in features] == types
    assert len(json.loads((field / "public.geojson").read_text())["features"]) == 2
    parquet = pq.read_table(field / (stem + ".parquet"))
    assert json.loads(parquet.schema.metadata[b"geo"])["primary_column"] == "geometry"
    assert parquet.column("kind").to_pylist() == types
    assert parquet.column("case_id").to_pylist() == ["pt-081"] * 4
    meta, _, wkb, cols = pyogrio.raw.read(field / (stem + ".gpkg"))
    fields = dict(zip(meta["fields"], cols, strict=True))
    assert meta["crs"] == "EPSG:4326"
    assert fields["kind"].tolist() == types
    for content in (wkb, parquet["geometry"].to_pylist()):
        for g, raw in zip(shapes, content, strict=True):
            assert shapely.from_wkb(raw).equals_exact(g, 1e-10)
    rows = table(stem + ".csv")
    assert len(rows) == 40
    for i, row in enumerate(rows, 1):
        assert int(row["step"]) == i and row["case_id"] == "pt-081"
        assert datetime.fromisoformat(row["time_utc"]) <= datetime.fromisoformat(
            row["as_of_utc"]
        )
    assert parquet["area_ha"][1].as_py() == fields["area_ha"][1] == 23605.0314
    text = subprocess.check_output(
        ["pdftotext", str(field / (stem + ".pdf")), "-"], text=True
    )
    assert all(
        t in text for t in ["23.605,03", "PT-FireSprd", "Covilhã", "2022-08-23 23:00Z"]
    )
    # Wrapping by character split 512 into 5 and 12 on consecutive lines.
    assert "512 × 512" in text
    assert "Aquí solo cuentan" in " ".join(text.split())


def terrain():
    context = staged / "atlas/context"
    source = json.loads((context / "pt-081.json").read_text())
    raw = np.asarray(Image.open(context / "pt-081.png"), dtype=np.int32)
    with rasterio.open(field / (stem + ".tif")) as dem:
        assert dem.crs.to_epsg() == 4326
        assert np.array_equal(dem.read(1), raw[:, :, 0] * 256 + raw[:, :, 1] - 32768)
        w, s, e, n = source["bbox"]
        np.testing.assert_allclose(dem.xy(0, 0), [w, n], atol=1e-8)
        np.testing.assert_allclose(
            dem.xy(dem.height - 1, dem.width - 1), [e, s], atol=1e-8
        )
    for name in ("mobile", "partial", "profile", "map-a", "map-b"):
        rows = table(name + ".csv")
        assert len(rows) > 10
        assert np.all(np.diff([float(r["distance_m"]) for r in rows]) > 0)
        for r in rows:
            assert r["id"] == "pt-081"
            if r["first_mapped_utc"]:
                assert datetime.fromisoformat(
                    r["first_mapped_utc"]
                ) <= datetime.fromisoformat(r["as_of_utc"])
            if name.startswith("map-"):
                assert (
                    r["dem"] == "MapLibre DEM"
                    and abs(float(r["elevation_m"]) - 148) < 0.05
                )
    assert table("map-a.csv") == table("map-b.csv")


def recording():
    reader = cv2.VideoCapture(str(field / "pt-081.webm"))
    try:
        frames = 0
        while True:
            ok, frame = reader.read()
            if not ok:
                break
            assert frame.size and frame.max() > frame.min()
            frames += 1
        assert frames >= 2
    finally:
        reader.release()
    print("Export round trip OK", frames, "frames")


if __name__ == "__main__":
    geometry()
    terrain()
    recording()
