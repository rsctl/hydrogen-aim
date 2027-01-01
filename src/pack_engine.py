"""Refresh the embedded Browser app, retaining the bundled Windows runtime."""
import lzma
import tarfile
import tempfile
from pathlib import Path

SRC = Path(__file__).resolve().parent
FILTERS = [
    {"id": lzma.FILTER_X86},
    {"id": lzma.FILTER_LZMA2, "preset": 6, "dict_size": 32 << 20},
]


def repack(base, app, output):
    # Use USTAR and CRC32 for the small decoder in browser_engine.hpp.
    scripts = sorted(app.glob("*.js"))
    required = {"host.js", "tracker.js", "defs.js", "flick-model.js",
                "flick-replay.js", "flick-response.js", "flick-context.js", "flick-library.js"}
    missing = required.difference(p.name for p in scripts)
    if missing:
        raise ValueError(f"Missing Browser sources: {sorted(missing)}")
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        target = Path(tmp) / "engine.tar.xz"
        runtime = set()
        with tarfile.open(base, "r|xz") as old, lzma.open(
            target, "wb", check=lzma.CHECK_CRC32, filters=FILTERS
        ) as compressed, tarfile.open(
            fileobj=compressed, mode="w|", format=tarfile.USTAR_FORMAT
        ) as new:
            for entry in old:
                name = entry.name.removeprefix("./")
                if name == "app" or name.startswith("app/"):
                    continue
                if entry.isfile():
                    runtime.add(name)
                    with old.extractfile(entry) as reader:
                        new.addfile(entry, reader)
                elif entry.isdir():
                    new.addfile(entry)
                else:
                    raise ValueError(f"Unsupported engine member: {name}")
            for name in ("node.exe", "node_modules/koffi/package.json",
                         "node_modules/playwright-core/package.json"):
                if name not in runtime:
                    raise ValueError(f"Missing runtime file: {name}")
            folder = tarfile.TarInfo("app/")
            folder.type = tarfile.DIRTYPE
            folder.mode = 0o755
            new.addfile(folder)
            for script in scripts:
                info = tarfile.TarInfo("app/" + script.name)
                info.size = script.stat().st_size
                with script.open("rb") as reader:
                    new.addfile(info, reader)
        target.replace(output)


if __name__ == "__main__":
    repack(SRC / "engine.tar.xz", SRC / "engine/app", SRC / "engine.build.tar.xz")
