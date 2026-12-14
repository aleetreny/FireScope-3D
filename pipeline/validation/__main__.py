"""Repeatable release gates. Run as a module from the checkout, with the GIS environment."""

import argparse
import json
import os
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Lock

root = Path(__file__).resolve().parents[2]
fe = root / "frontend"
cache = root / "data/cache"
data = Path(os.getenv("ATLAS_DATA", cache / "staged")).resolve()
args = argparse.ArgumentParser(description=__doc__)
args.add_argument(
    "profile",
    choices=["quick", "full", "live", "edition", "browser", "journeys", "units"],
)
profile = args.parse_args().profile
out = Path(os.getenv("QA_OUT", cache / "consolidacion" / profile)).resolve()
bundle = out / "client" if os.getenv("QA_ISOLATED") == "1" else fe / "dist"
out.mkdir(parents=True, exist_ok=True)
logs = out / "checks"
logs.mkdir(exist_ok=True)
pin = json.loads((root / "infra/data-base.json").read_text())
rev = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
env = {
    **os.environ,
    "QA_OUT": str(out),
    "PYTHON": sys.executable,
    "GITHUB_SHA": rev,
    "PATH": str(Path(sys.executable).parent) + os.pathsep + os.environ["PATH"],
    "ATLAS_DATA": str(data),
    "ATLAS_DIST": str(bundle),
    "FIRELINE_DIST": str(data),
    "EXPANDED_DIR": str(data / "atlas/v2/expanded"),
    "EVIDENCE_ATLAS": str(data / "atlas"),
    "ATLAS_OFFLINE": "1",
    "ATLAS_REDUCED_MOTION": "1",
    "VITE_DATA_BASE": pin["base"],
    "CI": "true",
    "EVIDENCE_LIVE": "0",
    "SEASONAL_LIVE": "0",
    "SCENE_SEARCH_OFFLINE": "1",
}
for key in [
    "QA_LIMIT",
    "QA_IDS",
    "QA_SET",
    "QA_WIDTHS",
    "QA_VIEWS",
    "BUILD",
    "ATLAS_BRIEF_ONLY",
    "QA_CONTEXT_ONLY",
    "BASELINE",
    "MOTION",
    "FIELD_URL",
    "ATLAS_URL",
    "ATLAS_OVERRIDE",
    "ATLAS_SOFTWARE_GL",
    "QA_TAG",
    "QA_BATCH",
    "QA_RUNS",
    "QA_DIR",
]:
    env.pop(key, None)
results = {
    "commit": rev,
    "edition": pin,
    "profile": profile,
    "checks": {},
    "complete": False,
}
record = out / (profile + "-checks.json")


lock = Lock()


def log():
    record.write_text(json.dumps(results, indent=2))


def run(label, *cmd, cwd=root, **params):
    start = time.monotonic()
    print("checking", label, flush=True)
    # Only Chrome scripts using top-level await. Node test runners manage their
    # own deferred callbacks and must control process lifetime themselves.
    if cmd[0] == "node" and (
        (
            Path(cmd[1]).parent.name == "qa"
            and label not in {"anchors", "cache", "parity", "global-edition"}
        )
        or label in {"field", "vision-ui", "archive-flows-test"}
        or label.startswith(("provider", "transport"))
    ):
        cmd = ("node", fe / "scripts/qa/chrome-run.mjs", *cmd[1:])
    path = logs / (label + ".log")
    with path.open("w") as stream:
        job = subprocess.run(
            cmd,
            check=False,
            cwd=cwd,
            env={**env, **params},
            stdout=stream,
            stderr=subprocess.STDOUT,
        )
    duration = round(time.monotonic() - start, 1)
    with lock:
        results["checks"][label] = {"status": job.returncode, "seconds": duration}
        log()
    if job.returncode:
        print(path.read_text(errors="replace")[-1900:], flush=True)
        raise SystemExit(f"{label} failed. See {path}")
    print(f"ok {label} ({duration}s)", flush=True)


def qa(*names, **params):
    for name in names:
        run(name, "node", fe / "scripts/qa" / (name + ".mjs"), **params)


def frontend(label, **params):
    run(label, "node", "scripts/" + label + ".mjs", cwd=fe, **params)


def check_edition():
    qa("global-edition")
    for name in ("world", "regional", "catalogue", "dossiers"):
        run(name, sys.executable, "-m", "pipeline.validation." + name)


