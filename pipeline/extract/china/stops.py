"""The stops of a timetable edition, at the positions that the places of the network have."""

import gzip
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
STORED = ROOT / "data/generated/transport/cn-rail/places.json.gz"


def read(file):
    with gzip.open(file, "rt") as stream:
        return json.load(stream)


def stops_of(feed, places):
    """A stop can have a second telegraph code. Both lead to one stop, which its first code names."""
    first = json.loads((ROOT / "data/transport/cn-rail/aliases.json").read_text())
    positions = {
        code["value"]: place.get("position")
        for place in places
        for code in place["codes"]
        if code["scheme"] == "cr-telegraph" and "to" not in code
    }
    stops = {}
    for stop in feed["stops"]:
        code = first.get(stop["code"], stop["code"])
        stops[stop["code"]] = dict(id="cn-" + code.lower(), name=stop["name"], position=positions[code])
    return stops
