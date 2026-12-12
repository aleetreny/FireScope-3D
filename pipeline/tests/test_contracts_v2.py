"""The web client and producers must agree on wire keys, optionality and ordered enums."""
import re
from pathlib import Path
from typing import NotRequired, get_origin, get_type_hints

from pipeline import contracts_v2 as wire


def test_shared_contract():
    src = (Path(__file__).parents[2] / "frontend/src/contracts/atlasV2.ts").read_text()
    assert f"export const ATLAS_VERSION = '{wire.ATLAS_VERSION}'" in src
    for name in ("SECTIONS", "CHANGE_CLASSES"):
        body = src.split(f"export const {name} = [", 1)[1].split("]", 1)[0]
        assert tuple(re.findall("'([a-z_]+)'", body)) == getattr(wire, name)

    for name in ("SourceRef", "Fact", "Section", "EntityLink", "Dossier", "Delivery", "Analog",
                 "ForecastScore", "Flight", "Answer", "Asset", "AssetManifest"):
        body = src.split("export interface " + name + " {", 1)[1].split("\n}", 1)[0]
        fields = get_type_hints(getattr(wire, name), include_extras=True)
        ts = {key: bool(marker) for key, marker in re.findall(r"^  (\w+)(\??):", body, re.M)}
        assert ts == {key: get_origin(t) is NotRequired for key, t in fields.items()}, name
