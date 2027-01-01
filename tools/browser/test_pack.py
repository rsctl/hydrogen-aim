"""Smoke-test the archive format and verify each current Browser script."""
import io
import lzma
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
from pack_engine import SRC, repack


class PackBrowser(unittest.TestCase):
    def test_pack(self):
        app = SRC / "engine/app"
        scripts = {"app/" + path.name: path.read_bytes() for path in app.glob("*.js")}
        runtime = {"node.exe": b"runtime", "node_modules/koffi/package.json": b"{}",
                   "node_modules/playwright-core/package.json": b"{}"}
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp) / "base.tar.xz"
            target = Path(tmp) / "app.tar.xz"
            with tarfile.open(base, "w:xz", format=tarfile.USTAR_FORMAT) as f:
                for name, data in {**runtime, "app/stale.js": b"old", "app/defs.js": b"old"}.items():
                    info = tarfile.TarInfo("./" + name)
                    info.size = len(data)
                    f.addfile(info, io.BytesIO(data))
            repack(base, app, target)
            decoder = lzma.LZMADecompressor()
            raw = decoder.decompress(target.read_bytes())
            self.assertTrue(decoder.eof)
            self.assertEqual(decoder.check, lzma.CHECK_CRC32)
            with tarfile.open(fileobj=io.BytesIO(raw)) as f:
                entries = [e for e in f if e.isfile()]
                self.assertEqual(len(entries), len(runtime) + len(scripts))
                self.assertEqual({e.name.removeprefix("./"): f.extractfile(e).read()
                                  for e in entries}, {**runtime, **scripts})
            valid = target.read_bytes()
            with tarfile.open(base, "w:xz"):
                pass
            with self.assertRaisesRegex(ValueError, "Missing runtime"):
                repack(base, app, target)
            self.assertEqual(target.read_bytes(), valid)


if __name__ == "__main__":
    unittest.main()
