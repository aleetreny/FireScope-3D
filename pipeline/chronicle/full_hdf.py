"""Validate all layers of a complete original MODIS HDF against the range reader."""

from hashlib import sha256
from pathlib import Path

import numpy as np
from pyhdf.SD import SD

if __package__:
    from .hdf_layout import fields, segments
else:
    from hdf_layout import fields, segments


def verify(data, expected, filename):
    name, size, prefix_length, prefix_hash = expected
    if len(data) != size:
        raise ValueError("size mismatch " + name)
    needed, parts = segments(data)
    digest = sha256(data[:needed]).hexdigest()
    if not parts or (prefix_hash and (prefix_hash != digest or needed != prefix_length)):
        raise ValueError("prefix mismatch " + name)
    Path(filename).write_bytes(data)
    h = SD(str(filename))
    try:
        for i, (layer, decoded) in enumerate(
            zip(("Burn Date", "Burn Date Uncertainty", "QA"), fields(data), strict=True)
        ):
            field = h.select(layer)
            official = field.get()
            field.endaccess()
            if official.shape != (2400, 2400) or not np.array_equal(official.ravel(), decoded):
                raise ValueError("decoding mismatch " + layer + " " + name)
            if i == 0:
                burned = official > 0
                count = int(burned.sum())
            if i == 1:
                histogram = np.bincount(official[burned]).tolist()
            if i == 2:
                qa = official[burned]
                relabeled = int(np.count_nonzero(qa & 8))
                short = int(np.count_nonzero(qa & 4))
                invalid = int(np.count_nonzero((qa & 3) != 3))
        for layer in ["First Day", "Last Day"]:
            field = h.select(layer)
            if field.get().shape != (2400, 2400):
                raise ValueError("dimensions " + layer + " " + name)
            field.endaccess()
    finally:
        h.end()
    return dict(
        name=name,
        bytes=len(data),
        sha256=sha256(data).hexdigest(),
        prefixBytes=needed,
        prefixSHA256=digest,
        eventSource=bool(prefix_hash),
        burned=count,
        uncertainty=histogram,
        relabeled=relabeled,
        shortened=short,
        invalidQA=invalid,
    )
