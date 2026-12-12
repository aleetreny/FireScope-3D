"""Retain every eligible alternate on conflict cells and review all changed v1 dates."""

import calendar
import csv
from collections import defaultdict
from concurrent.futures import ProcessPoolExecutor
from datetime import date, timedelta
from io import StringIO
from zipfile import ZipFile

import numpy as np

from .codec import date_grid
from .grid import GRID, YEARS, registry
from .native import RESULT, tile
from .native_series import raster
from .publish import member
from .timeline import SERIES


def examine(year):
    rows = registry(year)
    shape, dates = date_grid((RESULT / f"days/{year}.bin").read_bytes(), len(rows))
    old = np.load(SERIES / f"{year}.npy")
    ix = np.flatnonzero(
        (dates >= 254) | ((old < 254) & (dates != old)) | ((old == 254) & (dates < 254))
    )
    grid = np.fromfile(GRID / f"{year}.keys", dtype="<u4")[ix]
    tiles, pixels = tile(grid)
    ends = shape.cumsum()
    event = ends.searchsorted(ix, side="right")
    ordinal = ix - (ends[event] - shape[event])
    start = rows["start"][event]
    end = rows["end"][event]
    base = date(year, 1, 1)
    choices = defaultdict(list)
    for tid in np.unique(tiles):
        indices = np.flatnonzero(tiles == tid)
        t = f"h{tid % 36:02d}v{tid // 36:02d}"
        for j in range(24):
            y, m = year + j // 12, j % 12 + 1
            offset = (date(y, m, 1) - base).days
            if offset > end[indices].max():
                break
            k = indices[
                (start[indices] < offset + calendar.monthrange(y, m)[1]) & (end[indices] >= offset)
            ]
            if not len(k):
                continue
            d, u, q = (v[pixels[k]] for v in raster(y, m, t))
            time = d + (date(y, 1, 1) - base).days - 1
            for z in np.flatnonzero((d > 0) & (time >= start[k]) & (time <= end[k])):
                choices[k[z]].append(
                    ((base + timedelta(days=int(time[z]))).isoformat(), int(u[z]), int(q[z]))
                )
    buffer = StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    for j, i in enumerate(ix):
        candidates = choices[j]
        if (
            (dates[i] == 254 and len(candidates) < 2)
            or (dates[i] < 254 and len(candidates) != 1)
            or (dates[i] == 255 and candidates)
        ):
            raise ValueError((year, i))

        def render(code):
            return (
                ("conflict" if code == 254 else "unresolved")
                if code >= 254
                else (base + timedelta(days=int(start[j]) + int(code))).isoformat()
            )

        if dates[i] < 254 and render(dates[i]) != candidates[0][0]:
            raise ValueError((year, i))
        for candidate in candidates or [(None, None, None)]:
            writer.writerow(
                (
                    year,
                    rows["id"][event[j]],
                    ordinal[j],
                    grid[j],
                    render(old[i]),
                    render(dates[i]),
                    *candidate,
                )
            )
    print(year, len(ix), flush=True)
    return buffer.getvalue()


def main():
    header = "year,event,ordinal,grid_key,v1,v2,candidate_date,uncertainty_days,qa\n"
    with ProcessPoolExecutor(max_workers=3) as pool:
        text = header + "".join(pool.map(examine, YEARS))
    with ZipFile(RESULT / "date-review.zip", "w") as z:
        member(z, "date-review.csv", text.encode(), True)
    print("Alternatives and changes", len(text.splitlines()) - 1)


if __name__ == "__main__":
    main()
