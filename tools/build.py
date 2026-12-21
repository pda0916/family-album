"""Export selected public WebP photos and a dated index from a local detector cache."""
import argparse
import base64
from collections import Counter
import datetime as dt
import json
import io
import shutil
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
import re
import sys

import requests
from PIL import Image
from sync import input_url, safe_cache, stamp, save
from selection import group_flag, public_id, visible
from similarity import aligned_matches, choose_unique, describe



def images(branch):
    if branch["isfolder"]:
        for child in branch.get("contents", []):
            yield from images(child)
    elif branch.get("contenttype", "").startswith("image/"):
        yield child_record(branch)


def child_record(item):
    name = item["name"]
    match = re.match(r"(\d{4}-\d{2}-\d{2})(?:[ T](\d\d)-(\d\d)-(\d\d))?", name)
    if match:
        date = match[1]
        time = "".join(s or "00" for s in match.groups()[1:])
    else:
        if not item.get("exifdatetime"):
            return str(item["fileid"]), "", "", item
        when = dt.datetime.fromtimestamp(item["exifdatetime"], dt.timezone(dt.timedelta(hours=8)))
        date, time = when.strftime("%Y-%m-%d"), when.strftime("%H%M%S")
    dt.date.fromisoformat(date)
    return str(item["fileid"]), date, time, item


def choose(item, detections):
    """Favor real photographic subjects over tiny bystanders, posters and UI."""
    if (item["contenttype"] == "image/png" or
            min(detections["width"], detections["height"]) < 172 or
            (not item.get("exifdatetime") and
             (item.get("width"), item.get("height")) in {
                 (750,1334), (1334,750), (1170,2532), (2532,1170)})):
        return "screen"
    if not detections["person"]:
        return "none"
    f = [b for b in detections["faces"] if b[4] >= .82 and b[2]*b[3] >= .0016]
    b = [b for b in detections["bodies"] if b[4] >= .53 and b[2]*b[3] >= .021]
    face = any(r[4] >= .89 and r[2]*r[3] >= .0035 for r in f)
    body = any(r[4] >= (.60 if item.get("exifdatetime") else .66)
               and r[2]*r[3] >= .046 for r in b)
    if not (face or (f and b) or body or len(f) >= 2 and f[0][4] >= .88):
        return "uncertain"
    focus = f[:5] or b[:3]
    centers = [(x+w/2, y+h*(.46 if f else .32)) for x,y,w,h,_ in focus]
    x = round(sum(c[0] for c in centers)*100/len(centers))
    y = round(sum(c[1] for c in centers)*100/len(centers))
    score = (3*min(3,len(f)) + 1.4*min(2,len(b))
             + max((min(.24,r[3])*18 for r in f),default=0)
             + (1.5 if detections["width"] >= detections["height"] else 0)
             + (1 if item.get("exifdatetime") else 0) + detections["score"])
    return int(max(len(f), len(b)) >= 2), x, y, round(score*10)


def fetch_batch(code, batch, size, files):
    pending = set(batch)
    for attempt in range(4):
        params = dict(code=code, fileids=",".join(sorted(pending)), crop=0,
                      size=f"{size}x{size}", type="jpg")
        try:
            with requests.get("https://api.pcloud.com/getpubthumbs", params=params,
                              timeout=(10, 75), stream=True, allow_redirects=False) as resp:
                resp.raise_for_status()
                for line in resp.iter_lines(chunk_size=98304):
                    parts = line.split(b"|")
                    if len(parts) < 4 or parts[1] != b"0":
                        continue
                    k = parts[0].decode("ascii")
                    if k not in pending:
                        continue
                    try:
                        raw = base64.b64decode(parts[3].split(b",", 1)[-1], validate=True)
                        with Image.open(io.BytesIO(raw)) as src:
                            if max(src.size) > size:
                                continue
                            photo = src.convert("RGB")
                            photo.info.clear()
                            tmp = files[k].with_suffix(".part")
                            photo.save(tmp, "WEBP", quality=85 if size == 1600 else 78,
                                       method=2, exif=b"", icc_profile=None)
                            tmp.replace(files[k])
                        pending.remove(k)
                    except (OSError, ValueError, Image.DecompressionBombError):
                        continue
        except requests.RequestException:
            pass
        if not pending:
            return len(batch)
        if attempt < 3:
            time.sleep(3 * (attempt + 1))
    sys.exit("部分照片未下載成功，請重試。請勿發布未完成的相簿。")


