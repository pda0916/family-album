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


def filter_index(data):
    return {field: [r for r in data[field] if visible(r[0])] for field in ("rows", "features")}
