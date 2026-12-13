"""Reproducible display geometry for the Spanish and European archives."""
from math import sqrt
import json
import shapely as sh
from pyproj import Transformer

TO_WGS = Transformer.from_crs(3035, 4326, always_xy=True).transform
TO_METRES = Transformer.from_crs(4326, 3035, always_xy=True).transform


def display(geom, precision=6):
    # Tolerance in metres. Retry at higher resolution if net area changes by >2%.
    tolerance = min(95, sqrt(geom.area) * .012)
    for scale in (1, .5, .25, .125, 0):
        simple = geom.simplify(tolerance * scale, preserve_topology=True)
        wgs = sh.transform(simple, TO_WGS, interleaved=False)
        if not wgs.is_valid:
            if precision == 6:
                continue
            wgs = wgs.buffer(0)
        wgs = sh.set_precision(wgs, 10.0**-precision)
        back = sh.transform(wgs, TO_METRES, interleaved=False)
        error = abs(back.area / geom.area - 1)
        if wgs.is_valid and error <= .02:
            parts = sorted(sh.get_parts(sh.orient_polygons(wgs)), key=lambda p: -p.area)
            marker = parts[0].representative_point()
            rings = [sh.get_coordinates(ring).round(precision).tolist()
                     for part in parts for ring in sh.get_rings(part)]
            return marker, rings, error
    raise ValueError(f"Cannot simplify {geom.bounds}")


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, separators=(",", ":")).encode()
