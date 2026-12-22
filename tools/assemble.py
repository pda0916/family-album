"""Build a Pages directory from verified, curated photo packages only."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
from datetime import date
from http.client import HTTPException
import io
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import zipfile

from PIL import Image, ImageOps

from apply_removals import fetch_removals
from selection import filter_index, visible

ROOT = Path(__file__).resolve().parents[1]
# Explicitly chosen for the link card only. This frame was filtered from the
# timeline before admin removals existed. Keep that timeline exclusion intact.
SHARE_ONLY = "c4df456e3be50d82b60c8a5f9d73700cb273ff814b6d9bc044f39655ceae062f"


def download(line, preview=False, full=False):
    asset_id, name, checksum = line.split()
    pattern = r"intro-\d+-\d+\.zip" if preview else r"web-\d+\.zip"
    if full:
        pattern = r"long-\d+-\d+\.zip"
    if not asset_id.isdigit() or not re.fullmatch(pattern, name):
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


def assemble_previews(folder):
    """Only publish clips from verified packages. Respect the same removals as the player."""
    dest = folder / "previews"
    dest.mkdir()
    manifest = ROOT / "intros.tsv"
    specs = manifest.read_text(encoding="ascii").splitlines() if manifest.exists() else []
    allowed = set((ROOT / "tools/intro-plan.sha256").read_text(encoding="ascii").split()) if specs else set()
    seen = set()
    size = 0
    with ThreadPoolExecutor(4) as pool:
        for raw in pool.map(lambda line: download(line, preview=True), specs):
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                for entry in z.infolist():
                    match = re.fullmatch(r"previews/([0-9a-f]{16})\.mp4", entry.filename)
                    if not match or not 24 <= entry.file_size <= 1_000_000:
                        raise ValueError("Unexpected preview package entry")
                    key = match.group(1)
                    if not visible(key):
                        continue
                    if hashlib.sha256(key.encode("ascii")).hexdigest() not in allowed or key in seen:
                        raise ValueError("Unplanned or duplicate clip")
                    data = z.read(entry)
                    if data[4:8] != b"ftyp" or b"moov" not in data or b"mdat" not in data:
                        raise ValueError("Invalid MP4 container")
                    # Keep retired ten-second previews in the verified release
                    # packages only. Full movies still use this eligibility set.
                    seen.add(key)
                    size += len(data)
    (dest / "index.json").write_text("[]", encoding="ascii")
    print(f"Verified {len(seen)} video previews ({size // 1_000_000} MB).")
    assemble_mobile(dest, seen)


def assemble_mobile(dest, visible_previews):
    """Publish full-length low-bandwidth files only for separately approved movies."""
    manifest = ROOT / "long.tsv"
    specs = manifest.read_text(encoding="ascii").splitlines() if manifest.exists() else []
    allowed = set((ROOT / "tools/long-plan.sha256").read_text(encoding="ascii").split()) if specs else set()
    if len(allowed) > 6 or len(specs) > len(allowed):
        raise ValueError("Unexpected number of long movies")
    (dest / "full").mkdir()
    seen = set()
    size = 0
    for spec in specs:
        with zipfile.ZipFile(io.BytesIO(download(spec, full=True))) as archive:
            entry, = archive.infolist()
            match = re.fullmatch(r"previews/([0-9a-f]{16})\.mp4", entry.filename)
            if not match or not 1000 < entry.file_size < 95_000_000:
                raise ValueError("Invalid mobile movie package")
            key = match.group(1)
            if not visible(key):
                continue
            if (key not in visible_previews or key in seen
                    or hashlib.sha256(key.encode("ascii")).hexdigest() not in allowed):
                raise ValueError("Unapproved or duplicate long movie")
            data = archive.read(entry)
            mvhd = data.find(b"mvhd")
            if (data[4:8] != b"ftyp" or not 0 < data.find(b"moov") < mvhd < data.find(b"mdat")
                    or data[mvhd + 4] != 0 or b"avc1" not in data):
                raise ValueError("Movie must be fast-start H.264")
            timescale, duration = struct.unpack_from(">II", data, mvhd + 16)
            if not timescale or not 600 <= duration / timescale <= 2101:
                raise ValueError("Unexpected movie duration")
            (dest / "full" / (key + ".mp4")).write_bytes(data)
            seen.add(key)
            size += len(data)
    if size > 330_000_000:
        raise ValueError("Mobile movies exceed the website size budget")
    (dest / "long.json").write_text(json.dumps(sorted(seen), separators=(",", ":")), encoding="ascii")
    print(f"Verified {len(seen)} continuous mobile streams ({size // 1_000_000} MB).")


def thumbnail(source):
    with Image.open(source, formats=["WEBP"]) as photo:
        tile = ImageOps.fit(photo, (200, 200), method=Image.Resampling.BICUBIC)
        tile.info.clear()
        tile.save(source.parent.parent / "thumbs" / source.name, "WEBP", quality=75, method=3)


def share_preview(folder, frame):
    """Never expose a separate gallery file for the approved link preview."""
    # The general exclusion file combines curation and removals. Check the
    # administrator's list independently and default to the illustration on failure.
    source = ROOT / "cover.png"
    if frame is not None:
        try:
            if SHARE_ONLY not in fetch_removals():
                source = io.BytesIO(frame)
        except (OSError, ValueError, RuntimeError, HTTPException):
            print("Unable to verify share preview. Using the family illustration.")
    with Image.open(source, formats=["WEBP", "PNG"]) as photo:
        tile = ImageOps.fit(photo.convert("RGB"), (840, 840), method=Image.Resampling.LANCZOS)
        tile.info.clear()
        tile.save(folder / "share.jpg", "JPEG", quality=88, optimize=True)


def additions(data):
    """Only accept dated photo records from the local monthly review."""
    rows = json.loads(data)
    if not isinstance(rows, list):
        raise ValueError("Invalid monthly index")
    for row in rows:
        if (not isinstance(row, list) or len(row) != 7 or not re.fullmatch(r"[0-9a-f]{16}", row[0])
                or date.fromisoformat(row[1]).isoformat() != row[1] or row[2] != ""
                or not all(type(n) is int for n in row[3:]) or row[3] not in (0, 1)
                or not 0 <= row[4] <= 100 or not 0 <= row[5] <= 100):
            raise ValueError("Invalid monthly photo record")
    return filter_index({"rows": rows, "features": []})["rows"]


def main():
    folder = ROOT / "_site"
    (folder / "photos").mkdir(parents=True, exist_ok=False)
    for filename in ["index.html", "app.js", "style.css", "logo.svg", "hand.woff2", "OFL.txt",
                     "album-service.js", "manage.html", "manage.css", "manage.js", "manage-api.js",
                     "video-viewer.css", "travel-folders.css", "video-stream.js"]:
        shutil.copyfile(ROOT / filename, folder / filename)
    specs = (ROOT / "media.tsv").read_text(encoding="utf8").strip().splitlines()
    files = set()
    extra = []
    share_frame = None
    with ThreadPoolExecutor(4) as pool:
        for raw in pool.map(download, specs):
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                for entry in z.infolist():
                    name = entry.filename
                    if name == "photos/additions.json" and entry.file_size <= 1_000_000:
                        extra.extend(additions(z.read(entry)))
                        continue
                    if not re.fullmatch(r"photos/(album\.json|[0-9a-f]{16}\.webp)", name):
                        raise ValueError("Unexpected file in web package")
                    if name.endswith(".webp"):
                        alias = Path(name).stem
                        if hashlib.sha256(alias.encode("ascii")).hexdigest() == SHARE_ONLY:
                            if share_frame is not None or entry.file_size > 8000000:
                                raise ValueError("Duplicate or oversized share photo")
                            share_frame = z.read(entry)
                        if not visible(alias):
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
    if extra:
        index["rows"].extend(extra)
        index["rows"].sort(key=lambda row: row[1], reverse=True)
        (folder / "photos/album.json").write_text(
            json.dumps(index, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    expected = {"photos/" + r[0] + ".webp" for r in index["rows"]}
    if (set(index) != {"rows", "features"} or files != expected | {"photos/album.json"}
            or any("photos/" + r[0] + ".webp" not in expected for r in index["features"])
            or len(expected) != len(index["rows"]) or any(r[2] for r in index["rows"])):
        raise ValueError("Photo selection and package contents do not match")
    share_preview(folder, share_frame)
    # Derive thumbnails only from the verified, post-exclusion set. Never reuse old tiles.
    (folder / "thumbs").mkdir()
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(thumbnail, (folder / name for name in expected)))
    print(f"Verified {len(expected)} photographs and generated matching thumbnails.")
    assemble_previews(folder)


if __name__ == "__main__":
    main()
