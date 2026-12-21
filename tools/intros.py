"""Encode short fast-start previews of approved, still-visible public videos."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
API = "https://family-archive-catalog-amh7q.pda0916.chatgpt.site/api/"
PLAN = ROOT / "tools/intro-plan.sha256"
DONE = ROOT / "tools/intro-done.sha256"
MANIFEST = ROOT / "intros.tsv"
SHARDS = 16
MAX_BYTES = 1_000_000


def hashes(path):
    values = set(path.read_text(encoding="ascii").split())
    if not all(re.fullmatch("[a-f0-9]{64}", value) for value in values):
        raise ValueError("Invalid hash list")
    return values


def digest(alias):
    return sha256(alias.encode("ascii")).hexdigest()


def candidates():
    plan = hashes(PLAN)
    if DONE.is_file():
        if not MANIFEST.is_file():
            raise ValueError("Missing preview package manifest")
        plan -= hashes(DONE)
    return plan - hashes(ROOT / "tools/exclude.sha256")


def active():
    for attempt in range(4):
        try:
            with urlopen(API + "videos", timeout=30) as response:
                rows = json.load(response)["rows"]
            return {digest(row[0]): row[0] for row in rows
                    if re.fullmatch("[a-f0-9]{16}", row[0]) and row[2] >= 10}
        except (OSError, ValueError):
            if attempt == 3:
                raise RuntimeError("Could not verify the active videos") from None
            time.sleep(3 * (attempt + 1))


def encode(alias):
    # Neither source URLs nor ffmpeg diagnostics belong in public build logs.
    with tempfile.TemporaryDirectory() as temp:
        dest = Path(temp) / "preview.mp4"
        command = [
            "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error",
            "-rw_timeout", "25000000", "-threads", "2", "-i", API + "play/" + alias,
            "-t", "10", "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1",
            "-map_chapters", "-1", "-vf", "fps=20,scale=426:426:force_original_aspect_ratio=decrease:"
            "force_divisible_by=2,setsar=1,format=yuv420p",
            "-c:v", "libx264", "-preset", "veryfast", "-b:v", "210k", "-maxrate", "275k",
            "-bufsize", "355k", "-threads", "2", "-c:a", "aac", "-b:a", "40k", "-ac", "1",
            "-movflags", "+faststart", "-y", str(dest),
        ]
        for attempt in range(3):
            if attempt:
                time.sleep(2 * attempt)
            try:
                result = subprocess.run(command, capture_output=True, timeout=75)
                if result.returncode or not 1000 <= dest.stat().st_size <= MAX_BYTES:
                    continue
                check = subprocess.run([
                    "ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
                    "stream=codec_name,duration,width,height", "-of", "json", str(dest)
                ], capture_output=True, timeout=10)
                video = json.loads(check.stdout)["streams"][0]
                if (video["codec_name"] == "h264" and 9.8 <= float(video["duration"]) <= 10.1
                        and max(video["width"], video["height"]) <= 426):
                    return dest.read_bytes()
            except (subprocess.TimeoutExpired, KeyError, ValueError, IndexError):
                continue
    return None


def render(shard, output):
    # Assign work before reading the live removal list, so it cannot shift jobs.
    keys = sorted(candidates())[shard::SHARDS]
    live = active()
    aliases = [live[key] for key in keys if key in live]
    output.mkdir(exist_ok=True, parents=True)
    print(f"Encoding {len(aliases)} previews", flush=True)
    with ZipFile(output / f"batch-{shard}.zip", "w") as archive, ThreadPoolExecutor(2) as pool:
        for i, (alias, data) in enumerate(zip(aliases, pool.map(encode, aliases)), 1):
            if data:
                archive.writestr(f"previews/{alias}.mp4", data)
            if i % 5 == 0 or i == len(aliases):
                print(f"Processed {i}/{len(aliases)}, saved {len(archive.namelist())}", flush=True)


def post(url, body, mime="application/json"):
    headers = {"Authorization": "Bearer " + os.environ["GH_TOKEN"], "Content-Type": mime,
               "Accept": "application/vnd.github+json"}
    with urlopen(Request(url, data=body, headers=headers), timeout=120) as response:
        return json.load(response)


def record(folder):
    live = active()
    eligible = candidates() & set(live)
    done = hashes(DONE) if DONE.is_file() else set()
    kept = set()
    packages = []
    run = str(int(os.environ["GITHUB_RUN_ID"]))
    for shard in range(SHARDS):
        dest = folder / f"intro-{run}-{shard}.zip"
        with ZipFile(folder / f"batch-{shard}.zip") as source, ZipFile(dest, "w") as output:
            for entry in source.infolist():
                match = re.fullmatch(r"previews/([a-f0-9]{16})\.mp4", entry.filename)
                if not match or not 1000 <= entry.file_size <= MAX_BYTES:
                    raise ValueError("Unexpected preview file")
                key = digest(match.group(1))
                if key not in eligible or key in kept:
                    continue
                data = source.read(entry)
                if data[4:8] != b"ftyp" or not 0 < data.find(b"moov") < data.find(b"mdat"):
                    raise ValueError("Invalid preview format")
                output.writestr(entry.filename, data)
                kept.add(key)
            if output.namelist():
                packages.append(dest)
    print(f"Saved {len(kept)} of {len(eligible)} eligible new previews")
    if not eligible:
        return
    if not packages:
        raise RuntimeError("No previews could be encoded")
    if kept != eligible:
        print(f"::warning::{len(eligible - kept)} missing previews. Run again to retry these only.")

    repo = os.environ["GITHUB_REPOSITORY"]
    release = post(f"https://api.github.com/repos/{repo}/releases", json.dumps({
        "tag_name": f"previews-{run}-{os.environ['GITHUB_RUN_ATTEMPT']}",
        "target_commitish": "main", "draft": True, "name": f"Album previews {run}"
    }).encode())
    lines = MANIFEST.read_text("ascii").splitlines() if MANIFEST.is_file() else []
    for path in packages:
        raw = path.read_bytes()
        asset = post(f"https://uploads.github.com/repos/{repo}/releases/{release['id']}/assets"
                     f"?name={path.name}", raw, "application/zip")
        checksum = sha256(raw).hexdigest()
        if asset["size"] != len(raw) or asset.get("digest") not in (None, "sha256:" + checksum):
            raise RuntimeError("Upload verification failed")
        lines.append(f"{int(asset['id'])} {path.name} {checksum}")
    MANIFEST.write_text("\n".join(lines) + "\n", encoding="ascii")
    DONE.write_text("\n".join(sorted(done | kept)) + "\n", encoding="ascii")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("folder", type=Path)
    cli.add_argument("--shard", type=int, choices=range(SHARDS))
    args = cli.parse_args()
    if args.shard is None:
        record(args.folder)
    else:
        render(args.shard, args.folder)
