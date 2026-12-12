"""Exercise the public range catalogue and offline delivery without network or cache."""

import gzip
import json
import unittest
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

from distribution.dossiers import pack
from distribution.research import package


class ArchiveTest(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.source = self.root / "source"
        self.out = self.root / "atlas" / "dossier"
        self.shards = {}
        for key in ("records/38b", "world/2025/12", "world/2025/2"):
            name = key + ".json.gz"
            file = self.source / name
            file.parent.mkdir(exist_ok=True, parents=True)
            data = gzip.compress(json.dumps({key: {"id": key}}).encode(), mtime=0)
            file.write_bytes(data)
            self.shards[name] = [1, len(data), sha256(data).hexdigest()]
        (self.source / "index.json").write_text('{"recordsBySource":{"world":2},"aliases":1}')
        for name in ("coverage.json", "sources.json", "qa.json"):
            (self.source / name).write_text("{}")
        (self.source / "aliases.json.gz").write_bytes(gzip.compress(b"{}", mtime=0))
        (self.source / "shards.json.gz").write_bytes(
            gzip.compress(json.dumps(self.shards).encode(), mtime=0)
        )

    def test_every_range_decodes_in_isolation(self):
        pack(self.source, self.out)
        for group in ("2025", "records"):
            data = (self.out / f"{group}.bin").read_bytes()
            directory = json.loads(gzip.decompress((self.out / f"{group}.json.gz").read_bytes()))
            pos = 0
            for key, (offset, size, digest) in sorted(directory.items()):
                self.assertEqual(offset, pos)
                member = data[offset : offset + size]
                self.assertEqual(sha256(member).hexdigest(), digest)
                rec = ("records/" if group == "records" else "world/2025/") + key
                self.assertEqual(json.loads(gzip.decompress(member))[rec]["id"], rec)
                pos += size
            self.assertEqual(pos, len(data))

    def test_tampering_and_lost_alias_fail_the_build(self):
        file = self.source / "world/2025/2.json.gz"
        data = file.read_bytes()
        file.write_bytes(data[:-1] + bytes([data[-1] ^ 1]))
        with self.assertRaisesRegex(ValueError, "Unverified source"):
            pack(self.source, self.out)
        self.assertFalse((self.out / "2025.bin").exists())
        file.write_bytes(data)
        (self.source / "index.json").write_text('{"recordsBySource":{"world":2},"aliases":2}')
        with self.assertRaisesRegex(ValueError, "Missing dossiers"):
            pack(self.source, self.out)

    @patch("distribution.research.LIMIT", 300)
    def test_offline_parts_are_reproducible_and_lossless(self):
        pack(self.source, self.out)
        spec = package(self.out.parent, ["dossier"], self.root / "one", "edition")
        self.assertGreater(len(spec["assets"]), 1)
        self.assertEqual(spec, package(self.out.parent, ["dossier"], self.root / "two", "edition"))
        seen = set()
        for asset in spec["assets"]:
            part = self.root / "one" / asset["file"]
            self.assertEqual(part.stat().st_size, asset["bytes"])
            self.assertEqual(sha256(part.read_bytes()).hexdigest(), asset["sha256"])
            with ZipFile(part) as z:
                for path in z.namelist():
                    self.assertNotIn(path, seen)
                    seen.add(path)
                    self.assertEqual(z.read(path), (self.out.parent / path).read_bytes())
        self.assertEqual(seen, {"dossier/" + p.name for p in self.out.iterdir()})

    def test_invalid_paths_are_rejected(self):
        for folder in ("../source", "world/2025", ".", ""):
            with self.assertRaises(ValueError):
                package(self.root, [folder], self.out, "edition")
        (self.source / ".env").write_text("fixture")
        with self.assertRaises(ValueError):
            package(self.root, ["source"], self.out, "edition")
