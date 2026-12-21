"""在本機同步美區 pCloud 分享資料夾，完成人物偵測後才重建相簿。"""
import argparse
import base64
from concurrent.futures import ThreadPoolExecutor, as_completed
import getpass
import io
import json
import os
from pathlib import Path
import random
import re
import subprocess
import sys
import time
from urllib.parse import parse_qs, urlsplit

from PIL import Image
import requests

TOOLS = Path(__file__).resolve().parent
API = "https://api.pcloud.com/"


def input_url():
    raw = os.getenv("PCLOUD_URL", "").strip()
    if not raw:
        if not sys.stdin.isatty():
            raise RuntimeError("請先設定 PCLOUD_URL。")
        raw = getpass.getpass("請貼上 pCloud 分享網址（輸入不顯示） ").strip()
    link = urlsplit(raw)
    codes = parse_qs(link.query).get("code", [])
    if (link.scheme != "https" or link.netloc.lower() != "u.pcloud.link"
            or link.path.rstrip("/") != "/publink/show"
            or len(codes) != 1 or not re.fullmatch(r"[a-zA-Z0-9_-]{8,256}", codes[0])):
        raise RuntimeError("請提供有效的美區 u.pcloud.link 分享網址。")
    return codes[0]


def safe_cache(directory):
    cache = directory.expanduser().resolve()
    for item in (cache, cache / "thumbs", cache / "meta.json", cache / "versions.json",
                 cache / "detections.jsonl"):
        if (item.resolve() != item or item.is_relative_to(TOOLS.parent)
                or any((p / ".git").exists() for p in (item, *item.parents))):
            raise RuntimeError("請使用 Git 專案以外的獨立快取目錄，且不要用符號連結。")
    (cache / "thumbs").mkdir(parents=True, exist_ok=True)
    return cache


def save(path, value):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(path)


def read_metadata(code):
    for retry in range(4):
        try:
            response = requests.get(API + "showpublink", params={"code": code},
                                    timeout=(10, 90), allow_redirects=False)
            response.raise_for_status()
            payload = response.json()
            if payload.get("result") == 0 and payload.get("metadata", {}).get("isfolder"):
                return payload
            raise RuntimeError("pCloud 無法讀取資料夾，請確認分享連結仍有效。")
        except requests.RequestException:
            if retry < 3:
                time.sleep(2 ** retry + random.random())
    raise RuntimeError("無法下載 pCloud 清單。請稍後重試。")


def photos(node):
    if node["isfolder"]:
        for child in node["contents"]:
            yield from photos(child)
    elif node.get("contenttype", "").startswith("image/"):
        yield str(int(node["fileid"])), str(int(node["hash"]))


def jpeg(data):
    with Image.open(io.BytesIO(data)) as im:
        if max(im.size) > 768:
            raise ValueError("縮圖尺寸異常")
        im.load()
        if im.format == "JPEG":
            return data
        buf = io.BytesIO()
        im.convert("RGB").save(buf, "JPEG", quality=91)
        return buf.getvalue()


def download(code, dest, batch):
    pending = set(batch)
    for retry in range(4):
        params = {"code": code, "fileids": ",".join(sorted(pending)),
                  "size": "384x384", "type": "jpg", "crop": "0"}
        try:
            with requests.get(API + "getpubthumbs", params=params, stream=True,
                              timeout=(10, 60), allow_redirects=False) as response:
                response.raise_for_status()
                for line in response.iter_lines(chunk_size=65536):
                    fields = line.split(b"|")
                    if len(fields) < 4 or fields[1] != b"0":
                        continue
                    key = fields[0].decode("ascii")
                    if key not in pending:
                        continue
                    try:
                        data = jpeg(base64.b64decode(fields[3].split(b",", 1)[-1], validate=True))
                    except (ValueError, OSError, Image.DecompressionBombError):
                        continue
                    tmp = dest / (key + ".part")
                    tmp.write_bytes(data)
                    tmp.replace(dest / (key + ".jpg"))
                    pending.remove(key)
        except requests.RequestException:
            pass
        if not pending:
            break
        if retry < 3:
            time.sleep(3 * 2 ** retry + random.random())
    return set(batch) - pending


def stamp(dest, key):
    st = (dest / (key + ".jpg")).stat()
    return f"{st.st_size}-{st.st_mtime_ns}-1"


def sync_thumbs(cache, code, images):
    dest = cache / "thumbs"
    index = cache / "versions.json"
    old = json.loads(index.read_text(encoding="utf-8")) if index.is_file() else {}
    current = {k: old[k] for k, v in images.items() if k in old
               and (dest / (k + ".jpg")).is_file() and old[k] == [v, stamp(dest, k)]}
    todo = sorted(images.keys() - current.keys())
    print(f"圖片共 {len(images)} 張，需下載 {len(todo)} 張縮圖。", flush=True)
    save(index, current)
    with ThreadPoolExecutor(max_workers=6) as pool:
        jobs = [pool.submit(download, code, dest, todo[i:i+25]) for i in range(0, len(todo), 25)]
        for i, job in enumerate(as_completed(jobs), 1):
            for k in job.result():
                current[k] = [images[k], stamp(dest, k)]
            if i % 10 == 0 or i == len(jobs):
                save(index, current)
                print(f"已備妥 {len(current)}/{len(images)} 張縮圖。", flush=True)
    if len(current) != len(images):
        raise RuntimeError("部分縮圖未下載成功，請重跑同步程式續傳。")
    return {k + ".jpg": entry[1] for k, entry in current.items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", required=True, type=Path, help="Git 專案外的專用快取目錄")
    cache = safe_cache(parser.parse_args().cache)
    code = input_url()
    data = read_metadata(code)
    images = dict(photos(data["metadata"]))
    if not images:
        raise RuntimeError("未找到任何圖片。請檢查分享資料夾。")
    expected = sync_thumbs(cache, code, images)
    results = cache / "detections.jsonl"
    env = os.environ.copy()
    env.pop("PCLOUD_URL", None)
    subprocess.run([sys.executable, TOOLS / "detector" / "detect.py", cache / "thumbs",
                    results, "--all-bodies", "--jobs", "4"], env=env, check=True)
    # detect.py 會寫入逐張錯誤並繼續，必須核對最近一次辨識與快取版本。
    latest = {}
    with results.open(encoding="utf-8") as rows:
        for line in rows:
            row = json.loads(line)
            latest[row["file"]] = None if "error" in row else row["stamp"]
    if any(latest.get(name) != version for name, version in expected.items()):
        raise RuntimeError("部分圖片偵測失敗，相簿尚未更新。請重跑同步程式。")
    save(cache / "meta.json", data)
    env["PCLOUD_URL"] = f"https://u.pcloud.link/publink/show?code={code}"
    subprocess.run([sys.executable, TOOLS / "build.py", "--cache", cache], env=env, check=True)


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as exc:
        sys.exit(str(exc))
    except Exception as exc:
        sys.exit(f"同步中止（{type(exc).__name__}）。請確認網路、磁碟空間及套件版本。")
