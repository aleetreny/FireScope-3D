"""Public wire contract for Fireline Atlas v2. See frontend/src/contracts/atlasV2.ts.

Strings for instants use ISO 8601 UTC. Bare dates retain source precision.
Unknown or undistributed values must never be recoded as zero.
"""
from __future__ import annotations

from typing import Literal, NotRequired, TypedDict

ATLAS_VERSION = "fireline/2"
SECTIONS = (
    "identity", "timeline", "geometry", "terrain", "weather", "vegetation", "behaviour",
    "thermal", "impact", "exposure", "response", "recovery", "documents", "quality",
)
CHANGE_CLASSES = (
    "outside_both", "new_support_clear", "new_support_burn", "lost_support_clear",
    "still_clear", "clear_to_burn", "lost_support_burn", "burn_to_clear", "still_burn",
)
Availability = Literal["available", "partial", "unavailable", "not_applicable"]
Clock = Literal["capture", "delivery"]


class SourceRef(TypedDict):
    id: str
    title: str
    url: str
    version: NotRequired[str]
    license: NotRequired[str]
    sha256: NotRequired[str]
    acquiredAt: NotRequired[str]
    availableAt: NotRequired[str]


class Fact(TypedDict):
    key: str
    value: int | float | str | bool | None
    source: str
    kind: Literal["reported", "derived", "estimated", "simulated"]
    unit: NotRequired[str]
    time: NotRequired[str]
    uncertainty: NotRequired[str]


class Section(TypedDict):
    status: Availability
    facts: list[Fact]
    reason: NotRequired[str]


class EntityLink(TypedDict):
    id: str
    source: str
    relation: Literal["same_id", "candidate", "part", "conflict"]
    basis: str
    iou: NotRequired[float]


class Dossier(TypedDict):
    schema: Literal["fireline/2"]
    id: str
    sections: dict[str, Section]
    sources: list[SourceRef]
    links: list[EntityLink]


class Delivery(TypedDict):
    aoi: str
    product: str
    previous: str | None
    acquiredStart: str
    acquiredEnd: str
    delivered: str
    source: str
    changes: dict[str, int] | None
    raster: NotRequired[str]


class Analog(TypedDict):
    id: str
    distance: float
    features: dict[str, float | None]
    hours: float | None
    sources: list[str]


class ForecastScore(TypedDict):
    model: str
    horizonHours: int
    split: Literal["train", "calibration", "test", "prospective"]
    episodes: int
    domain: Literal["common", "growth"]
    brier: float | None
    coverage: float | None
    nominal: float | None
    issuedAt: NotRequired[str]
    sha256: NotRequired[str]


class Flight(TypedDict):
    id: str
    incident: str
    source: str
    camera: str
    split: Literal["train", "calibration", "test", "unlabelled"]
    frames: int
    iou: float | None


class Point(TypedDict):
    time: str
    value: float | None


class Answer(TypedDict):
    text: str
    formula: str
    sources: list[SourceRef]
    uncertainty: str
    points: list[Point]
    href: str
    unit: NotRequired[str]


class Asset(TypedDict):
    path: str
    url: str
    format: Literal["pmtiles", "geoparquet", "cog", "json", "binary", "media", "wasm"]
    bytes: int
    sha256: str
    range: bool
    release: NotRequired[str]


class AssetManifest(TypedDict):
    schema: Literal["fireline/2"]
    assets: list[Asset]

# Runtime interpretation of an edition, independent from the 14 archival sections.
RecordMode = Literal["unlocated", "point", "perimeter", "sequence"]
SequenceKind = Literal["day", "hour", "map", "video"]
EvidenceOrigin = Literal["unknown", "not_applicable", "absent", "zero", "available"]
Transfer = Literal["idle", "pending", "partial", "error", "available"]


def evidence(origin: EvidenceOrigin, transfer: Transfer, visible: bool = False) -> dict:
    status = origin
    if origin not in ("absent", "not_applicable") and transfer != "idle":
        status = "zero" if transfer == "available" and origin == "zero" else transfer
    return {"origin": origin, "transfer": transfer, "status": status,
                "visible": visible and status in ("available", "partial", "zero")}


def capabilities(*, lon, lat, collection, steps, burnDays=None, videoFrames=False, issues=()):
    """Expected presentation given published evidence and recoverable gaps."""
    native = collection == "world"
    count = (burnDays or 0) if native else steps
    incomplete = bool(set(issues).intersection({"outline", "days"}))
    result = {"incomplete": incomplete, "count": count}
    if lon is None or lat is None or not (-180 <= lon <= 180 and -90 <= lat <= 90):
        return dict(result, mode="unlocated", count=0)
    if count > 1:
        seq = "day" if native else "hour" if collection == "gofer" else "video" if videoFrames else "map"
        return dict(result, mode="sequence", sequence=seq)
    return dict(result, mode="perimeter" if native or steps or incomplete else "point")
