"""Official ICNF Portugal WFS source definitions and deterministic snapshot fetcher."""

from __future__ import annotations

import hashlib
import json
import subprocess
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlencode

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
DATA = ROOT / "data"
RAW = DATA / "raw" / "portugal-official"
OUT = DATA / "cache" / "portugal-official"

WFS_ENDPOINT = "https://si.icnf.pt/wfs/areas_ardidas"
WFS_CAPABILITIES_URL = f"{WFS_ENDPOINT}?service=WFS&version=2.0.0&request=GetCapabilities"
WFS_DESCRIBE_URL = f"{WFS_ENDPOINT}?service=WFS&version=2.0.0&request=DescribeFeatureType"
SNIG_DATASET_URL = (
    "https://snig.dgterritorio.gov.pt/rndg/srv/por/csw?"
    "service=CSW&version=2.0.2&request=GetRecordById"
    "&id=35948082-0647-4085-ab4c-5c76d87a07da"
    "&outputSchema=http://www.isotc211.org/2005/gmd&elementSetName=full"
)
SNIG_WFS_URL = (
    "https://snig.dgterritorio.gov.pt/rndg/srv/por/csw?"
    "service=CSW&version=2.0.2&request=GetRecordById"
    "&id=71281789-7b91-487a-9956-90b13a9fa53a"
    "&outputSchema=http://www.isotc211.org/2005/gmd&elementSetName=full"
)
DADOS_GOV_URL = "https://dados.gov.pt/api/1/datasets/653be9ddb318b3ef7b1529db/"

# Reference URLs for evaluated but non-redistributed SGIF sources (documented limits).
ICNF_LEGAL_NOTICE_URL = "https://www.icnf.pt/avisoslegais"
ICNF_SGIF_STATS_URL = "https://www.icnf.pt/florestas/gfr/gfrgestaoinformacao/estatisticas"
ICNF_SGIF_XML_URL = "https://fogos.icnf.pt/localizador/webserviceocorrencias.asp"
DADOS_GOV_CROSSFOREST_URL = "https://dados.gov.pt/api/1/datasets/60cb10e2078190f47a15522d/"


@dataclass(frozen=True)
class LayerSpec:
    type_name: str
    slug: str
    year_start: int
    year_end: int
    has_sgif_fields: bool

    @property
    def raw_filename(self) -> str:
        return f"{self.slug}.geojson"

    @property
    def wfs_url(self) -> str:
        query = urlencode(
            {
                "service": "WFS",
                "version": "2.0.0",
                "request": "GetFeature",
                "typeNames": self.type_name,
                "outputFormat": "application/json",
            }
        )
        return f"{WFS_ENDPOINT}?{query}"


LAYERS: tuple[LayerSpec, ...] = (
    LayerSpec("BDG:ardida_1975_1989", "ardida_1975_1989", 1975, 1989, False),
    LayerSpec("BDG:ardida_1990_1999", "ardida_1990_1999", 1990, 1999, False),
    LayerSpec("BDG:ardida_2000_2008", "ardida_2000_2008", 2000, 2008, False),
    *(
        LayerSpec(f"BDG:ardida_{year}", f"ardida_{year}", year, year, year >= 2014)
        for year in range(2009, 2026)
    ),
)

METADATA_SNAPSHOTS: tuple[tuple[str, str], ...] = (
    ("wfs_capabilities.xml", WFS_CAPABILITIES_URL),
    ("wfs_describe_feature_type.xml", WFS_DESCRIBE_URL),
    ("snig_dataset_iso19115.xml", SNIG_DATASET_URL),
    ("snig_wfs_iso19115.xml", SNIG_WFS_URL),
    ("dados_gov_dataset.json", DADOS_GOV_URL),
)


def sha256_file(path: Path) -> str:
    with path.open("rb") as fh:
        return hashlib.file_digest(fh, "sha256").hexdigest()


def fetch_url(url: str, path: Path, *, max_time: int = 600, refresh: bool = False) -> Path:
    """Download a resource with curl into an atomic temporary file, reusing cache unless refresh=True."""
    if path.exists() and not refresh:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".part")
    try:
        subprocess.run(
            [
                "curl",
                "-fsSL",
                "--retry",
                "3",
                "--retry-delay",
                "2",
                "--max-time",
                str(max_time),
                url,
                "-o",
                str(tmp),
            ],
            check=True,
        )
        tmp.replace(path)
    finally:
        if tmp.exists():
            tmp.unlink()
    return path


def download_all(*, refresh: bool = False) -> dict[str, dict[str, object]]:
    """Fetch metadata snapshots and all 20 WFS layers into RAW, returning file digests."""
    RAW.mkdir(parents=True, exist_ok=True)
    meta_dir = RAW / "metadata"
    layers_dir = RAW / "layers"

    records: dict[str, dict[str, object]] = {"metadata": {}, "layers": {}}

    for filename, url in METADATA_SNAPSHOTS:
        dest = fetch_url(url, meta_dir / filename, max_time=120, refresh=refresh)
        records["metadata"][filename] = {
            "url": url,
            "path": dest.relative_to(RAW).as_posix(),
            "bytes": dest.stat().st_size,
            "sha256": sha256_file(dest),
        }

    for layer in LAYERS:
        dest = fetch_url(layer.wfs_url, layers_dir / layer.raw_filename, max_time=600, refresh=refresh)
        # Validate GeoJSON structure quickly so truncated downloads are caught immediately.
        with dest.open("rb") as fh:
            payload = json.load(fh)
        if payload.get("type") != "FeatureCollection":
            raise ValueError(f"Unexpected GeoJSON root in {dest}: {payload.get('type')!r}")
        count = len(payload.get("features", []))
        total_features = payload.get("totalFeatures")
        if total_features is not None and count != total_features:
            raise ValueError(
                f"Incomplete WFS download for {layer.type_name}: got {count}, totalFeatures={total_features}"
            )
        records["layers"][layer.slug] = {
            "type_name": layer.type_name,
            "url": layer.wfs_url,
            "path": dest.relative_to(RAW).as_posix(),
            "bytes": dest.stat().st_size,
            "sha256": sha256_file(dest),
            "feature_count": count,
            "crs": (payload.get("crs") or {}).get("properties", {}).get("name"),
        }

    (RAW / "download_manifest.json").write_text(
        json.dumps(records, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    return records
