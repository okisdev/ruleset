# /// script
# requires-python = ">=3.11"
# ///
"""Refresh and validate open Japan rail and tram schedules and fares as a single verified unit.

Without a folder it downloads the keyless CC BY 4.0 Toei ODPT endpoints, at a polite pace, and the open GTFS-JP feeds.
With --check-only it asks ODPT for four small answers instead of its bulk endpoints and changes nothing.
"""

from __future__ import annotations

import argparse
import gzip
import json
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from schedules import GTFS_API, GTFS_FEEDS, ODPT_API, StationMatcher, build_gtfs

SCRIPTS = Path(__file__).resolve().parent
TOEI = "odpt:operator=odpt.Operator:Toei"

TOEI_RAILWAYS = [
    "odpt.Railway:Toei.Asakusa",
    "odpt.Railway:Toei.Mita",
    "odpt.Railway:Toei.Shinjuku",
    "odpt.Railway:Toei.Oedo",
    "odpt.Railway:Toei.Arakawa",
    "odpt.Railway:Toei.NipporiToneri",
]
TOEI_CALENDARS = [
    "odpt.Calendar:Weekday",
    "odpt.Calendar:SaturdayHoliday",
    "odpt.Calendar:Saturday",
    "odpt.Calendar:Holiday",
]


def read_gz(path: Path):
    body = gzip.decompress(path.read_bytes())
    if len(body) > 14 * 1024 * 1024:
        raise ValueError(f"Oversized file: {path.name}")
    return json.loads(body)


def fetch(url: str, limit: int = 8 * 1024 * 1024, retries: int = 4) -> bytes:
    req = Request(url, headers={"User-Agent": "atlas-jp-rail-release/1.0"})
    orig_host = urlsplit(url).hostname
    for attempt in range(retries):
        try:
            with urlopen(req, timeout=30) as resp:
                final = urlsplit(resp.url)
                host_ok = final.hostname == orig_host or (
                    orig_host == "api.gtfs-data.jp"
                    and final.hostname is not None
                    and (final.hostname.endswith(".s3.amazonaws.com") or final.hostname.endswith(".gtfs-data.jp"))
                )
                if resp.status != 200 or final.scheme != "https" or not host_ok:
                    raise ValueError(f"Unexpected response for {url}: {resp.status} ({final.hostname})")
                raw = resp.read(limit + 1)
            if not raw or len(raw) > limit:
                raise ValueError(f"Empty or oversized response for {url}")
            return raw
        except (OSError, HTTPException) as err:
            code = err.code if isinstance(err, HTTPError) else None
            if attempt + 1 == retries or not (code is None or code == 429 or code >= 500):
                raise
            asked = err.headers.get("Retry-After") if code == 429 else None
            time.sleep(min(15.0, float(asked or 1.5 * 2**attempt)))
    raise RuntimeError(f"Failed to fetch {url}")


def download_gtfs(gtfs_dir: Path) -> None:
    gtfs_dir.mkdir(parents=True, exist_ok=True)

    def fetch_gtfs(feed: dict[str, str]) -> None:
        (gtfs_dir / feed["file"]).write_bytes(fetch(GTFS_API + feed["org_path"], limit=16 * 1024 * 1024))

    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(fetch_gtfs, GTFS_FEEDS))


