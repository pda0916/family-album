"""Build a Pages directory from verified, curated photo packages only."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import zipfile

from PIL import Image, ImageOps

from selection import filter_index, visible

ROOT = Path(__file__).resolve().parents[1]


def download(line):
    asset_id, name, checksum = line.split()
    if not asset_id.isdigit() or not re.fullmatch(r"web-\d+\.zip", name):
        raise ValueError("Invalid media package")
    local = os.getenv("LOCAL_PACKAGES")
    if local:
        raw = (Path(local) / name).read_bytes()
    else:
        endpoint = f"/repos/{os.environ['GITHUB_REPOSITORY']}/releases/assets/{asset_id}"
        raw = subprocess.check_output(["gh", "api", endpoint, "-H", "Accept: application/octet-stream"])
    if hashlib.sha256(raw).hexdigest() != checksum:
        raise ValueError(f"Integrity check failed for {name}")
    return raw


def thumbnail(source):
    with Image.open(source, formats=["WEBP"]) as photo:
        tile = ImageOps.fit(photo, (200, 200), method=Image.Resampling.BICUBIC)
        tile.info.clear()
        tile.save(source.parent.parent / "thumbs" / source.name, "WEBP", quality=75, method=3)


def main():
    folder = ROOT / "_site"
    (folder / "photos").mkdir(parents=True, exist_ok=False)
    for filename in ["index.html", "app.js", "style.css", "logo.svg", "hand.woff2", "OFL.txt",
                     "album-service.js", "manage.html", "manage.css", "manage.js", "manage-api.js"]:
        shutil.copyfile(ROOT / filename, folder / filename)
    specs = (ROOT / "media.tsv").read_text(encoding="utf8").strip().splitlines()
    files = set()
    with ThreadPoolExecutor(4) as pool:
        for raw in pool.map(download, specs):
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                for entry in z.infolist():
                    name = entry.filename
                    if not re.fullmatch(r"photos/(album\.json|[0-9a-f]{16}\.webp)", name):
                        raise ValueError("Unexpected file in web package")
                    if name.endswith(".webp") and not visible(Path(name).stem):
                        continue
                    if name in files or entry.file_size > 8000000:
                        raise ValueError("Duplicate or oversized file")
                    data = z.read(entry)
                    if name == "photos/album.json":
                        data = json.dumps(filter_index(json.loads(data)), ensure_ascii=False,
                                          separators=(",", ":")).encode("utf8")
                    if name.endswith(".webp") and (data[:4] != b"RIFF" or data[8:12] != b"WEBP"):
                        raise ValueError("Invalid photo format")
                    (folder / name).write_bytes(data)
                    files.add(name)
    index = json.loads((folder / "photos/album.json").read_text(encoding="utf8"))
    expected = {"photos/" + r[0] + ".webp" for r in index["rows"]}
    if (set(index) != {"rows", "features"} or files != expected | {"photos/album.json"}
            or any("photos/" + r[0] + ".webp" not in expected for r in index["features"])
            or len(expected) != len(index["rows"]) or any(r[2] for r in index["rows"])):
        raise ValueError("Photo selection and package contents do not match")
    # Derive thumbnails only from the verified, post-exclusion set. Never reuse old tiles.
    (folder / "thumbs").mkdir()
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(thumbnail, (folder / name for name in expected)))
    print(f"Verified {len(expected)} photographs and generated matching thumbnails.")


if __name__ == "__main__":
    main()
