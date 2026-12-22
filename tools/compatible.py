"""Publish a fast-start SDR copy of the approved iPhone Dolby Vision clip."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
from urllib.request import Request, urlopen

from intros import API, ROOT
from selection import visible

CLIP = "efb587466ff0d7af"
SIZE = 94272941


def download(path):
    offset = 0
    with path.open("wb") as output:
        for attempt in range(8):
            try:
                req = Request(API + "original/" + CLIP, headers={"Range": f"bytes={offset}-"})
                with urlopen(req, timeout=75) as response:
                    if response.headers.get("Content-Range") != f"bytes {offset}-{SIZE-1}/{SIZE}":
                        raise ValueError("Unexpected original range")
                    while block := response.read(256 * 1024):
                        output.write(block)
                        offset += len(block)
                if offset == SIZE:
                    return
            except OSError:
                pass
            time.sleep(attempt + 1)
    raise RuntimeError("Could not retrieve the complete original")


def main():
    if not visible(CLIP):
        return
    cache = ROOT / ".cache/compatible"
    cache.mkdir(parents=True, exist_ok=True)
    movie = cache / (CLIP + ".mp4")
    if not movie.exists():
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "source.mov"
            download(src)
            subprocess.run([
                "ffmpeg", "-nostdin", "-v", "error", "-xerror", "-i", str(src),
                "-map", "0:v:0", "-map", "0:a:0", "-map_metadata", "-1", "-map_chapters", "-1",
                "-vf", "scale=1080:1920,setsar=1,zscale=t=linear:npl=100,format=gbrpf32le,"
                       "zscale=p=bt709,tonemap=mobius:desat=2,zscale=t=bt709:m=bt709:r=tv,format=yuv420p",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-maxrate", "12M",
                "-bufsize", "24M", "-c:a", "aac", "-ac", "2", "-b:a", "192k",
                "-movflags", "+faststart", str(movie)
            ], check=True)
    info = json.loads(subprocess.check_output([
        "ffprobe", "-v", "error", "-show_streams", "-of", "json", str(movie)]))
    video, audio = info["streams"]
    if (video["codec_name"] != "h264" or audio["codec_name"] != "aac"
            or (video["width"], video["height"]) != (1080, 1920)
            or not all(13.4 < float(s["duration"]) < 15 for s in (video, audio))):
        raise ValueError("Invalid compatibility copy")
    if visible(CLIP):
        dest = ROOT / "_site/compatible"
        dest.mkdir(exist_ok=True)
        shutil.copyfile(movie, dest / movie.name)


if __name__ == "__main__":
    main()
