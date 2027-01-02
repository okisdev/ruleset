# /// script
# requires-python = ">=3.11"
# ///
"""Cross check Transport Department stop sequences and headways for trams and the Peak Tram."""

import argparse, csv, gzip, io, json, zipfile
from collections import defaultdict
from pathlib import Path
from datetime import date

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="folder with gtfs.zip, tram.json and ptram.json")
parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[3] / ".cache/transport/hk-transit")
args = parser.parse_args()
src = args.source
base = args.folder
with zipfile.ZipFile(src / "gtfs.zip") as archive:

    def rows(name):
        member = archive.getinfo(name + ".txt")
        if member.file_size > 100_000_000:
            raise ValueError(name)
        with archive.open(member) as stream:
            yield from csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig"))

    def iso(x):
        return date.fromisoformat(x).isoformat()

    def minute(x):
        h, m, s = map(int, x.split(":"))
        return 60 * h + m + s / 60

    routes = {
        r["route_id"]: r["agency_id"]
        for r in rows("routes")
        if r["agency_id"] in ("TRAM", "PTRAM")
    }
    trips = {
        r["trip_id"]: (r["route_id"], r["service_id"])
        for r in rows("trips")
        if r["route_id"] in routes
    }
    dates = {a for _, a in trips.values()}
    calendars = {}
    for rec in rows("calendar"):
        if rec["service_id"] in dates:
            calendars[rec["service_id"]] = dict(
                start=iso(rec["start_date"]),
                end=iso(rec["end_date"]),
                days=[
                    int(rec[k])
                    for k in "sunday monday tuesday wednesday thursday friday saturday".split()
                ],
                exceptions={},
            )
    for rec in rows("calendar_dates"):
        if rec["service_id"] in dates:
            calendars[rec["service_id"]]["exceptions"][iso(rec["date"])] = int(
                rec["exception_type"]
            )
    points = {}
    patterns = {}
    calls = defaultdict(list)
    for name in ("tram", "ptram"):
        for entry in json.loads((src / (name + ".json")).read_bytes())["features"]:
            p = entry["properties"]
            id = str(p["stopId"])
            line = str(p["routeId"])
            key = line + "." + str(p["routeSeq"])
            code = "td-" + id

            def labels(p):
                return dict(
                    name=p["stopNameE"].replace("Kennnedy", "Kennedy"),
                    zh=p["stopNameS"],
                    zhHant=p["stopNameC"],
                )

            points[code] = dict(
                **labels(p),
                position=entry["geometry"]["coordinates"][:2],
                codes=[id],
                aliases=[
                    p["stopNameE"]
                    .replace("Kennnedy", "Kennedy")
                    .replace(" Terminus", "")
                ],
            )
            calls[key].append((int(p["stopSeq"]), code))
            cable = routes[line] == "PTRAM"
            patterns[key] = dict(
                id=key,
                line=line,
                operator="Peak Tram" if cable else "Hong Kong Tramways",
                mode="funicular" if cable else "tram",
                color="#ac3a36" if cable else "#287768",
                baseFare=round(float(p["fullFare"]) * 100),
            )
    lookup = {}
    for key, p in patterns.items():
        stops = [s for i, s in sorted(calls[key])]
        begin, end = points[stops[0]], points[stops[-1]]
        p.update(
            stops=stops,
            direction=end["name"],
            **{k: begin[k] + " → " + end[k] for k in ["name", "zh", "zhHant"]},
        )
        lookup[p["line"], tuple(stops)] = key
    orders = defaultdict(list)
    for r in rows("stop_times"):
        if r["trip_id"] in trips:
            orders[r["trip_id"]].append((int(r["stop_sequence"]), "td-" + r["stop_id"]))
    headways = defaultdict(list)
    for r in rows("frequencies"):
        trip = r["trip_id"]
        if trip not in trips:
            continue
        line, day = trips[trip]
        key = lookup[line, tuple(s for i, s in sorted(orders[trip]))]
        headways[key].append(
            [
                list(calendars).index(day),
                minute(r["start_time"]),
                minute(r["end_time"]),
                int(r["headway_secs"]),
            ]
        )
    if len(patterns) != 14 or set(patterns) != set(headways) or len(points) != 123:
        raise ValueError("Review tram schedules")
    data = dict(
        points=points,
        patterns=list(patterns.values()),
        frequencies=headways,
        calendars=list(calendars.values()),
    )
    (base / "surface.json.gz").write_bytes(
        gzip.compress(
            json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode(),
            mtime=0,
        )
    )
    print(
        len(points),
        "stops",
        len(patterns),
        "patterns",
        sum(map(len, headways.values())),
        "windows",
    )