def screen():
    qa(
        "layout",
        "interaction",
        "navigation",
        "playback",
        "reading",
        "clarity",
        "tool-language",
        "access",
        "context",
        "offline-cover",
        "dossier",
        "interrupt",
        "catalogue-failures",
        "signed-change",
        "calendar",
        "thermal",
    )
    for check in ("ortho-verify", "phone-tools", "product-terrain", "product-survey", "product-workspace", "product-reading", "product-trace"):
        destination = out / check
        destination.mkdir(exist_ok=True)
        qa(check, QA_OUT=str(destination), SURVEY_LIVE="0", LIVE="0")
    for name in ("survey", "reserved"):
        run(name, "node", fe / "scripts/qa/survey.mjs", QA_SET=name, QA_JOBS="3")


def journeys():
    qa("specialist", "replay-language", "service-worker")
    with tempfile.TemporaryDirectory(dir=out) as temp:
        for parent in (bundle, data):
            for target in parent.iterdir():
                (Path(temp) / target.name).symlink_to(target)
        for test in ("atlas-test", "archive-flows-test"):
            frontend(test, ATLAS_DIST=temp, ATLAS_SOFTWARE_GL="1")
    run(
        "replays",
        "node",
        "scripts/replay-controls-test.mjs",
        bundle,
        out / "replays",
        cwd=fe,
    )
    run(
        "field",
        "node",
        "src/modules/proTools/browser.test.mjs",
        cwd=fe,
        FIELD_IMAGES="1",
    )
    run("vision-ui", "node", "src/modules/vision/verify-ui.mjs", cwd=fe)
    run("exports", sys.executable, "-m", "pipeline.validation.exports")
    frontend("seasonal-test")
    frontend("evidence-browser-test")
    orthos(False)
    qa("benchmark")


def orthos(live):
    for device in ("0", "1"):
        name = ("provider" if live else "transport") + device
        run(
            name,
            "node",
            "scripts/ortho-loading.mjs",
            cwd=fe,
            ORTHO_DIST=str(bundle),
            PHONE=device,
            REGION="FR,ES,PT,US,IT" if live else "FR",
            MODE="live"
            if live
            else "adjacent,recover,dem,stall,partial,both,down,move,slow",
            ORTHO_OUT=str(out / name),
        )


def smoke():
    run("ruff", "ruff", "check", "pipeline/validation", "pipeline/contracts_v2.py")
    run("lint", "npm", "run", "lint", "--", "--max-warnings=0", cwd=fe)
    run("compile", "npm", "run", "build", cwd=fe)
    run("mirror", "node", "infra/check-mirror.mjs", bundle)
    qa("cache", "anchors", "parity")
    frontend("terrain-transport-test")
    qa("recovery", "first-paint")


def units():
    run("pipeline", sys.executable, "-m", "pytest", "-q", "pipeline/tests")
    run(
        "modules",
        "node",
        "--test",
        fe / "src/modules/survey/editor/core.test.mjs",
        fe / "src/atlas/map/ortho.test.mjs",
        fe / "src/atlas/map/mosaic.test.mjs",
        *sorted(
            f
            for f in (fe / "src/modules").glob("*/*.test.mjs")
            if f.name not in ["browser.test.mjs", "panels.test.mjs"]
        ),
        cwd=fe,
    )
    for name in (
        "expanded-worker-test",
        "expanded-test",
        "evidence-test",
        "scene-search-test",
        "effis-lookup-test",
        "globfire-lookup-test",
    ):
        frontend(name)


def main():
    if not __debug__:
        raise RuntimeError("Assertions required")
    log()
    if profile in ("quick", "full"):
        smoke()
    if profile in ("full", "browser", "edition"):
        run("sample", sys.executable, "-m", "pipeline.validation.sample")
    if profile == "full":
        # One read-only pass over the entire edition alongside the browser sample.
        # Finish the disk-intensive checks before timing the interactive flows.
        with ThreadPoolExecutor(max_workers=1) as pool:
            data_pass = pool.submit(check_edition)
            unit_pass = pool.submit(units)
            screen()
            data_pass.result()
            unit_pass.result()
        journeys()
    if profile == "edition":
        check_edition()
    if profile == "units":
        units()
    if profile == "browser":
        screen()
        journeys()
    if profile == "journeys":
        journeys()
    if profile == "live":
        orthos(True)
        qa("specialist-live")
    results["complete"] = True
    log()


if __name__ == "__main__":
    main()
