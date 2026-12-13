"""Emit independent cross-language fixtures and verify the archived census."""

import json
from itertools import product
from typing import get_args

from pipeline.contracts_v2 import (
    ATLAS_VERSION,
    SECTIONS,
    EvidenceOrigin,
    Transfer,
    capabilities,
    evidence,
)


def vectors():
    for source, steps, pos, days, issue in product(
        ("europe", "incident", "world", "gofer", "effis", "expanded", "spain"),
        (0, 1, 2, 37),
        ((0, 0), (None, None), (181, -40), (-180, 90)),
        (None, 0, 1, 12),
        ([], ["outline"], ["days"], ["thermal"]),
    ):
        row = {
            "collection": source,
            "lon": pos[0],
            "lat": pos[1],
            "steps": steps,
            "burnDays": days,
            "videoFrames": source == "incident" and steps == 37,
            "issues": issue,
        }
        yield [row, capabilities(**row)]


if __name__ == "__main__":
    print(
        json.dumps(
            {
                "version": ATLAS_VERSION,
                "sections": SECTIONS,
                "modes": list(vectors()),
                "states": [
                    [t, evidence(*t)]
                    for t in product(
                        get_args(EvidenceOrigin), get_args(Transfer), (True, False)
                    )
                ],
            }
        )
    )
