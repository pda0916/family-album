"""Apply manual photo exclusions at both local sync and Pages assembly."""
from hashlib import sha256
from pathlib import Path

SKIP = frozenset(Path(__file__).with_name('exclude.sha256').read_text(encoding='ascii').split())
if not all(len(v) == 64 and all(c in '0123456789abcdef' for c in v) for v in SKIP):
    raise ValueError("Invalid photo exclusion list")


def visible(name):
    return sha256(name.encode("ascii")).hexdigest() not in SKIP


def public_id(file_id):
    return sha256(("family-photo-v1-" + file_id).encode("ascii")).hexdigest()[:16]


# Image-specific corrections take priority over approximate person counts.
REVIEWED_COUNTS = {
    "4aa2b48483dd6edb4cd8776c0f92ab5a5e0b028fae5d11238786eff52356a825": 0,
}


def group_flag(name, predicted):
    return REVIEWED_COUNTS.get(sha256(name.encode("ascii")).hexdigest(), predicted)


def filter_index(data):
    rows = []
    for old in data["rows"]:
        if visible(old[0]):
            row = list(old)
            row[3] = group_flag(row[0], row[3])
            rows.append(row)
    return {"rows": rows, "features": [f for f in data["features"] if visible(f[0])]}
