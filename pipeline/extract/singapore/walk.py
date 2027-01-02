# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.4.0", "shapely==2.2.0"]
# ///
"""Build the transfers on foot from BBBike Singapore and the DataMall bus stops."""

import argparse
import gzip
import heapq
import json
import math
import re
from collections import defaultdict
from itertools import pairwise
from pathlib import Path

import osmium
import shapely

ROOT = Path(__file__).resolve().parents[3]
LIMIT = 550
SNAP = 6
MARGIN = 2
PUBLIC = {"yes", "designated", "permissive"}
PATHS = {"footway", "pedestrian", "path", "steps", "corridor", "living_street"}
RESTRICTED = ("construction", "foot:conditional", "access:conditional")
CLOSED = ("disused", "locked", "fee", "toll", "informal")


def metres(lon, lat):
    return (lon - 103.8) * 111290, (lat - 1.35) * 110575


def accessible(tags):
    return (
        tags.get("foot", "yes") in PUBLIC
        and tags.get("access", "yes") in PUBLIC
        and tags.get("crossing") not in {"no", "informal", "unmarked"}
        and tags.get("barrier") in {None, "no", "entrance", "bollard", "kerb", "cycle_barrier"}
        and tags.get("opening_hours", "24/7") == "24/7"
        and not any(k in tags for k in RESTRICTED)
        and not any(tags.get(k) == "yes" for k in CLOSED)
    )


def directions(tags):
    highway = tags.get("highway")
    if highway not in PATHS and not (highway == "cycleway" and tags.get("foot") in PUBLIC):
        return False, False
    if tags.get("area") == "yes" or not accessible(tags):
        return False, False
    one = tags.get("oneway:foot", tags.get("oneway", "no"))
    belt = tags.get("conveying", "no")
    return (
        one in {"no", "yes", "1"} and belt in {"no", "forward"} and tags.get("foot:forward", "yes") in PUBLIC,
        one in {"no", "-1"} and belt in {"no", "backward"} and tags.get("foot:backward", "yes") in PUBLIC,
    )


def ground(tags):
    return (
        tags.get("level", "0") == tags.get("layer", "0") == "0"
        and all(tags.get(k, "no") == "no" for k in ("bridge", "tunnel", "indoor"))
        and tags.get("highway") not in {"steps", "corridor"}
        and tags.get("footway") != "crossing"
        and "crossing" not in tags
    )


def station_name(name):
    return re.sub(r" (?:mrt/lrt |mrt |lrt )?station$", "", name.split("(")[0].strip().casefold())


def match_stops(buses, platforms, entrances, names, blocked):
    stops = {}
    for code, matches in platforms.items():
        if len(matches) == 1:
            node, point, surface = matches[0]
            if node not in blocked and math.dist(point, buses[code]) <= 30:
                stops[node] = code, point, surface
    stations = json.loads((ROOT / "data/generated/stations/sg.json").read_text())
    catalog = defaultdict(set)
    for key, station in stations.items():
        catalog[station_name(station["names"]["en"])].add(key)
    for node, (point, surface) in entrances.items():
        matches = {key for name in names[node] for key in catalog[name]}
        if node not in blocked and len(matches) == 1:
            key = matches.pop()
            if math.dist(point, metres(*stations[key]["position"])) <= 500:
                stops[node] = "sg-" + key, point, surface
    return stops


def network(source, buses):
    points = {}
    graph = defaultdict(dict)
    blocked = set()
    segments = set()
    obstacles = []
    platforms = defaultdict(list)
    entrances = {}
    names = defaultdict(set)
    keys = ("highway", "railway", "public_transport", "access", "foot", "barrier", "crossing", "opening_hours")
    items = osmium.FileProcessor(str(source)).with_locations("flex_mem")
    items = items.with_filter(osmium.filter.KeyFilter(*keys, *RESTRICTED, *CLOSED))
    for item in items:
        t = item.tags
        h = t.get("highway")
        if item.is_node():
            if not accessible(t):
                blocked.add(item.id)
            if h == "bus_stop" and t.get("ref") in buses:
                platforms[t["ref"]].append((item.id, metres(item.location.lon, item.location.lat), ground(t)))
            if t.get("railway") == "subway_entrance":
                entrances[item.id] = metres(item.location.lon, item.location.lat), ground(t)
                if "name" in t:
                    names[item.id].add(station_name(t["name"]))
        elif item.is_relation() and t.get("public_transport") == "stop_area" and "name" in t:
            for member in item.members:
                if member.type == "n" and member.ref in entrances:
                    names[member.ref].add(station_name(t["name"]))
        elif item.is_way():
            forward, backward = directions(t)
            if not (forward or backward):
                if "barrier" in t or (h and h not in PATHS and h != "cycleway"):
                    line = [metres(n.lon, n.lat) for n in item.nodes if n.location.valid()]
                    if len(line) >= 2:
                        obstacles.append(shapely.LineString(line))
                continue
            snap = ground(t)
            previous = None
            for node in item.nodes:
                if node.ref in blocked or not node.location.valid():
                    previous = None
                    continue
                current = node.ref
                points[current] = metres(node.lon, node.lat)
                if previous is not None and previous != current:
                    length = math.dist(points[previous], points[current])
                    if forward:
                        graph[previous][current] = length
                    if backward:
                        graph[current][previous] = length
                    if snap and length:
                        segments.add(tuple(sorted((previous, current))))
                previous = current

    stops = match_stops(buses, platforms, entrances, names, blocked)
    return graph, attach(stops, points, graph, sorted(segments), shapely.STRtree(obstacles))


