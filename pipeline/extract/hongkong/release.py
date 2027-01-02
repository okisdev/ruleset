# /// script
# requires-python = ">=3.11"
# ///
"""Refresh compatible MTR and Transport Department releases as a single verified unit."""

import argparse
import csv
import gzip
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from html import unescape
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import urlopen

scripts = Path(__file__).resolve().parent
mtr = "https://opendata.mtr.com.hk/data/"
td = "https://static.data.gov.hk/td/"
sources = {
    name + ".csv": mtr + name + ".csv"
    for name in [
        "mtr_lines_and_stations",
        "light_rail_routes_and_stops",
        "mtr_lines_fares",
        "light_rail_fares",
        "airport_express_fares",
        "barrier_free_facility_category",
        "barrier_free_facilities",
    ]
}
sources.update(
    {
        "tram.json": td + "routes-fares-geojson/JSON_TRAM.json",
        "ptram.json": td + "routes-fares-geojson/JSON_PTRAM.json",
        "gtfs.zip": td + "pt-headway-tc/gtfs.zip",
    }
)


def read(folder, name):
    with gzip.open(folder / (name + ".json.gz")) as f:
        body = f.read(14 * 1024 * 1024 + 1)
        if len(body) > 14 * 1024 * 1024:
            raise ValueError(name)
        return json.loads(body)


def fetch(url, limit, attempts=4):
    for attempt in range(attempts):
        try:
            with urlopen(url, timeout=30) as response:
                if (
                    response.status != 200
                    or urlsplit(response.url).hostname != urlsplit(url).hostname
                ):
                    raise ValueError(url)
                return response.read(limit + 1)
        except (OSError, HTTPException) as error:
            refused = isinstance(error, HTTPError) and error.code < 500 and error.code != 429
            if refused or attempt + 1 == attempts:
                raise
            time.sleep(1.5 * 2**attempt)


def download(source, name):
    limit = 32 * 1024 * 1024 if name == "gtfs.zip" else 4 * 1024 * 1024
    raw = fetch(sources[name], limit)
    if not raw or len(raw) > limit:
        raise ValueError(name)
    (source / name).write_bytes(raw)


def rows(source, name):
    with (source / (name + ".csv")).open(encoding="utf-8-sig", newline="") as stream:
        return [{key: unescape(value) for key, value in row.items()} for row in csv.DictReader(stream)]


def facilities(source):
    categories = {
        x["Item_Code"]: [x["Facility_En"], x["Facility_Zh"]]
        for x in rows(source, "barrier_free_facility_category")
    }
    entries = rows(source, "barrier_free_facilities")
    found = {}
    for row in entries:
        code = row["Key"]
        if row["Value"] not in ("Y", "N") or code not in categories:
            raise ValueError("Unknown facility")
        if row["Value"] == "Y":
            found.setdefault(row["Station_No"], []).append(
                [code, row["AJTextEn"], row["AJTextZh"]]
            )
    if len(categories) != 36 or len(entries) < 3564 or len(found) < 95:
        raise ValueError("Incomplete accessibility data")
    return dict(categories=categories, stations=found)


def check(new, old):
    """What changes the stops, the lines or the pairs of a fare needs a person and another run of the map scripts."""
    if any(new[name] != old[name] for name in ["points", "patterns"]):
        raise ValueError("Review MTR identities and regenerate linked station geometry")
    surface, previous = new["surface"], old["surface"]
    if any(surface[k] != previous[k] for k in ["points", "patterns"]):
        raise ValueError("Review tram stops and regenerate paths")
    if any(set(new["fares"][k]["pairs"]) != set(table["pairs"]) for k, table in old["fares"].items()):
        raise ValueError("Review changed fare coverage")
    if (
        set(surface["frequencies"]) != set(previous["frequencies"])
        or sum(map(len, surface["frequencies"].values())) < 2800
    ):
        raise ValueError("Incomplete tram service")


def assemble(source, out, base):
    old = read(base, "release")
    today = datetime.now(timezone(timedelta(hours=8))).date().isoformat()
    for script, *more in (["network.py", today], ["trams.py"]):
        subprocess.run(
            [sys.executable, str(scripts / script), str(source), *more, "--folder", str(out)],
            check=True,
            timeout=80,
        )
    new, stored = [
        {name: read(folder, name) for name in ["points", "patterns", "surface", "fares"]}
        for folder in (out, base)
    ]
    check(new, stored)
    revision = dict(
        version=old["version"],
        sources={k: hashlib.sha256((source / k).read_bytes()).hexdigest() for k in sources},
        facilities=facilities(source),
    )
    if new["fares"] != stored["fares"]:
        revision["fares"] = new["fares"]
    if new["surface"] != stored["surface"]:
        revision["timetable"] = {k: new["surface"][k] for k in ["calendars", "frequencies"]}
    if revision == old:
        print("The Hong Kong release is current.")
        return
    if today < old["version"]:
        raise ValueError("Future Hong Kong release")
    revision["version"] = today
    raw = gzip.compress(
        json.dumps(
            revision, ensure_ascii=False, separators=(",", ":"), allow_nan=False
        ).encode(),
        mtime=0,
    )
    (base / "release.json.gz").write_bytes(raw)
    print("Updated the Hong Kong release.", today)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, nargs="?", help="folder with the releases, to work without the network")
    parser.add_argument("--folder", type=Path, default=scripts.parents[2] / ".cache/transport/hk-transit")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as work:
        source, out = Path(work) / "source", Path(work) / "extract"
        if args.source:
            source = args.source
        else:
            source.mkdir()
            with ThreadPoolExecutor(max_workers=3) as pool:
                list(pool.map(lambda name: download(source, name), sources))
        assemble(source, out, args.folder)
