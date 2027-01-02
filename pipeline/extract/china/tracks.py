# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.4.0", "shapely==2.2.0", "opencc==1.4.2", "pypinyin==0.55.0", "unidecode==1.4.0"]
# ///
"""Build the China railway layer from a verified Geofabrik China extract."""

import argparse
import gzip
import hashlib
import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

import osmium
from names import chinese, english
from opencc import OpenCC
from shapely.geometry import LineString
from stops import STORED, read, stops_of

SOURCE = "https://download.geofabrik.de/asia/china/china-261231.osm.pbf"
CHINESE = OpenCC("s2hk")


def titles(zh, name=None, hant=None):
    name = english(zh, None if name == zh else name)
    return (chinese(zh, name), name, chinese(hant or CHINESE.convert(zh), name))


def names(tags):
    zh = tags.get("name:zh-Hans") or tags.get("name:zh") or tags.get("name", "")
    return titles(zh, tags.get("name:en"), tags.get("name:zh-Hant"))


def scan(source):
    ways = {}
    stations = {}
    lines = {}
    trains = {}
    nodes = {}
    data = (
        osmium.FileProcessor(str(source))
        .with_locations("flex_mem")
        .with_filter(
            osmium.filter.TagFilter(
                ("railway", "rail"),
                ("railway", "station"),
                ("railway", "halt"),
                ("railway", "junction"),
                ("railway", "yard"),
                ("railway", "depot"),
                ("route", "railway"),
                ("route", "train"),
            )
        )
    )
    for item in data:
        tags = item.tags
        if item.is_node():
            if tags.get("station") in ["subway", "monorail", "light_rail"] or tags.get("subway") == "yes":
                continue
            if not tags.get("name") or "railway" not in tags:
                continue
            stations[item.id] = (
                names(tags),
                tags["railway"],
                tags.get("railway:ref", ""),
                (item.location.lon, item.location.lat),
            )
        elif item.is_way() and tags.get("railway") == "rail" and len(item.nodes) > 1:
            ids = []
            for node in item.nodes:
                if not node.location.valid():
                    ids = []
                    break
                nodes[node.ref] = (round(node.lon, 6), round(node.lat, 6))
                ids.append(node.ref)
            if ids:
                ways[item.id] = (
                    ids,
                    tags.get("name", ""),
                    tags.get("service", ""),
                    tags.get("usage", ""),
                    tags.get("highspeed") == "yes",
                    tags.get("electrified", ""),
                    tags.get("maxspeed", ""),
                )
        elif item.is_relation() and tags.get("type") == "route":
            members = [m.ref for m in item.members if m.type == "w"]
            if not members:
                continue
            if tags.get("route") == "railway" and tags.get("name"):
                lines[item.id] = (names(tags), tags.get("ref", ""), members)
            if tags.get("route") == "train" and tags.get("ref"):
                trains[item.id] = (tags["ref"], tags.get("from", ""), tags.get("to", ""), members)
    return nodes, ways, stations, lines, trains


def distance(a, b):
    x, y = a
    u, v = b
    return 111.195 * math.hypot((x - u) * math.cos((y + v) * math.pi / 360), y - v)


def kind(name, fast):
    if re.search("城际|城際", name):
        return "intercity"
    if re.search("市域|市郊", name):
        return "suburban"
    if fast or re.search("高速|高铁|客专|客运专线", name):
        return "high-speed"
    return "conventional"


def line_keys(ways, lines):
    metadata = {}
    assigned = defaultdict(list)
    for ref, (labels, number, members) in sorted(lines.items()):
        valid = [w for w in members if w in ways]
        if not valid:
            continue
        key = "r" + str(ref)
        zh, en, hk = labels
        metadata[key] = dict(
            id=key,
            zh=zh,
            name=en,
            zhHant=hk,
            ref=number,
            kind=kind(zh, sum(ways[w][4] for w in valid) > len(valid) / 2),
        )
        for w in set(valid):
            assigned[w].append(key)
    for ref, (_, name, service, usage, fast, _, _) in ways.items():
        if assigned[ref] or not name or service or not re.search("铁路|高铁|客专|线$", name):
            continue
        key = "w" + hashlib.sha256(name.encode()).hexdigest()[:12]
        if key not in metadata:
            zh, en, hk = titles(name)
            metadata[key] = dict(id=key, zh=zh, name=en, zhHant=hk, kind=kind(name, fast))
        assigned[ref].append(key)
    return metadata, assigned


def save(folder, name, obj):
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    if len(text) > 14 * 1024 * 1024:
        raise ValueError(f"Oversized {name}: {len(text)}")
    output = folder / (name + ".json.gz")
    stage = output.with_suffix(".tmp")
    stage.write_bytes(gzip.compress(text, compresslevel=7, mtime=0))
    stage.replace(output)


def bounds(points):
    xs, ys = zip(*points)
    return (min(xs), min(ys), max(xs), max(ys))


