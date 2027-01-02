# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely==2.2.0", "scipy==1.17.1"]
# ///
"""Route the calls of each train over the tracks of the China extract."""

import argparse
import gzip
import json
import math
from collections import defaultdict
from pathlib import Path

from scipy.spatial import cKDTree
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from shapely.geometry import LineString
from stops import STORED, read, stops_of


def write(folder, name, value):
    raw = json.dumps(value, separators=(",", ":"), allow_nan=False).encode()
    if len(raw) > 14 * 1024 * 1024:
        raise ValueError("Split oversized rail path shard")
    (folder / (name + ".json.gz")).write_bytes(gzip.compress(raw, compresslevel=6, mtime=0))


def shard(value):
    total = 0
    for c in value:
        total = (total * 31 + ord(c)) % 32
    return total


def km(a, b):
    x, y = a
    u, v = b
    return 111.195 * math.hypot((x - u) * math.cos((y + v) * math.pi / 360), y - v)


def metric(point):
    x, y = point
    return x * 91, y * 111


def km_along(points):
    return sum(km(a, b) for a, b in zip(points, points[1:]))


def match_relation(ways, members, calls, stations):
    points = []
    indices = []
    ids = []
    for ref in members:
        w = ways.get(ref)
        if not w:
            return
        path = w["path"]
        endpoints = [w["nodes"][0][1], w["nodes"][-1][1]]
        if not points:
            first = stations[calls[0][0]].get("position")
            if not first:
                return
            reverse = km(first, path[-1]) < km(first, path[0])
        else:
            if previous not in endpoints:
                return
            reverse = previous != endpoints[0]
        if reverse:
            path = path[::-1]
        previous = endpoints[0] if reverse else endpoints[1]
        ids.extend([ref] * (len(path) - 1))
        points.extend(path[1:] if points else path)
    if len(points) < 2:
        return
    tree = cKDTree([metric(p) for p in points])
    for code, *_ in calls:
        pos = stations[code].get("position")
        if not pos:
            return
        _, i = tree.query(metric(pos))
        if km(pos, points[i]) > 0.8 or (indices and i <= indices[-1]):
            return
        indices.append(int(i))
    if km_along(points[: indices[0] + 1]) > 3 or km_along(points[indices[-1] :]) > 3:
        return
    return [(points[a : b + 1], list(dict.fromkeys(ids[a:b]))) for a, b in zip(indices, indices[1:])]


def graph(ways, stations):
    vertices = {}
    coords = []
    pieces = []
    for w in ways.values():
        if w.get("service") in ("siding", "yard", "spur") or w.get("usage") in (
            "industrial",
            "military",
            "test",
            "tourism",
        ):
            continue
        for i, point in enumerate(w["path"]):
            coords.append(metric(point))
            pieces.append((w["id"], i))
    tree = cKDTree(coords)
    snaps = defaultdict(list)
    for s in stations.values():
        if not s["position"] or s["id"] in snaps:
            continue
        pos = s["position"]
        _, near = tree.query(metric(pos), k=min(32, len(coords)))
        for k in near:
            ref, i = pieces[k]
            point = ways[ref]["path"][i]
            distance = km(pos, point)
            if distance > 0.65:
                continue
            nodes = dict(ways[ref]["nodes"])
            if i not in nodes:
                # Projected anchors on different tracks must not create a new junction.
                nodes[i] = -(ref * 1000000 + i)
                ways[ref]["nodes"] = sorted(nodes.items())
            snaps[s["id"]].append((nodes[i], distance, ref))
            if len(snaps[s["id"]]) >= 12:
                break
    del tree, coords, pieces
    edges = {}
    for w in ways.values():
        if w.get("service") in ("siding", "yard", "spur") or w.get("usage") in (
            "industrial",
            "military",
            "test",
            "tourism",
        ):
            continue
        for (i, a), (j, b) in zip(w["nodes"], w["nodes"][1:]):
            if a == b:
                continue
            left = vertices.setdefault(a, len(vertices))
            right = vertices.setdefault(b, len(vertices))
            points = w["path"][i : j + 1]
            length = km_along(points)
            if not length:
                continue
            if (left, right) in edges and edges[left, right][0] <= length:
                continue
            edges[left, right] = (length, w["id"], points)
            edges[right, left] = (length, w["id"], points[::-1])
    targets = {
        key: [(vertices[v], gap, ref) for v, gap, ref in hits if v in vertices] for key, hits in snaps.items()
    }
    return edges, targets, len(vertices)


def fast_train(trip, version):
    number = trip["numbers"][0]
    return number[0] in ("GTK" if version >= "2026-12-28" else "G")


