"""Compact library thumbnails and elapsed-time area traces from dated polygons."""
from base64 import b64encode
from datetime import datetime
import json
from io import BytesIO

import numpy as np
from PIL import Image
import shapely as sh

from .enrich import BASE, OUT, dump

RAMP = [[92,26,16],[168,50,27],[210,64,42],[234,122,44],[242,179,61]]


def profile(steps, box):
    w,s,e,n = box
    x,y = np.meshgrid(np.linspace(w,e,96),np.linspace(n,s,96))
    time = [datetime.fromisoformat(step["time"]) for step in steps]
    hours = [(t-time[0]).total_seconds()/3600 for t in time]
    first = np.full(x.shape,-1)
    for i, step in enumerate(steps):
        poly = sh.build_area(sh.MultiLineString(step["rings"]))
        inside = sh.contains_xy(poly,x,y)
        first[(first<0) & inside] = i
    # The final observation defines the thumbnail's footprint. Revisions can shrink it.
    pixel = np.full((96,96,3),[27,48,57],dtype=np.uint8)
    for i,h in enumerate(hours):
        pos = 4*h/hours[-1] if hours[-1] else 3
        pixel[(first==i)&inside] = [round(np.interp(pos, range(5), channel)) for channel in zip(*RAMP)]
    buf = BytesIO()
    Image.fromarray(pixel).save(buf,format="PNG",optimize=True)
    return {"png":b64encode(buf.getvalue()).decode(),
            "trend":[[round(h,4), round(r["ha"],2)] for h,r in zip(hours,steps)]}


def main():
    result = {}
    for row in json.loads((BASE/"index.json").read_bytes()):
        steps = json.loads((BASE/row["file"]).read_bytes())["steps"]
        box = json.loads((OUT/(row["id"]+".json")).read_bytes())["bbox"]
        result[row["id"]] = profile(steps,box)
    dump(OUT/"profiles.json",result)


if __name__ == "__main__":
    main()
