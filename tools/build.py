"""Build the private album index from the local detector cache."""
import argparse
import base64
from collections import Counter
import datetime as dt
import json
import os
from pathlib import Path
import re
import secrets
import sys

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sync import input_url, safe_cache, stamp, save

ROOT = Path(__file__).resolve().parents[1]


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


def private_key(cache):
    path = cache / "album.key"
    if not path.exists():
        if (ROOT / "album.bin").exists():
            sys.exit("此專案已有相簿。請先將原相簿專屬連結中 #k= 後的 43 個字元存入快取的 album.key。")
        path.write_text(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("="),
                        encoding="ascii")
    key = path.read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{43}", key):
        sys.exit("album.key 格式不符。")
    return key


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
    exclude = set(settings.get("exclude", []))
    picks = set(settings.get("picks", []))
    rows, report = [], Counter()
    for id_,date,time,item in images(meta):
        d = result.get(id_+".jpg",{})
        if "error" in d or d.get("stamp") != stamp(cache/"thumbs",id_):
            sys.exit("偵測資料不完整或版本不符。請先同步。")
        chosen = choose(item,d)
        if id_ in exclude or not date:
            report["excluded"] += 1
        elif isinstance(chosen,str):
            report[chosen] += 1
        else:
            multi,x,y,rank = chosen
            rows.append([id_,date,time,multi,x,y,255 if id_ in picks else rank])
            report["selected"] += 1
    if not rows:
        sys.exit("找不到符合條件的照片。")
    rows.sort(key=lambda r:(r[1],r[2],r[0]),reverse=True)
    ids = {r[0] for r in rows}
    features = [s for s in settings.get("features",[]) if s[0] in ids]
    payload = json.dumps({"code":code,"rows":rows,"features":features},
                         ensure_ascii=False,separators=(",",":")).encode()
    key = private_key(cache)
    aes = AESGCM(base64.urlsafe_b64decode(key+"="))
    path = ROOT/"album.bin"
    if path.is_file():
        old = path.read_bytes()
        try:
            prev = aes.decrypt(old[:12],old[12:],None)
        except Exception:
            sys.exit("無法用這把金鑰開啟原相簿，已保留原檔。")
    else:
        prev = None
    if prev != payload:
        iv = secrets.token_bytes(12)
        data = iv + aes.encrypt(iv,payload,None)
        assert aes.decrypt(iv,data[12:],None) == payload
        tmp = path.with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(path)
    report["days"] = len({r[1] for r in rows})
    report["group"] = sum(r[3] for r in rows)
    report["years"] = dict(Counter(r[1][:4] for r in rows))
    report["features"] = len(features)
    save(cache/"summary.json",dict(report))
    print(json.dumps(dict(report)))
    print("相簿金鑰已存於快取資料夾的 album.key，請妥善保管。")


if __name__ == "__main__":
    main()