def download_all(source: Path) -> None:
    odpt_dir = source / "odpt"
    odpt_dir.mkdir(parents=True)

    for name in ("Railway", "Station", "TrainType"):
        (odpt_dir / f"{name}.json").write_bytes(fetch(f"{ODPT_API}odpt:{name}?{TOEI}"))
        time.sleep(0.25)

    stations = json.loads((odpt_dir / "Station.json").read_text("utf-8"))

    # Polite sequential fetching avoids ODPT HTTP 429 rate limits.
    tt_rows: list[dict] = []
    for rw in TOEI_RAILWAYS:
        for cal in TOEI_CALENDARS:
            raw = fetch(f"{ODPT_API}odpt:TrainTimetable?odpt:railway={rw}&odpt:calendar={cal}", limit=16 * 1024 * 1024)
            tt_rows.extend(json.loads(raw))
            time.sleep(0.25)
    (odpt_dir / "TrainTimetable_full.json").write_text(
        json.dumps(tt_rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    fare_rows: list[dict] = []
    for sid in sorted({s["owl:sameAs"] for s in stations}):
        raw = fetch(f"{ODPT_API}odpt:RailwayFare?odpt:fromStation={sid}", limit=2 * 1024 * 1024)
        fare_rows.extend(json.loads(raw))
        time.sleep(0.25)
    (odpt_dir / "RailwayFare_full.json").write_text(
        json.dumps(fare_rows, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    download_gtfs(source / "gtfs")


def check_retention(feeds: list[dict], stored: list[dict]) -> list[str]:
    """The feeds with other content than before, when every one still has most of its stations, trips and fares."""
    now = {f["id"]: f for f in feeds}
    if set(now) != {f["id"] for f in stored}:
        raise ValueError(f"Feed set changed: {sorted(now)} vs {sorted(f['id'] for f in stored)}")
    for prev in stored:
        cur = now[prev["id"]]
        for field, share in (("matchedStations", 0.9), ("trips", 0.8), ("fares", 0.9 if prev["fares"] > 10 else 0)):
            if cur[field] < int(prev[field] * share):
                raise ValueError(f"{prev['id']} fell from {prev[field]} to {cur[field]} {field}")
    return [prev["id"] for prev in stored if now[prev["id"]]["sha256"] != prev["sha256"]]


def check_live(base: Path) -> None:
    counts = {}
    for name, least in (("Railway", 6), ("Station", 140), ("TrainType", 5), ("TrainInformation", 6)):
        counts[name] = len(json.loads(fetch(f"{ODPT_API}odpt:{name}?{TOEI}")))
        if counts[name] < least:
            raise ValueError(f"Incomplete Toei ODPT answer: {counts[name]} {name}")

    directory = read_gz(base / "directory.json.gz")
    services = read_gz(base / "network/services.json.gz")
    matcher = StationMatcher(directory)
    stored = read_gz(base / "schedules/index.json.gz")["feeds"]
    with tempfile.TemporaryDirectory() as work:
        download_gtfs(Path(work))
        feeds = [build_gtfs(x, Path(work) / x["file"], matcher, services, directory["lines"])[0] for x in GTFS_FEEDS]
    changed = check_retention([*feeds, *(f for f in stored if f["id"] == "toei")], stored)
    print(
        f"Japan open rail check passed: {counts['Railway']} Toei lines and {counts['Station']} stations answer, "
        f"{len(feeds)} GTFS-JP feeds are valid, {', '.join(changed) or 'none'} changed."
    )


def update(source: Path, base: Path, check_only: bool) -> None:
    today = datetime.now(timezone(timedelta(hours=9))).date().isoformat()
    with tempfile.TemporaryDirectory() as work:
        out = Path(work)
        (out / "network").mkdir()
        for name in ("directory", "network/services"):
            shutil.copyfile(base / f"{name}.json.gz", out / f"{name}.json.gz")
        subprocess.run(
            [sys.executable, str(SCRIPTS / "schedules.py"), str(source), today, "--folder", str(out)],
            check=True,
            timeout=120,
        )
        feeds = read_gz(out / "schedules/index.json.gz")["feeds"]
        changed = check_retention(feeds, read_gz(base / "schedules/index.json.gz")["feeds"])
        for feed in feeds:
            read_gz(out / "schedules" / (feed["file"] + ".gz"))
            if feed.get("fareFile"):
                read_gz(out / "fares" / (feed["fareFile"] + ".gz"))
        if not changed or check_only:
            print(f"Japan open rail feeds are valid, {', '.join(changed) or 'none'} changed.")
            return
        for part in ("schedules", "fares"):
            shutil.rmtree(base / part, ignore_errors=True)
            shutil.copytree(out / part, base / part)
        print(f"Updated Japan open rail schedules and fares ({today}): {', '.join(changed)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, nargs="?", help="folder with odpt/ and gtfs/, to work without the network")
    parser.add_argument("--check-only", action="store_true")
    parser.add_argument("--folder", type=Path, default=SCRIPTS.parents[2] / ".cache/transport/jp-rail")
    args = parser.parse_args()
    if args.source:
        update(args.source, args.folder, args.check_only)
    elif args.check_only:
        check_live(args.folder)
    else:
        with tempfile.TemporaryDirectory() as work:
            download_all(Path(work))
            update(Path(work), args.folder, False)