def export(cache, code, rows, features, hashes):
    ids = [r[0] for r in rows]
    names = {k: public_id(k) for k in ids}
    if len(set(names.values())) != len(ids):
        sys.exit("照片代號重複，已停止匯出。")
    data = dict(rows=[[names[k], date, "", m, x, y, rank] for k, date, _, m, x, y, rank in rows],
                features=[[names[k], title, y, x] for k, title, y, x in features])
    featured = {f[0] for f in features}
    public, store = cache / "public", cache / "webp-v1"
    dest = public / "photos"
    for folder in (public, store, dest):
        if folder.resolve() != folder or (folder / ".git").exists():
            sys.exit("請使用專案外的獨立目錄，且不要用符號連結。")
    public.mkdir(exist_ok=True)
    store.mkdir(exist_ok=True)
    # Private cache keys include the source revision and preview size.
    files, jobs = {}, []
    for size, batch_size in ((1600, 1), (1120, 12)):
        missing = []
        for k in ids:
            if (size == 1600) != (k in featured):
                continue
            path = store / f"{names[k]}-{hashes[k]}-{size}.webp"
            if path.is_symlink() or path.with_suffix(".part").is_symlink():
                sys.exit("快取檔案不可使用符號連結。")
            files[k] = path
            if not path.is_file() or not path.stat().st_size:
                missing.append(k)
        jobs.extend((missing[i:i+batch_size], size) for i in range(0, len(missing), batch_size))
    done = len(ids) - sum(len(batch) for batch, _ in jobs)
    with ThreadPoolExecutor(max_workers=8) as pool:
        tasks = [pool.submit(fetch_batch, code, batch, size, files) for batch, size in jobs]
        for i, task in enumerate(as_completed(tasks), 1):
            done += task.result()
            if i % 10 == 0 or i == len(tasks):
                print(f"照片已備妥 {done}/{len(ids)}", flush=True)
    # Only the new selection enters public/photos. Previous exports remain private.
    with tempfile.TemporaryDirectory(dir=cache, prefix="staging-") as folder:
        fresh = Path(folder) / "photos"
        fresh.mkdir()
        for k in ids:
            shutil.copyfile(files[k], fresh / (names[k] + ".webp"))
        save(fresh / "album.json", data)
        if dest.exists():
            backup = Path(tempfile.mkdtemp(dir=cache, prefix="previous-")) / "photos"
            dest.rename(backup)
        fresh.rename(dest)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--cache", type=Path, required=True)
    cache = safe_cache(p.parse_args().cache)
    code = input_url()
    meta = json.loads((cache/"meta.json").read_text(encoding="utf8"))["metadata"]
    result = {}
    for line in (cache/"detections.jsonl").read_text(encoding="utf8").splitlines():
        row = json.loads(line)
        result[row["file"]] = row
    manual = cache / "curation.json"
    settings = json.loads(manual.read_text(encoding="utf8")) if manual.exists() else {}
    exclude = set(map(str, settings.get("exclude", [])))
    picks = set(settings.get("picks", []))
    rows, report, hashes = [], Counter(), {}
    for id_,date,time,item in images(meta):
        if not re.fullmatch(r"[0-9]+", id_):
            sys.exit("無效的照片代號。")
        hashes[id_] = int(item["hash"])
        d = result.get(id_+".jpg",{})
        if "error" in d or d.get("stamp") != stamp(cache/"thumbs",id_):
            sys.exit("偵測資料不完整或版本不符。請先同步。")
        chosen = choose(item,d)
        if id_ in exclude or not date or not visible(public_id(id_)):
            report["excluded"] += 1
        elif isinstance(chosen,str):
            report[chosen] += 1
        else:
            multi,x,y,rank = chosen
            multi = group_flag(public_id(id_), multi)
            rows.append([id_,date,time,multi,x,y,255 if id_ in picks else rank])
            report["selected"] += 1
    rows.sort(key=lambda r:(r[1],r[2],r[0]),reverse=True)
    if len(rows) > 1:
        paths = [cache / "thumbs" / (row[0] + ".jpg") for row in rows]
        vectors, quality = describe(paths)
        matches = aligned_matches(rows, paths)
        priority = {s[0] for s in settings.get("features", [])}
        redundant = choose_unique(rows, vectors, quality, priority, matches)
        report["similar"] = len(redundant)
        rows = [row for i, row in enumerate(rows) if i not in redundant]
        report["selected"] = len(rows)
    ids = {r[0] for r in rows}
    features = [s for s in settings.get("features",[]) if s[0] in ids]
    export(cache, code, rows, features, hashes)
    report["days"] = len({r[1] for r in rows})
    report["group"] = sum(r[3] for r in rows)
    report["years"] = dict(Counter(r[1][:4] for r in rows))
    report["features"] = len(features)
    save(cache/"summary.json",dict(report))
    print(json.dumps(dict(report)))
    print("已產生可公開的 public/photos。請勿上傳快取目錄中的其他檔案。")


if __name__ == "__main__":
    main()
