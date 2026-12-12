"""Deterministic containers for static assets, research inputs and probabilities."""

from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile, ZipInfo

from .common import BASE, CACHE, SITE, digest
from .validate import validate


def bundle(name, folders):
    path = CACHE / (name + ".zip")
    with ZipFile(path.with_suffix(".part"), mode="w", allowZip64=True) as out:
        for prefix, source in folders:
            for f in sorted(source.rglob("*")):
                if not f.is_file() or f.suffix not in {".bin", ".jpg", ".png", ".json", ".npz"}:
                    continue
                key = prefix + f.relative_to(source).as_posix()
                member = ZipInfo(key, date_time=(2026, 12, 12, 0, 0, 0))
                member.external_attr = 0o100644 << 16
                comp = ZIP_STORED if f.suffix in {".jpg", ".png", ".npz"} else ZIP_DEFLATED
                out.writestr(
                    member,
                    f.read_bytes(),
                    compress_type=comp,
                    compresslevel=6 if comp == ZIP_DEFLATED else None,
                )
    path.with_suffix(".part").replace(path)
    print(path.name, path.stat().st_size, digest(path), flush=True)
    return path


def main():
    validate(SITE, BASE)
    out = [
        bundle("lab", [("", SITE)]),
        bundle("evidence", [("evidence/", CACHE / "evidence"), ("issued/", CACHE / "issued")]),
        bundle("spectral", [("spectral/", CACHE / "spectral")]),
    ]
    (CACHE / "SHA256SUMS").write_text("".join(f"{digest(p)}  {p.name}\n" for p in out))


if __name__ == "__main__":
    main()
