"""Reuse verified sections and repair failed short sections from an approved source."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import re
import sys
from tempfile import TemporaryDirectory
import time
from urllib.request import Request, urlopen

from long_video import API, check, encode, portions, selected


def source_range(url, start, end, size=None):
    for retry in range(5):
        try:
            request = Request(url, headers={"Range": f"bytes={start}-{end}"})
            with urlopen(request, timeout=80) as src:
                match = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", src.headers.get("Content-Range", ""))
                if src.status != 206 or not match or tuple(map(int, match.groups()[:2])) != (start, end):
                    raise ValueError
                data = src.read(end-start+2)
                if len(data) != end-start+1 or (size and int(match[3]) != size):
                    raise ValueError
                return data, int(match[3])
        except (ValueError, OSError):
            if retry == 4:
                raise RuntimeError("Cannot read verified media range") from None
            time.sleep(2 * (retry+1))


def repair(folder):
    for key, (alias, length) in selected().items():
        missing = []
        for start, seconds, last in portions(length):
            part = folder / f"{key}-{start}.mov"
            if part.is_file():
                check(part, seconds, last)
            else:
                missing.append(start)
        if not missing:
            continue
        url = API+"play/"+alias
        size = source_range(url, 0, 1023)[1]
        if size > 2_000_000_000:
            raise ValueError("Retry the original workflow for larger movies")
        print(f"Restoring {len(missing)} missing sections of a {length}s movie", flush=True)
        step = 16*1024*1024
        with TemporaryDirectory() as temp, ThreadPoolExecutor(max_workers=4) as pool:
            path = Path(temp)/"source.mov"
            def receive(offset):
                return source_range(url, offset, min(offset+step, size)-1, size)[0]
            with path.open("wb") as dest:
                for data in pool.map(receive, range(0, size, step)):
                    dest.write(data)
            if path.stat().st_size != size:
                raise ValueError("Incomplete source")
            for start in missing:
                encode(folder, key, start, local=path)


if __name__ == "__main__":
    repair(Path(sys.argv[1]))
