"""Create one independently georeferenced 3-state raster per recorded delivery."""

from collections import defaultdict

from PIL import Image
from pyproj import Transformer

from .common import SITE, digest, dump, read
from .models import GRID, grid


def main():
    dest = SITE / "cems"
    dest.mkdir(parents=True, exist_ok=True)
    products = read(GRID / "inventory.json")["records"]
    groups = defaultdict(list)
    for rec in products:
        if rec["excluded"]:
            continue
        key = rec["id"]
        seen, scar, shape = grid(key, key)
        assert (scar <= seen).all()
        states = seen.astype("uint8") + scar.astype("uint8")
        path = dest / (key + ".png")
        Image.fromarray(states).save(path, optimize=True)
        project = Transformer.from_crs(shape["crs"], "EPSG:4326", always_xy=True)
        lon, lat = project.transform(
            shape["left"] + shape["cols"] * shape["cell"] / 2,
            shape["top"] - shape["rows"] * shape["cell"] / 2,
        )
        groups[rec["group"]].append(
            dict(
                rec,
                lon=round(lon, 6),
                lat=round(lat, 6),
                layout=shape,
                evaluatedCells=int(seen.sum()),
                mappedCells=int(scar.sum()),
                gridSHA256=digest(path),
            )
        )
    entries = []
    for key, values in sorted(groups.items()):
        rows = sorted(values, key=lambda x: (x["delivered"], x["id"]))
        dump(dest / (key + ".json"), rows)
        first = rows[0]
        entries.append(
            dict(
                id=key,
                name=first["name"],
                lon=first["lon"],
                lat=first["lat"],
                code=first["code"],
                countries=first["countries"],
                products=len(rows),
                firstDelivery=first["delivered"],
                lastDelivery=rows[-1]["delivered"],
            )
        )
    dump(dest / "index.json", entries)
    print(
        len({r["code"] for r in entries}),
        len(entries),
        sum(e["products"] for e in entries),
        sum(e["products"] > 1 for e in entries),
    )


if __name__ == "__main__":
    main()
