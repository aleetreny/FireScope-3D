"""Shared perimeter simplification and delta encoding for regional records."""
import math

import numpy as np
import shapely as sh


def simplify(src, pin):
    # Keep the components containing the source marker and all four extrema,
    # even when very small relative to a fragmented perimeter.
    parts = sh.get_parts(src)
    areas = sh.area(parts)
    total = areas.sum()
    order = np.argsort(-areas)
    # A percentage alone can drop a whole 13,000 ha component of a large
    # complex. 0.00008 square degrees is under 100 ha even at the equator.
    substantial = np.flatnonzero(areas >= .00008)
    keep = order[:np.searchsorted(areas[order].cumsum(), total * .965) + 1]
    bounds = sh.bounds(parts)
    extreme = [bounds[:, i].argmin() if i < 2 else bounds[:, i].argmax() for i in range(4)]
    dist = sh.distance(parts, pin)
    nearest = dist.argmin()
    chosen = np.unique(np.r_[keep, substantial, extreme, nearest])
    parts = parts[chosen]
    areas = areas[chosen]
    span = max(np.subtract(src.bounds[2:], src.bounds[:2]))
    required = [p for p in (pin, sh.Point(round(pin.x, 6), round(pin.y, 6))) if src.covers(p)]
    for attempt in range(8):
        tol = min(span / 200, math.sqrt(total) / 50) / (2 ** attempt)
        # Keep every polygon produced by Douglas-Peucker, including splits.
        reduced = sh.simplify(parts, np.minimum(tol, np.sqrt(areas) * .2), preserve_topology=False)
        retry = sh.area(reduced) < .8 * areas
        if retry.any():
            reduced[retry] = sh.simplify(parts[retry], np.minimum(tol, np.sqrt(areas[retry]) * .06),
                                         preserve_topology=False)
        idx = np.searchsorted(chosen, nearest)
        if required and not all(reduced[idx].covers(p) for p in required):
            for step in range(1, 9):
                reduced[idx] = parts[idx].simplify(tol / 4 ** step, preserve_topology=False)
                if all(reduced[idx].covers(p) for p in required):
                    break
            else:
                reduced[idx] = parts[idx]
        reduced[sh.is_empty(reduced)] = parts[sh.is_empty(reduced)]
        merged = sh.union_all(reduced)
        for precision in range(5, 13):
            scale = 10 ** precision
            g = sh.set_precision(merged, 1 / scale)
            # Validate exactly the doubles JS will reconstruct from integer deltas.
            g = sh.transform(sh.set_precision(g, 0), lambda xy: np.rint(xy * scale) / scale)
            if g.is_empty or not g.is_valid or not g.area:
                continue
            if abs(g.area / merged.area - 1) > .02:
                continue
            if not all(g.covers(p) for p in required):
                continue
            if max(abs(np.subtract(g.bounds, src.bounds))) > .04:
                if max(abs(np.subtract(merged.bounds, src.bounds))) <= .04:
                    continue
                break
            if g.distance(pin) > dist[nearest] + max(.00002, tol * .1):
                break
            if abs(g.area / total - 1) <= .08:
                return g, scale
            break
    raise ValueError("No valid quantized perimeter")


def encode(g, scale):
    polygons = []
    # Start on a non-shared vertex so the map's first-vertex parity test
    # cannot confuse touching shells or attach a hole to the wrong shell.
    rings = sh.get_rings(sh.get_parts(g))
    shared = set()
    if len(rings) > 1:
        seen = set()
        for r in rings:
            for pt in r.coords[:-1]:
                if pt in seen:
                    shared.add(pt)
                seen.add(pt)
    # A shell can touch another shell at every vertex. In that case bisect
    # one edge exactly on a grid twice as fine, leaving the shape unchanged.
    if shared and any(all(pt in shared for pt in r.coords[:-1]) for r in rings):
        scale *= 2
    for p in sh.get_parts(g):
        rings = []
        for r in sh.get_rings(p):
            coords = sh.get_coordinates(r)[:-1]
            if shared and tuple(coords[0]) in shared:
                start = next((i for i, pt in enumerate(coords) if tuple(pt) not in shared), None)
                if start is None:
                    coords = np.vstack(((coords[0] + coords[-1]) / 2, coords))
                else:
                    coords = np.roll(coords, -start, axis=0)
            xy = np.rint(coords * scale).astype(np.int64)
            xy[1:] -= xy[:-1]
            rings.append(xy.ravel().tolist())
        polygons.append(rings)
    return [scale, polygons]