def physical(folder, nodes, ways, stations, lines, places):
    from shapely.ops import linemerge
    from shapely import STRtree
    from shapely.geometry import Point

    meta, assigned = line_keys(ways, lines)
    segments = defaultdict(list)
    shapes = {}
    centers = {}
    coverage = []
    for ref, (ids, _, service, usage, *_) in ways.items():
        shape = LineString([nodes[i] for i in ids])
        shapes[ref] = shape
        centers[ref] = shape.centroid.coords[0]
        if not service:
            for line in assigned[ref]:
                segments[line].append(ref)
    for line in list(meta):
        if line not in segments:
            del meta[line]
    refs = [
        ref
        for ref, (ids, name, service, usage, *_) in ways.items()
        if not service and usage != "industrial" and assigned[ref]
    ]
    tree = STRtree([shapes[ref] for ref in refs])
    served = defaultdict(set)
    for station in places:
        if not station["position"]:
            continue
        point = Point(station["position"])
        for index in tree.query(point, predicate="dwithin", distance=0.004):
            for line in assigned[refs[index]]:
                served[line].add(station["id"])
    overview = []
    for key, refs in segments.items():
        length = 0
        for ref in refs:
            path = ways[ref][0]
            length += sum(distance(nodes[a], nodes[b]) for a, b in zip(path, path[1:]))
        item = meta[key]
        item.update(stops=sorted(served[key]), distance=round(length, 2))
        multi = linemerge([shapes[ref] for ref in refs])
        shape = [
            list(part.simplify(0.003, preserve_topology=False).coords)
            for part in getattr(multi, "geoms", [multi])
            if part.length > 0.001
        ]
        if shape:
            overview.append([key, shape])
    # Only node identity establishes connectivity across bridges and crossings.
    joins = Counter(node for way in ways.values() for node in way[0])

    def cut(ids):
        if len(ids) > 2200:
            w, s, e, n = bounds(centers[i] for i in ids)
            axis = 0 if e - w > n - s else 1
            ids.sort(key=lambda i: centers[i][axis])
            cut(ids[: len(ids) // 2])
            cut(ids[len(ids) // 2 :])
            return
        tracks = []
        for ref in ids:
            path, name, service, usage, fast, electric, speed = ways[ref]
            keys = [k for k in assigned[ref] if k in meta]
            row = dict(
                id=ref,
                lines=keys,
                kind=meta[keys[0]]["kind"] if keys else kind(name, fast),
                nodes=[[i, node] for i, node in enumerate(path) if i in (0, len(path) - 1) or joins[node] > 1],
                path=[nodes[node] for node in path],
            )
            for field, value in [
                ("name", name),
                ("service", service),
                ("usage", usage),
                ("electrified", electric),
                ("speed", speed),
            ]:
                if value:
                    row[field] = value
            tracks.append(row)
        frame = bounds(pt for row in tracks for pt in row["path"])
        name = "tracks-" + str(len(coverage))
        save(folder, name, tracks)
        coverage.append(dict(file=name, frame=frame, total=len(tracks)))

    cut(list(ways))
    infrastructure = [
        dict(id=ref, zh=zh, name=en, zhHant=hk, type=typ, code=code, position=point)
        for ref, ((zh, en, hk), typ, code, point) in stations.items()
    ]
    save(folder, "locations", infrastructure)
    save(folder, "overview", overview)
    save(
        folder,
        "network",
        dict(
            source=SOURCE,
            date="2026-12-31",
            lines=sorted(meta.values(), key=lambda x: x["id"]),
            cells=coverage,
            tracks=len(ways),
            facilities=len(stations),
            vertices=len(nodes),
        ),
    )


def build(source, folder):
    with source.open("rb") as raw:
        checksum = hashlib.file_digest(raw, "sha256").hexdigest()
    if checksum != "20d98eb26d0409da2cd1596987a12444b67f2ff2351ffda61a5c571b6dfe7eaa":
        raise ValueError("Unreviewed rail extract")
    nodes, ways, stations, lines, trains = scan(source)
    print(len(nodes), len(ways), len(stations), len(lines), len(trains), flush=True)
    editions = sorted((folder / "editions").glob("*.json.gz"))
    places = read(STORED)
    stops = {stop["id"]: stop for file in editions for stop in stops_of(read(file), places).values()}.values()
    output = folder / "network"
    output.mkdir(parents=True, exist_ok=True)
    for old in output.glob("tracks-*.json.gz"):
        old.unlink()
    physical(output, nodes, ways, stations, lines, stops)
    save(
        output,
        "relations",
        [[ref, *entry] for ref, entry in trains.items() if all(w in ways for w in entry[-1])],
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path, help="Geofabrik China extract")
    parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[3] / ".cache/transport/cn-rail")
    args = parser.parse_args()
    build(args.pbf, args.folder)
