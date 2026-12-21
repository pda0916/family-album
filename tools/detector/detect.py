"""本機人物偵測。模型來源、授權及執行方式見 README.md。"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import time
from urllib.request import urlopen

import cv2
import numpy as np
import onnxruntime as ort


HERE = Path(__file__).resolve().parent
WEIGHTS = {
    "face_detection_yunet_2023mar.onnx": "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4",
    "object_detection_nanodet_2022nov.onnx": "4b82da9944b88577175ee23a459dce2e26e6e4be573def65b1055dc2d9720186",
}
MEAN = np.array([103.53, 116.28, 123.675], np.float32).reshape(3, 1, 1)
STD = np.array([57.375, 57.12, 58.395], np.float32).reshape(3, 1, 1)
BINS = np.arange(8, dtype=np.float32)


def load_model(name):
    path = HERE / name
    if not path.is_file():
        repo = name.rsplit("_", 1)[0]
        url = f"https://huggingface.co/opencv/{repo}/resolve/main/{name}"
        with urlopen(url, timeout=60) as src:
            data = src.read(5_000_000)
        if hashlib.sha256(data).hexdigest() != WEIGHTS[name]:
            raise ValueError(f"模型驗證失敗 {name}")
        path.write_bytes(data)
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != WEIGHTS[name]:
        raise ValueError(f"模型驗證失敗 {name}")
    options = ort.SessionOptions()
    options.log_severity_level = 3
    options.intra_op_num_threads = options.inter_op_num_threads = 1
    return ort.InferenceSession(data, options, providers=["CPUExecutionProvider"])


def prepare(bgr, side):
    """Letterbox without stretching and retain dimensions for box inversion."""
    h, w = bgr.shape[:2]
    scale = side / max(h, w)
    dw, dh = max(1, round(w * scale)), max(1, round(h * scale))
    left, top = (side - dw) // 2, (side - dh) // 2
    padded = np.zeros((side, side, 3), np.uint8)
    padded[top:top+dh, left:left+dw] = cv2.resize(bgr, (dw, dh))
    return cv2.dnn.blobFromImage(padded), (left, top, dw, dh)


def normalized(boxes, transform, overlap):
    if not boxes:
        return []
    left, top, dw, dh = transform
    coords = np.concatenate(boxes)
    coords[:, :4] -= [left, top, left, top]
    coords[:, :4] /= [dw, dh, dw, dh]
    coords[:, :4] = coords[:, :4].clip(0, 1)
    coords[:, 2:4] -= coords[:, :2]
    coords = coords[(coords[:, 2] > 0.003) & (coords[:, 3] > 0.003)]
    if not len(coords):
        return []
    ids = cv2.dnn.NMSBoxes(coords[:, :4].tolist(), coords[:, 4].tolist(), 0., overlap)
    return coords[np.asarray(ids).ravel()].astype(float).round(5).tolist()


class Detector:
    """Share a single Detector between threads. Input is encoded image bytes."""

    def __init__(self, all_bodies=False):
        cv2.setNumThreads(1)
        self.face, self.body = map(load_model, WEIGHTS)
        self.all_bodies = all_bodies

    def faces(self, img):
        blob, transform = prepare(img, 640)
        predictions = self.face.run(None, {"input": blob})
        boxes = []
        for i, stride in enumerate((8, 16, 32)):
            prob = np.sqrt(predictions[i][0, :, 0] * predictions[i+3][0, :, 0])
            ids = np.flatnonzero(prob >= .76)
            if ids.size:
                cy, cx = np.divmod(ids, 640 // stride)
                params = predictions[i+6][0, ids]
                center = (np.column_stack((cx, cy)) + params[:, :2]) * stride
                half_size = np.exp(params[:, 2:]) * (.5 * stride)
                boxes.append(np.column_stack((center-half_size, center+half_size, prob[ids])))
        return normalized(boxes, transform, .3)

    def bodies(self, img):
        blob, transform = prepare(img, 416)
        blob -= MEAN
        blob /= STD
        predictions = self.body.run(None, {"input.1": blob})
        boxes = []
        for i, stride in enumerate((8, 16, 32)):
            classes = predictions[i][0]
            # COCO class 0 is person. Exclude stronger non-person detections.
            ids = np.flatnonzero(classes[:, 0] >= .37)
            ids = ids[classes[ids].argmax(axis=1) == 0]
            if ids.size:
                cy, cx = np.divmod(ids, 416 // stride)
                centers = np.column_stack((cx, cy)) * stride + (stride - 1) / 2
                logits = predictions[i+3][0, ids].reshape(-1, 4, 8)
                weights = np.exp(logits - logits.max(axis=-1, keepdims=True))
                dist = (weights @ BINS) / weights.sum(axis=-1) * stride
                boxes.append(np.column_stack((centers-dist[:, :2], centers+dist[:, 2:], classes[ids, 0])))
        return normalized(boxes, transform, .5)

    def classify(self, data):
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            raise ValueError("無法解碼照片")
        faces = self.faces(img)
        bodies = self.bodies(img) if self.all_bodies or not faces else []
        person = bool(faces) or any(
            score >= .45 and w*h >= .006 for x, y, w, h, score in bodies)
        return {
            "person": person,
            "score": max((box[-1] for box in faces+bodies), default=0.),
            "face_count": len(faces),
            "faces": faces, "bodies": bodies,
            "width": img.shape[1], "height": img.shape[0],
        }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--jobs", type=int, default=4)
    parser.add_argument("--all-bodies", action="store_true")
    args = parser.parse_args()
    if not args.source.is_dir() or args.jobs < 1:
        parser.error("請提供照片資料夾與正整數工作數")

    done = {}
    dest = args.output
    if dest.is_file():
        with dest.open("r+b") as f:
            for line in f:
                if not line.endswith(b"\n"):
                    f.truncate(f.tell()-len(line))
                    break
                row = json.loads(line)
                if "error" not in row:
                    done[row["file"]] = row["stamp"]

    todo = []
    for path in sorted(args.source.rglob("*")):
        if path.suffix.lower() in (".jpg", ".jpeg", ".webp", ".png") and path.is_file():
            name = path.relative_to(args.source).as_posix()
            st = path.stat()
            stamp = f"{st.st_size}-{st.st_mtime_ns}-{int(args.all_bodies)}"
            if done.get(name) != stamp:
                todo.append((name, stamp))

    print(f"Pending: {len(todo)}", flush=True)
    if not todo:
        dest.parent.mkdir(exist_ok=True, parents=True)
        dest.touch(exist_ok=True)
        return
    model = Detector(args.all_bodies)

    def inspect(item):
        name, stamp = item
        row = {"file": name, "stamp": stamp}
        try:
            row.update(model.classify((args.source / name).read_bytes()))
        except (OSError, ValueError, cv2.error) as e:
            row.update(error=str(e), person=False)
        return row

    start = time.perf_counter()
    found = errors = 0
    dest.parent.mkdir(exist_ok=True, parents=True)
    with dest.open("a", encoding="utf-8", buffering=1) as out, ThreadPoolExecutor(args.jobs) as pool:
        for j in range(0, len(todo), 128):
            for i, row in enumerate(pool.map(inspect, todo[j:j+128]), j+1):
                print(json.dumps(row, ensure_ascii=False, separators=(",", ":")), file=out)
                found += int(row["person"])
                errors += int("error" in row)
                if i % 100 == 0 or i == len(todo):
                    print(f"{i}/{len(todo)}  selected={found}  errors={errors}  "
                          f"{i/(time.perf_counter()-start):.1f} images/s", flush=True)


if __name__ == "__main__":
    main()