def attach(stops, points, graph, segments, obstacles):
    lines = [(points[a], points[b]) for a, b in segments]
    tree = shapely.STRtree(shapely.linestrings(lines) if lines else [])
    anchors = defaultdict(list)
    splits = defaultdict(list)
    for node, (code, xy, surface) in stops.items():
        if node in points:
            anchors[code].append((0, node))
            continue
        if not surface:
            continue
        point = shapely.Point(xy)
        candidates = sorted(
            (point.distance(tree.geometries[i]), i)
            for i in tree.query(point, predicate="dwithin", distance=SNAP + MARGIN)
        )
        if not candidates or candidates[0][0] > SNAP:
            continue
        gap, i = candidates[0]
        a, b = segments[i]
        line = tree.geometries[i]
        along = line.project(point)
        vertex = a if along == 0 else b if along == line.length else None
        # Adjacent segments can project to the same sidewalk endpoint.
        ends = {v: math.dist(xy, points[v]) for v in (a, b)}
        if any(d <= gap + MARGIN and not any(v in ends and math.isclose(ends[v], d) for v in segments[j])
               for d, j in candidates[1:]):
            continue
        if gap and len(obstacles.query(shapely.shortest_line(point, line), predicate="intersects")):
            continue
        if vertex is None:
            splits[a, b].append((along, node))
            vertex = node
        anchors[code].append((gap, vertex))

    for (a, b), cuts in splits.items():
        forward = graph[a].pop(b, None)
        backward = graph[b].pop(a, None)
        chain = [(0, a), *sorted(cuts), (math.dist(points[a], points[b]), b)]
        for (start, x), (end, y) in pairwise(chain):
            if forward is not None:
                graph[x][y] = end - start
            if backward is not None:
                graph[y][x] = end - start
    return anchors


def transfers(graph, anchors):
    targets = defaultdict(list)
    for code, starts in anchors.items():
        for gap, node in starts:
            targets[node].append((gap, code))
    for source, starts in sorted(anchors.items()):
        queue = [(gap, node, gap) for gap, node in starts]
        heapq.heapify(queue)
        visited = set()
        best = {}
        while queue:
            distance, node, initial = heapq.heappop(queue)
            if node in visited:
                continue
            visited.add(node)
            if distance > initial:
                for gap, target in targets.get(node, ()):
                    total = distance + gap
                    if source != target and total <= LIMIT and total < best.get(target, math.inf):
                        best[target] = total
            for other, length in graph.get(node, {}).items():
                if other not in visited and distance + length <= LIMIT:
                    heapq.heappush(queue, (distance + length, other, initial))
        for target, distance in sorted(best.items()):
            yield source, target, math.ceil(distance)


def main(source, bus_file, folder):
    buses = {
        s["BusStopCode"]: metres(s["Longitude"], s["Latitude"])
        for s in json.loads(Path(bus_file).read_text())
        if re.fullmatch("[0-9]{5}", s["BusStopCode"])
    }
    graph, anchors = network(source, buses)
    links = list(transfers(graph, anchors))
    if not links:
        raise ValueError("No pedestrian transfers found")
    raw = json.dumps({"links": links}, separators=(",", ":")).encode()
    output = folder / "walk.json.gz"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(gzip.compress(raw, mtime=0))
    print(f"{len(links)} directed transfers, {len(anchors)} matched stops and stations")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path, help="BBBike Singapore extract")
    parser.add_argument("stops", type=Path, help="DataMall bus-stops.json")
    parser.add_argument("--folder", type=Path, default=ROOT / ".cache/transport/sg-transit")
    args = parser.parse_args()
    main(args.pbf, args.stops, args.folder)
