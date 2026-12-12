import gzip
import json
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from fireline_atlas import Atlas

from .observe import COLUMNS, inspect_csv
from .release import (
    MANIFEST,
    REQUIRED,
    canonical,
    equivalent,
    gate,
    index,
    pin,
    sha,
    shell,
)


class TestRelease(TestCase):
    def setUp(self):
        d = TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.tmp = Path(d.name)
        self.root = self.tmp / "full"
        for path in REQUIRED | {"media/video.mp4", "assets/main.js", "index.html"}:
            f = self.root / path
            f.parent.mkdir(parents=True, exist_ok=True)
            f.write_bytes(canonical({"item": path}))
        self.base = "https://cdn.example/" + ("a" * 64) + "/"
        (self.root / "assets/main.js").write_text(self.base)
        self.config = {
            "base": self.base,
            "manifestSha256": index(self.root)["manifestSha256"],
        }
        self.remote = {
            self.base + str(p.relative_to(self.root)): p.read_bytes()
            for p in self.root.rglob("*")
            if p.is_file()
        }

    def fetch(self, url, byte_range=None, size=None):
        b = self.remote[url]
        if byte_range:
            self.assertEqual(size, len(b))
            return b[byte_range[0] : byte_range[1] + 1]
        return b

    def test_determinism_and_all_paths(self):
        report = index(self.root)
        self.assertEqual(report["manifestSha256"], self.config["manifestSha256"])
        self.assertEqual(
            gate(self.root, self.config, self.fetch)["verified"], len(REQUIRED) + 1
        )
        out = self.tmp / "pages"
        size = shell(self.root, out, self.config)["pagesBytes"]
        self.assertEqual(
            {str(p.relative_to(out)) for p in out.rglob("*") if p.is_file()},
            {"data-base.json", "index.html", "assets/main.js"},
        )
        self.assertEqual(pin(out / "data-base.json"), self.config)
        with patch("infra.release.MAX_BYTES", size), self.assertRaises(ValueError):
            shell(self.root, self.tmp / "edge", self.config)

    def test_invalid_pin_and_uncompiled_pin(self):
        for url in [
            "https://cdn.example/latest/",
            "https://a:b@cdn.example/abcdef123456/",
            self.base + "?token=example",
        ]:
            p = self.tmp / "pin"
            p.write_bytes(canonical(dict(self.config, base=url)))
            with self.assertRaises(ValueError):
                pin(p)
        (self.root / "assets/main.js").write_text("local build")
        with self.assertRaises(ValueError):
            shell(self.root, self.tmp / "out", self.config)

    def test_fail_closed(self):
        self.remote[self.base + "media/video.mp4"] = b"wrong"
        with self.assertRaisesRegex(ValueError, "Corrupt"):
            gate(self.root, self.config, self.fetch)
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            Atlas(self.root, "0" * 64)
        (self.root / "atlas/extra").write_bytes(b"unpublished")
        with self.assertRaisesRegex(ValueError, "Unpublished"):
            gate(self.root, self.config, self.fetch)

    def test_deny_links(self):
        (self.root / "atlas/link").symlink_to(self.root / "index.html")
        with self.assertRaisesRegex(ValueError, "Unsafe"):
            index(self.root)

    def test_range_not_ignored(self):
        def broken(url, **kwargs):
            return self.remote[url] + (b"extra" if kwargs else b"")

        with self.assertRaisesRegex(ValueError, "range"):
            gate(self.root, self.config, broken)

    def test_timestamp_exceptions(self):
        path = "incidents/id/manifest.json"
        a, b = [
            canonical({"packaged": time, "v": 1}) for time in ("yesterday", "today")
        ]
        self.assertTrue(equivalent(path, a, b))
        self.assertFalse(equivalent("atlas/a.json", a, b))
        self.assertFalse(equivalent(path, a, b.replace(b"1", b"2")))
        self.assertTrue(
            equivalent(
                "atlas/p.bin",
                gzip.compress(b"x", mtime=0),
                gzip.compress(b"x", mtime=2),
            )
        )

    def test_sdk(self):
        sdk = Atlas(self.root, self.config["manifestSha256"])
        self.assertEqual(sdk.coverage()["item"], "atlas/open/coverage.json")
        path = "incidents/index.json"
        dest = sdk.download(path, self.tmp / "copy.json")
        self.assertEqual(json.loads(dest.read_bytes()), sdk.json(path))
        with self.assertRaises(KeyError):
            sdk.get("../x")
        (self.root / path).write_bytes(b"tampered")
        with self.assertRaises(ValueError):
            sdk.get(path)
        self.assertEqual(
            sha((self.root / MANIFEST).read_bytes()), self.config["manifestSha256"]
        )

    def test_no_retroactive_observations(self):
        rows = (
            ",".join(COLUMNS)
            + "\n5,-8,340,0.1,0.3,2026-12-12,0021,N20,nominal,2.0NRT,280,14,D\n"
        ).encode()
        t = datetime(2026, 12, 12, 12, tzinfo=UTC)
        self.assertEqual(inspect_csv(rows, t)["acquiredEnd"], "2026-12-12T00:21:00Z")
        for invalid in [
            b"",
            rows.splitlines()[0],
            rows.replace(b"N20", b"SNPP"),
            rows.replace(b"14,D", b"nan,D"),
            rows.replace(b"12-12", b"12-13"),
            rows.replace(b"12-12", b"12-10"),
        ]:
            with self.assertRaises(ValueError):
                inspect_csv(invalid, t)

    def test_capture_is_create_only(self):
        from io import BytesIO

        from .observe import SOURCE, capture, inspect_archive

        now = datetime.now(UTC)
        rows = (
            ",".join(COLUMNS)
            + now.strftime(
                "\n5,-8,340,0.1,0.3,%Y-%m-%d,%H%M,N20,nominal,2.0NRT,280,14,D\n"
            )
        ).encode()

        def feed(*args, **kwargs):
            response = BytesIO(rows)
            response.status = 200
            response.url = SOURCE
            response.headers = {}
            return response

        with patch("infra.observe.urlopen", feed):
            path = capture(self.tmp)
            self.assertEqual(inspect_archive(path)["sha256"], sha(rows))
            original = path.read_bytes()
            with self.assertRaises(FileExistsError):
                capture(self.tmp)
            self.assertEqual(path.read_bytes(), original)
            backdated = path.with_name("firms-noaa20-1999-01-01.tar.gz")
            path.rename(backdated)
            with self.assertRaises(ValueError):
                inspect_archive(backdated)
