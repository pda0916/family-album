"""Add reviewed removals to the local exclusion list before publishing."""

from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit


ENDPOINT = "https://family-archive-catalog-amh7q.pda0916.chatgpt.site/api/removed"
EXCLUSIONS = Path(__file__).with_name("exclude.sha256")
MAX_RESPONSE = 8 * 1024 * 1024


def validate(values):
    if not isinstance(values, list) or not all(
        isinstance(value, str) and re.fullmatch(r"[0-9a-f]{64}", value)
        for value in values
    ):
        raise ValueError("Invalid exclusion list")
    return set(values)


def fetch_removals():
    url = urlsplit(ENDPOINT)
    if url.scheme != "https" or not url.hostname or url.username is not None:
        raise ValueError("Invalid endpoint")
    headers = {"Accept": "application/json", "Cache-Control": "no-cache"}
    token = os.environ.get("ALBUM_READ_TOKEN")
    if token:
        if not re.fullmatch(r"[!-~]+", token):
            raise ValueError("Invalid token format")
        headers["OAI-Sites-Authorization"] = "Bearer " + token

    # A single HTTPS request, with no redirect handling or credential forwarding.
    connection = HTTPSConnection(url.hostname, url.port, timeout=30)
    try:
        connection.request("GET", url.path, headers=headers)
        response = connection.getresponse()
        if response.status != 200:
            raise ValueError("Removal request failed")
        body = response.read(MAX_RESPONSE + 1)
        if len(body) > MAX_RESPONSE:
            raise ValueError("Removal list too large")
    finally:
        connection.close()
    payload = json.loads(body.decode("utf-8"))
    if not isinstance(payload, dict):
        raise ValueError("Invalid response")
    return validate(payload.get("removed"))


def apply_removals():
    incoming = fetch_removals()
    existing = validate(EXCLUSIONS.read_text(encoding="ascii").split())
    added = incoming - existing
    if not added:
        return 0
    content = "\n".join(sorted(existing | added)) + "\n"
    tmp = NamedTemporaryFile(dir=EXCLUSIONS.parent, delete=False)
    pending = Path(tmp.name)
    try:
        with tmp:
            tmp.write(content.encode("ascii"))
        pending.replace(EXCLUSIONS)
    finally:
        pending.unlink(missing_ok=True)
    return len(added)


def main():
    try:
        count = apply_removals()
    except Exception:
        # Exceptions can include request headers, response data or other secrets.
        print("Unable to apply photo removals. Stopping publication.", file=sys.stderr)
        return 1
    print(f"Added {count} photo exclusions.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