def infer(ways, edges, targets, size, pairs, stations, fast):
    links = []
    rows = []
    cols = []
    for (a, b), (length, ref, _) in edges.items():
        w = ways[ref]
        express = w["kind"] == "high-speed"
        weight = 1 if fast == express or w["kind"] == "intercity" else 1.8
        if w.get("service"):
            weight *= 3
        links.append(length * weight)
        rows.append(a)
        cols.append(b)
    matrix = csr_matrix((links, (rows, cols)), shape=(size, size))
    by_origin = defaultdict(set)
    for a, b in pairs:
        if targets.get(a) and targets.get(b):
            by_origin[a].add(b)
    station = {s["id"]: s for s in stations.values()}
    results = {}
    for a, ends in by_origin.items():
        start = station[a]["position"]
        sources = [i for i, _, _ in targets[a]]
        limit = max(25 + km(start, station[b]["position"]) * 3 for b in ends)
        costs, prev, _ = dijkstra(matrix, indices=sources, min_only=True, return_predecessors=True, limit=limit)
        for b in ends:
            score, point = min((costs[i] + gap * 2, i) for i, gap, _ in targets[b])
            if not math.isfinite(score):
                continue
            nodes = [point]
            while prev[point] >= 0:
                point = int(prev[point])
                nodes.append(point)
            if len(nodes) < 2 or nodes[-1] not in sources:
                continue
            nodes.reverse()
            refs = []
            path = []
            for i, j in zip(nodes, nodes[1:]):
                length, ref, part = edges[i, j]
                refs.append(ref)
                path.extend(part[1:] if path else part)
            if km_along(path) > 2.1 * km(start, station[b]["position"]) + 20:
                continue
            results[a, b] = (path, refs)
    print("linked", fast, len(results), "of", len(pairs), flush=True)
    return results


def compile_paths(directory, feed, places, ways, relations):
    codes = stops_of(feed, places)
    by_number = defaultdict(list)
    for ref, number, origin, end, members in relations:
        by_number[number].append((ref, origin, end, members))
    pairs = [set(), set()]
    known = {}
    version = feed["version"]
    for trip in feed["trips"]:
        calls = trip["stops"]
        matches = {}
        for number in trip["numbers"]:
            for ref, origin, end, members in by_number[number]:
                if not origin or not end:
                    continue
                if not all(
                    codes[c[0]]["name"] == place.removesuffix("站")
                    for c, place in [(calls[0], origin), (calls[-1], end)]
                ):
                    continue
                matched = match_relation(ways, members, calls, codes)
                if matched:
                    matches[ref] = matched
        if len(matches) == 1:
            known[trip["id"]] = next(iter(matches.values()))
        else:
            fast = fast_train(trip, version)
            for a, b in zip(calls, calls[1:]):
                pairs[fast].add((codes[a[0]]["id"], codes[b[0]]["id"]))
    edges, targets, size = graph(ways, codes)
    print("graph", size, len(edges), "relations", len(known), flush=True)
    inferred = [infer(ways, edges, targets, size, pairs[fast], codes, fast) for fast in [False, True]]
    counts = defaultdict(int)
    books = []
    for part in range(32):
        segments = []
        indices = {}
        services = {}
        for trip in feed["trips"]:
            key = trip["id"]
            if shard(key) != part:
                continue
            sequence = []
            fast = fast_train(trip, version)
            calls = trip["stops"]
            for i, (a, b) in enumerate(zip(calls, calls[1:])):
                match = (
                    known[key][i]
                    if key in known
                    else inferred[fast].get((codes[a[0]]["id"], codes[b[0]]["id"]))
                )
                duration = b[1] - a[2]
                if not match or duration <= 0 or km_along(match[0]) * 60 > duration * 400:
                    counts["missing"] += 1
                    sequence.append(None)
                    continue
                confidence = "relation" if key in known else "inferred"
                counts[confidence] += 1
                identifier = (a[0], b[0], key if key in known else fast)
                if identifier not in indices:
                    points, refs = match
                    lines = list(dict.fromkeys(l for ref in refs for l in ways[ref]["lines"]))
                    path = [
                        [round(x, 5), round(y, 5)]
                        for x, y in LineString(points).simplify(0.00045, preserve_topology=False).coords
                    ]
                    indices[identifier] = len(segments)
                    segments.append(
                        dict(path=path, lines=lines, confidence=confidence, **{"from": a[0], "to": b[0]})
                    )
                sequence.append(indices[identifier])
            services[key] = sequence
            if None not in sequence:
                counts["complete"] += 1
        books.append(dict(segments=segments, trips=services))
    print("coverage", version, dict(counts), flush=True)
    steps = sum(len(trip["stops"]) - 1 for trip in feed["trips"])
    if counts["complete"] < len(feed["trips"]) * 0.65 or counts["missing"] > steps * 0.12:
        raise ValueError("Review the path coverage before publishing " + version)
    directory.mkdir(parents=True, exist_ok=True)
    for part, book in enumerate(books):
        write(directory, "paths-" + str(part), book)
    write(directory, "coverage", dict(version=version, **counts))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("versions", nargs="*", help="editions, or every one of the extract")
    parser.add_argument("--places", type=Path, default=STORED, help="places that know the stops of a new edition")
    parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[3] / ".cache/transport/cn-rail")
    args = parser.parse_args()
    editions, network = args.folder / "editions", args.folder / "network"
    for version in args.versions or [p.name[:10] for p in sorted(editions.glob("*.json.gz"))]:
        timetable = read(editions / (version + ".json.gz"))
        ways = {w["id"]: w for f in sorted(network.glob("tracks-*.json.gz")) for w in read(f)}
        compile_paths(
            args.folder / "paths" / version, timetable, read(args.places), ways, read(network / "relations.json.gz")
        )
