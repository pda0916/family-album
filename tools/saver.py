"""Add full-length H.264 streams within the remaining Pages space."""
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
from urllib.request import urlopen

from intros import API, ROOT
from selection import visible

SITE = ROOT / "_site"
CACHE = ROOT / ".cache/compatible/saver"
TARGET = SITE / "previews/full"


def probe(path):
    return json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-show_format",
        "-of", "json", str(path)], timeout=15))


def encode(source, output):
    info = probe(source)
    duration = float(info["format"]["duration"])
    video = next(s for s in info["streams"] if s["codec_type"] == "video")
    audio = any(s["codec_type"] == "audio" for s in info["streams"])
    filters = ("fps=24,scale='if(gt(iw,ih),-2,min(480,iw))':"
               "'if(gt(iw,ih),min(480,ih),-2)',setsar=1,")
    if video.get("color_transfer") in ("smpte2084", "arib-std-b67"):
        filters += ("zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,"
                    "tonemap=mobius:desat=2,zscale=t=bt709:m=bt709:r=tv,")
    subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-threads", "2",
        "-i", str(source), "-map", "0:v:0", "-map", "0:a:0?", "-map_metadata",
        "-1", "-map_chapters", "-1", "-vf", filters + "format=yuv420p",
        "-c:v", "libx264", "-threads", "2", "-preset", "veryfast", "-crf", "26",
        "-maxrate", "600k", "-bufsize", "1200k", "-c:a", "aac", "-ac", "2",
        "-b:a", "64k", "-movflags", "+faststart", str(output)
    ], check=True, timeout=150)
    streams = probe(output)["streams"]
    if (streams[0]["codec_name"] != "h264" or
            (audio and (len(streams) != 2 or streams[1]["codec_name"] != "aac")) or
            abs(float(streams[0]["duration"]) - duration) > 0.6 or
            output.stat().st_size >= source.stat().st_size):
        raise ValueError("Invalid saver stream")


def prepare(job):
    key, route, deadline = job
    cached = CACHE / (key + ".mp4")
    if cached.exists():
        return cached
    if time.monotonic() > deadline:
        return None
    try:
        with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
            source = SITE / "compatible" / cached.name
            if route:
                source = Path(tmp) / "source.mov"
                with urlopen(API + route + key, timeout=18) as response:
                    length = int(response.headers.get("Content-Length", 0))
                    if not 0 < length <= 100_000_000 or response.status != 200:
                        return None
                    with source.open("wb") as out:
                        shutil.copyfileobj(response, out)
                    if source.stat().st_size != length:
                        return None
            output = Path(tmp) / cached.name
            encode(source, output)
            output.replace(cached)
            return cached
    except Exception as exc:
        print("Keeping standard playback:", type(exc).__name__, flush=True)
        return None


def publish():
    CACHE.mkdir(parents=True, exist_ok=True)
    manifest = SITE / "previews/long.json"
    keys = set(json.loads(manifest.read_text()))
    budget = 1_045_000_000 - sum(p.stat().st_size for p in SITE.rglob("*") if p.is_file())
    jobs = {p.stem: "" for p in sorted((SITE / "compatible").glob("*.mp4"))}
    for index, route in [("travel", "travel/original/"), ("videos", "original/")]:
        try:
            with urlopen(API + index, timeout=15) as response:
                rows = json.load(response)["rows"]
            candidates = [r[0] for r in rows if (r[2] == "video" if index == "travel"
                          else 10 <= r[2] <= 60) and re.fullmatch("[a-f0-9]{16}", r[0])
                          and r[0] not in jobs and visible(r[0])]
            for key in candidates:
                if (CACHE / (key + ".mp4")).exists():
                    jobs[key] = route
            for key in candidates[:18]:
                jobs[key] = route
        except Exception as exc:
            print("Optional catalogue unavailable:", type(exc).__name__)
    deadline = time.monotonic() + 180
    with ThreadPoolExecutor(3) as pool:
        for path in pool.map(prepare, [(k, v, deadline) for k, v in jobs.items()
                                     if k not in keys and visible(k) and budget > 0]):
            if path and path.stat().st_size <= budget and visible(path.stem):
                shutil.copyfile(path, TARGET / path.name)
                budget -= path.stat().st_size
                keys.add(path.stem)
    data = json.dumps(sorted(keys), separators=(",", ":"))
    manifest.write_text(data, encoding="ascii")
    service = SITE / "album-service.js"
    service.write_text(service.read_text(encoding="utf8").replace("/* MOBILE */ []", data),
                       encoding="utf8")
    print(f"Published {len(keys)} full-length saver streams, {budget} bytes remaining.")
