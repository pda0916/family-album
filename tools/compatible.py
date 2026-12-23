"""Publish a fast-start SDR copy of each approved compatibility case."""
import json
from http.client import HTTPException
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen

from intros import API, ROOT
from selection import visible

# Original byte length, approximate seconds, HDR tone mapping.
MAY30 = "0a3ff4aee79bb533"
MAY30_TRAVEL = "33baad1e337d6b20"
CLIPS = {
    "efb587466ff0d7af": (94272941, 14.16, True),
    "86c4430e44640b05": (38872740, 27.1, False),
    "1a1661e1714fee2e": (52855969, 36.9, False),
    "606fce381d30b64e": (33378576, 20.05, False),
}
UHD = {
    "771caa00315fa7f2": (1973059627, 237.97),
    "ecf8fc1516abb4a8": (2426370225, 275.44),
    "66e0bcaa68229264": (173542341, 21.70),
    "328ba000686c3401": (167087374, 19.67),
    "5d086d0a0ff2bf29": (160718235, 14.89),
}


def download(path, clip, size):
    routes = ["original/" + clip]
    if clip == MAY30:
        routes = [route for key, route in [(MAY30, "original/" + MAY30),
                  (MAY30_TRAVEL, "travel/original/" + MAY30_TRAVEL)] if visible(key)]
    offset = 0
    with path.open("wb") as output:
        for attempt in range(12):
            try:
                req = Request(API + routes[attempt % len(routes)], headers={"Range": f"bytes={offset}-"})
                with urlopen(req, timeout=75) as response:
                    if response.headers.get("Content-Range") != f"bytes {offset}-{size-1}/{size}":
                        raise ValueError("Unexpected original range")
                    while block := response.read(256 * 1024):
                        output.write(block)
                        offset += len(block)
                if offset == size:
                    return
            except (OSError, HTTPException):
                pass
            time.sleep(attempt + 1)
    raise RuntimeError("Could not retrieve the complete original")


def prepare(clip, size, duration, hdr):
    if not visible(clip) and not (clip == MAY30 and visible(MAY30_TRAVEL)):
        return
    cache = ROOT / ".cache/compatible"
    cache.mkdir(parents=True, exist_ok=True)
    movie = cache / (clip + ".mp4")
    if not movie.exists():
        print(f"Preparing {duration:.1f}s compatibility stream", flush=True)
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "source.mov"
            download(src, clip, size)
            subprocess.run([
                "ffmpeg", "-nostdin", "-v", "error", "-fflags", "+discardcorrupt", "-i", str(src),
                "-map", "0:v:0", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1",
                "-vf", ("fps=24,scale=1280:720,setsar=1,format=yuv420p" if clip == MAY30 else
                       "fps=30000/1001,scale=1920:1080,setsar=1,format=yuv420p" if clip in UHD else
                       "scale=1080:1920,setsar=1,zscale=t=linear:npl=100,format=gbrpf32le,"
                       "zscale=p=bt709,tonemap=mobius:desat=2,zscale=t=bt709:m=bt709:r=tv,format=yuv420p"
                        if hdr else "scale=1920:1080:force_original_aspect_ratio=decrease:"
                        "force_divisible_by=2,setsar=1,format=yuv420p"),
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "23" if clip == MAY30 else "18",
                "-maxrate", "600k" if clip == MAY30 else "4200k" if clip in UHD else "12M",
                "-bufsize", "1200k" if clip == MAY30 else "8400k" if clip in UHD else "24M", "-c:a", "aac", "-ac", "2", "-b:a", "80k" if clip == MAY30 else "192k",
                "-movflags", "+faststart", str(movie)
            ], check=True)
    info = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-of", "json", str(movie)]))
    video, audio = info["streams"]
    if (video["codec_name"] != "h264" or audio["codec_name"] != "aac"
            or min(video["width"], video["height"]) < 720
            or not all(abs(float(s["duration"]) - duration) < 1.5 for s in (video, audio))):
        raise ValueError("Invalid compatibility copy")
    if visible(clip) or (clip == MAY30 and visible(MAY30_TRAVEL)):
        dest = ROOT / "_site/compatible"
        dest.mkdir(exist_ok=True)
        filename = MAY30_TRAVEL + ".mp4" if not visible(clip) else movie.name
        shutil.copyfile(movie, dest / filename)


if __name__ == "__main__":
    for alias, spec in CLIPS.items():
        prepare(alias, *spec)
    for alias, spec in UHD.items():
        prepare(alias, *spec, False)

    prepare(MAY30, 4393845024, 585.02, False)

    # Reuse the approved compatibility copies for any missing introductions.
    previews = ROOT / "_site/previews"
    ids = set(json.loads((previews / "index.json").read_text()))
    for movie in sorted((ROOT / "_site/compatible").glob("*.mp4")):
        if movie.stem in ids or not visible(movie.stem):
            continue
        subprocess.run([
            "ffmpeg", "-nostdin", "-v", "error", "-i", str(movie), "-t", "10",
            "-map_metadata", "-1", "-map_chapters", "-1", "-vf",
            "fps=20,scale=426:426:force_original_aspect_ratio=decrease:force_divisible_by=2",
            "-c:v", "libx264", "-preset", "veryfast", "-b:v", "210k",
            "-c:a", "aac", "-b:a", "48k", "-movflags", "+faststart", str(previews / movie.name)
        ], check=True)
        ids.add(movie.stem)
    data = json.dumps(sorted(ids), separators=(",", ":"))
    (previews / "index.json").write_text(data, encoding="ascii")
    player = ROOT / "_site/album-service.js"
    script = player.read_text(encoding="utf8")
    assert script.count("/* INTROS */ []") == 1
    may30 = MAY30 if visible(MAY30) else MAY30_TRAVEL
    script = script.replace("/* MAY30 */ null", json.dumps(may30))
    player.write_text(script.replace("/* INTROS */ []", data), encoding="utf8")
    print(f"Published {len(ids)} ten-second introductions.")
