"""Compare local thumbnails by composition, perceptual hash and color at multiple scales."""
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import math

import cv2
import numpy as np

THRESHOLD = 0.80


def unit(values):
    a = np.asarray(values, dtype=np.float32).reshape(-1)
    return a / max(float(np.linalg.norm(a)), 1e-6)


def descriptor(path):
    image = cv2.imdecode(np.fromfile(str(path), np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError("無法讀取縮圖，請重新同步。")
    small = cv2.resize(image, (96, 96), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).astype(np.float32)
    color = cv2.cvtColor(small, cv2.COLOR_BGR2YCrCb)
    # Hamming similarity of low-frequency hashes at two resolutions.
    cosines = cv2.dct(cv2.resize(gray, (32, 32), interpolation=cv2.INTER_AREA))
    parts = []
    for n in (8, 12):
        ac = cosines[:n, :n].flatten()[1:]
        signs = np.where(ac > np.median(ac), 1, -1)
        parts.append(unit(signs) * math.sqrt(.06))
    # Correlation of light/dark patterns, mapped to [0,1] like the hash scores.
    for n in (8, 16):
        light = cv2.resize(gray, (n, n), interpolation=cv2.INTER_AREA)
        parts.append(unit(light - light.mean()) * math.sqrt(.09))
    parts.append(np.array([math.sqrt(.30)], dtype=np.float32))
    # Palette and local colors. Square-root histograms measure distribution overlap.
    hist = cv2.calcHist([color], [0, 1, 2], None, [8, 8, 8], [0, 256, 64, 192, 64, 192])
    parts.append(unit(np.sqrt(hist)) * math.sqrt(.18))
    cells = cv2.resize(color, (5, 5), interpolation=cv2.INTER_AREA).astype(np.float32)
    for channel, scale, start, stop in [(0, 30, 0, 256), (1, 11, 64, 192), (2, 11, 64, 192)]:
        centers = np.arange(start, stop + scale, scale, dtype=np.float32)
        distances = (cells[:, :, channel, None] - centers) / scale
        parts.append(unit(np.exp(-.5 * distances**2)) * math.sqrt(.22 / 3))
    # Prefer sharp, well-lit frames, without letting texture outweigh person quality.
    detail = cv2.Laplacian(cv2.GaussianBlur(gray, (3, 3), .65), cv2.CV_32F).var()
    quality = min(40., 6 * math.log1p(float(detail))) - abs(float(gray.mean()) - 126) / 6
    return unit(np.concatenate(parts)), quality


def describe(paths):
    with ThreadPoolExecutor(max_workers=4) as pool:
        features, quality = zip(*pool.map(descriptor, paths))
    return np.stack(features), np.asarray(quality)


def points(path):
    image = cv2.imdecode(np.fromfile(str(path), np.uint8), cv2.IMREAD_COLOR)
    h, w = image.shape[:2]
    orb = cv2.ORB_create(nfeatures=360, fastThreshold=12, edgeThreshold=18, patchSize=29)
    keys, descriptors = orb.detectAndCompute(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), None)
    xy = np.array([f.pt for f in keys], np.float32)
    small = cv2.resize(image, (w // 4, h // 4), interpolation=cv2.INTER_AREA)
    return xy, descriptors, small


def aligned_score(left, right):
    """Match nearby viewpoints only when the alignment has sufficient support."""
    a, u, x = left
    b, v, y = right
    if u is None or v is None or min(len(u), len(v)) < 16:
        return 0.
    matches = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(u, v, k=2)
    good = [m for m, n in matches if m.distance < .78 * n.distance]
    if len(good) < 10:
        return 0.
    pa = a[[m.queryIdx for m in good]]
    pb = b[[m.trainIdx for m in good]]
    transform, mask = cv2.estimateAffinePartial2D(pa, pb, ransacReprojThreshold=5, maxIters=160)
    if (transform is None or mask.sum() < 10 or not .60 <= transform[0, 0] <= 1.65
            or abs(transform[1, 0]) > .4):
        return 0.
    h, w = y.shape[:2]
    transform[:, 2] /= 4
    moved = cv2.warpAffine(x, transform, (w, h))
    valid = cv2.warpAffine(np.ones(x.shape[:2], np.uint8), transform, (w, h)).astype(bool)
    area = np.prod(x.shape[:2]) * np.linalg.det(transform[:, :2])
    overlap = min(valid.mean(), valid.sum() / area)
    if overlap < .48:
        return 0.
    first = cv2.GaussianBlur(moved, (5, 5), 1.05)[valid].astype(np.float32)
    second = cv2.GaussianBlur(y, (5, 5), 1.05)[valid].astype(np.float32)
    l, r = first - first.mean(), second - second.mean()
    correlation = float((l * r).sum() / max(np.linalg.norm(l) * np.linalg.norm(r), 1.))
    closeness = float(np.exp(-np.mean(np.abs(first - second)) / 69))
    return .42 * max(correlation, 0.) + .35 * closeness + .13 * overlap + .1 * min(1., mask.sum() / 48)


def aligned_matches(rows, paths):
    days = defaultdict(list)
    for i, row in enumerate(rows):
        days[row[1]].append(i)

    def compare(pair):
        i, j = pair
        return float(aligned_score(features[i], features[j]))

    matches = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        features = list(pool.map(points, paths))
        for day in days.values():
            pairs = [(i, j) for pos, i in enumerate(day) for j in day[pos + 1:]]
            for pair, score in zip(pairs, pool.map(compare, pairs)):
                if score >= THRESHOLD:
                    matches[pair] = score
    return matches


def choose_unique(rows, vectors, quality, priority=(), aligned=None):
    """Greedily choose best frames and drop only direct matches to a retained photo."""
    priority = set(priority)
    order = sorted(range(len(rows)), key=lambda i: (
        rows[i][0] in priority, rows[i][-1] + quality[i], rows[i][3], -i
    ), reverse=True)
    redundant = {}
    neighbors = defaultdict(list)
    for (i, j), score in (aligned or {}).items():
        if score >= THRESHOLD:
            neighbors[i].append((j, score))
            neighbors[j].append((i, score))
    # Use bounded memory for large libraries. Never discard on transitive similarity.
    for offset in range(0, len(order), 192):
        block = order[offset:offset + 192]
        scores = vectors[block] @ vectors.T
        for i, sim in zip(block, scores):
            if i in redundant:
                continue
            for j, score in neighbors[i]:
                sim[j] = max(sim[j], score)
            for j in np.flatnonzero(sim >= THRESHOLD):
                if i != j:
                    redundant.setdefault(int(j), (i, float(sim[j])))
    return redundant
