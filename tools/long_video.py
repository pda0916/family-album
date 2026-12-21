"""Produce full-length mobile versions of the explicitly approved long movies."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import re
import subprocess
import time
from urllib.request import urlopen
from zipfile import ZipFile

from intros import API, ROOT, digest, hashes, post

PLAN = ROOT / "tools/long-plan.sha256"
MANIFEST = ROOT / "long.tsv"
MAX_LENGTH = 120
FILE_LIMIT = 95_000_000
TOTAL_LIMIT = 330_000_000


def selected():
    approved = hashes(PLAN) - hashes(ROOT / "tools/exclude.sha256")
    if len(approved) > 6:
        raise ValueError("Too many movies for the current publishing budget")
    for attempt in range(4):
        try:
            with urlopen(API + "videos", timeout=30) as response:
                rows = json.load(response)["rows"]
            break
        except (OSError, ValueError):
            if attempt == 3:
                raise RuntimeError("Unable to read the public video selection") from None
            time.sleep(2 ** attempt)
    result = {digest(alias): (alias, length) for alias, _, length in rows
              if re.fullmatch(r"[a-f0-9]{16}", alias) and digest(alias) in approved}
    if (not all(type(n) is int and 600 < n <= 2100 for _, n in result.values())
            or sum(n for _, n in result.values()) > 7500):
        raise ValueError("Check durations and page size budget")
    return result


def portions(length):
    count = math.ceil(length / MAX_LENGTH)
    for i in range(count):
        start = length * i // count
        end = length * (i + 1) // count
        yield start, end - start, end == length


def plan():
    parts = [{"key": key, "start": start} for key, (_, n) in selected().items()
             for start, _, _ in portions(n)]
    if not parts:
        raise ValueError("No active movies to encode")
    print(f"Planned {len(parts)} short jobs")
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="ascii") as handle:
        print("matrix=" + json.dumps({"include": parts}, separators=(",", ":")), file=handle)


def ffmpeg(args, dest, timeout):
    # Keep request URLs and multimedia metadata out of public workflow logs.
    command = ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", *args, str(dest)]
    result = subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout)
    if result.returncode:
        raise ValueError("Encoder did not finish")


def check(path, length, last, final=False):
    probe = subprocess.run([
        "ffprobe", "-v", "error", "-show_entries",
        "stream=codec_name,codec_type,duration,width,height,start_time", "-of", "json", str(path)
    ], capture_output=True, timeout=45)
    if probe.returncode or not 1000 < path.stat().st_size < FILE_LIMIT:
        raise ValueError("Missing or oversized output")
    streams = {s["codec_type"]: s for s in json.loads(probe.stdout)["streams"]}
    video = streams["video"]
    duration = float(video["duration"])
    if (video["codec_name"] != "h264" or max(video["width"], video["height"]) > 640
            or abs(duration - length) > (1.1 if last else 0.06)
            or abs(float(video["start_time"])) > .06):
        raise ValueError("Invalid video dimensions or length")
    if "audio" in streams:
        audio = streams["audio"]
        if (audio["codec_name"] != ("aac" if final else "pcm_s16le")
                or abs(float(audio["duration"]) - duration) > 0.15):
            raise ValueError("Audio length mismatch")
    return "audio" in streams


def encode(folder, key, start, local=None):
    live = selected()
    folder.mkdir(exist_ok=True, parents=True)
    if key not in live:
        print("Removed since the start of the job, skipping")
        return
    alias, total = live[key]
    _, length, last = next(part for part in portions(total) if part[0] == start)
    dest = folder / f"{key}-{start}.mov"
    # Input-side seeking decodes from the preceding keyframe. Align the frames
    # and audio samples at each cut. One final AAC encode avoids priming gaps.
    args = [
        "-rw_timeout", "30000000", "-reconnect", "1", "-reconnect_on_network_error", "1",
        "-reconnect_on_http_error", "500,502,503,504", "-reconnect_delay_max", "8",
        "-ss", str(start), "-threads", "4", "-i", API + "play/" + alias,
        "-t", str(length + (2 if last else 0)), "-shortest",
        "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata", "-1", "-map_chapters", "-1",
        "-vf", "fps=24:start_time=0,scale=640:640:force_original_aspect_ratio=decrease:"
        "force_divisible_by=2,setsar=1,format=yuv420p",
        "-c:v", "libx264", "-preset", "veryfast", "-b:v", "275k",
        "-maxrate", "300k", "-bufsize", "550k", "-threads", "4",
        "-af", "aresample=24000:async=1:first_pts=0,apad", "-c:a", "pcm_s16le", "-ac", "1",
    ]
    if local is not None:
        # For a tail segment the rounded catalogue value can be off by half
        # a second. Bound PCM padding to the exact duration of this track.
        info = subprocess.check_output([
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=duration", "-of", "json", str(local)
        ], stderr=subprocess.DEVNULL, timeout=60)
        exact = float(json.loads(info)["streams"][0]["duration"])
        if abs(total-exact) > 1.1:
            raise ValueError("Source duration mismatch")
        end = str(round(exact-start, 6)) if last else str(length)
        args = args[args.index("-ss"):]
        args[args.index("-i")+1] = str(local)
        args[args.index("-t")+1] = end
        args.remove("-shortest")
        args[args.index("-af")+1] += ",atrim=duration=" + end
        ffmpeg(args, dest, 800)
        check(dest, length, last)
        print(f"Verified recovered {length}s section")
        return
    for attempt in range(3):
        try:
            ffmpeg(args, dest, 650)
            check(dest, length, last)
            print(f"Verified a {length}s section")
            return
        except (subprocess.TimeoutExpired, ValueError, KeyError):
            if attempt == 2:
                raise RuntimeError("Could not verify section. Retry failed jobs only.") from None
            print("Retrying interrupted section", flush=True)
            time.sleep(4 * (attempt + 1))


def combine(folder, key, total):
    listing = folder / f"{key}.txt"
    dest = folder / f"{key}.mp4"
    audio = set()
    with listing.open("w", encoding="ascii") as handle:
        for start, length, last in portions(total):
            part = folder / f"{key}-{start}.mov"
            audio.add(check(part, length, last))
            print("file " + part.name, file=handle)
            if not last:
                print("duration " + str(length), file=handle)
    if len(audio) != 1:
        raise ValueError("Inconsistent audio across sections")
    ffmpeg([
        "-f", "concat", "-safe", "1", "-i", str(listing), "-map", "0:v:0", "-map", "0:a:0?",
        "-map_metadata", "-1", "-map_chapters", "-1", "-c:v", "copy",
        "-c:a", "aac", "-b:a", "48k", "-ac", "1", "-movflags", "+faststart"
    ], dest, 300)
    if check(dest, total, True, final=True) not in audio:
        raise ValueError("Lost audio during final encode")
    with dest.open("rb") as source:
        head = source.read(4_000_000)
    if head[4:8] != b"ftyp" or not 0 < head.find(b"moov") < head.find(b"mdat"):
        raise ValueError("Expected fast-start MP4")
    print(f"Verified full {total}s movie, {dest.stat().st_size // 1000} kB", flush=True)
    return dest


def save(folder):
    movies = selected()
    if not movies:
        print("No remaining active movies")
        return
    with ThreadPoolExecutor(2) as pool:
        pending = {key: pool.submit(combine, folder, key, n) for key, (_, n) in movies.items()}
        files = {key: task.result() for key, task in pending.items()}
    if sum(p.stat().st_size for p in files.values()) > TOTAL_LIMIT:
        raise ValueError("Full videos exceed publishing budget")
    repo = os.environ["GITHUB_REPOSITORY"]
    run = str(int(os.environ["GITHUB_RUN_ID"]))
    release = post(f"https://api.github.com/repos/{repo}/releases", json.dumps({
        "tag_name": f"mobile-{run}-{os.environ['GITHUB_RUN_ATTEMPT']}",
        "target_commitish": "main", "draft": True, "name": f"Mobile videos {run}"
    }).encode())
    lines = []
    for i, (key, (alias, _)) in enumerate(sorted(selected().items())):
        path = folder / f"long-{run}-{i}.zip"
        with ZipFile(path, "w") as archive:
            archive.write(files[key], f"previews/{alias}.mp4")
        raw = path.read_bytes()
        asset = post(f"https://uploads.github.com/repos/{repo}/releases/{release['id']}/assets"
                     f"?name={path.name}", raw, "application/zip")
        checksum = sha256(raw).hexdigest()
        if asset["size"] != len(raw) or asset.get("digest") not in (None, "sha256:" + checksum):
            raise RuntimeError("Upload verification failed")
        lines.append(f"{int(asset['id'])} {path.name} {checksum}")
    if lines:
        MANIFEST.write_text("\n".join(lines) + "\n", encoding="ascii")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("action", choices=["plan", "encode", "save"])
    cli.add_argument("--folder", type=Path)
    cli.add_argument("--key")
    cli.add_argument("--start", type=int)
    opts = cli.parse_args()
    if opts.action == "plan":
        plan()
    elif opts.action == "encode":
        encode(opts.folder, opts.key, opts.start)
    else:
        save(opts.folder)
