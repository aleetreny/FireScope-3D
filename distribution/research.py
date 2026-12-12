"""Build hash-pinned, reproducible ZIP parts for the optional full offline export."""

import argparse
import json
import re
from hashlib import file_digest
from pathlib import Path
from shutil import copyfileobj
from zipfile import ZIP_STORED, ZipFile, ZipInfo

from infra.release import files

LIMIT = 384 * 1024**2


def package(root: Path, folders: list[str], destination: Path, tag: str):
    if not re.fullmatch(r"[a-z0-9.-]+", tag):
        raise ValueError(tag)
    destination.mkdir(parents=True, exist_ok=True)
    result = []
    for folder in sorted(set(folders)):
        if not re.fullmatch(r"[a-z0-9-]+", folder):
            raise ValueError(folder)
        pending = list(reversed(list(files(root / folder))))
        if not pending:
            raise ValueError(f"No data in {folder}")
        while pending:
            output = destination / "partial.zip"
            with ZipFile(output, "w", ZIP_STORED) as archive:
                while pending:
                    name, file = pending[-1]
                    if file.stat().st_size > LIMIT:
                        raise ValueError(name)
                    if (
                        archive.filelist
                        and archive.start_dir + file.stat().st_size > LIMIT
                    ):
                        break
                    pending.pop()
                    item = ZipInfo(folder + "/" + name)
                    item.create_system = 3
                    item.external_attr = 0o100644 << 16
                    with file.open("rb") as reader, archive.open(item, "w") as writer:
                        copyfileobj(reader, writer, 1024**2)
            with output.open("rb") as reader:
                digest = file_digest(reader, "sha256").hexdigest()
            name = f"{folder}-{digest[:16]}.zip"
            result.append(
                {"file": name, "sha256": digest, "bytes": output.stat().st_size}
            )
            output.replace(destination / name)
    spec = {"tag": tag, "assets": result}
    (destination / "research.json").write_text(json.dumps(spec, indent=2) + "\n")
    print(tag, len(result), sum(p["bytes"] for p in result))
    return spec


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("destination", type=Path)
    parser.add_argument("tag")
    parser.add_argument("folders", nargs="+")
    args = parser.parse_args()
    package(args.root, args.folders, args.destination, args.tag)
