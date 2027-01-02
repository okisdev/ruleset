# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.4.0", "shapely==2.2.0"]
# ///
"""Match consecutive calls to stop nodes and connected tracks on the same OSM service."""
import argparse, gzip, hashlib, json, math, unicodedata, re, heapq
from collections import defaultdict
from itertools import pairwise
from pathlib import Path
import osmium as o
from shapely import LineString

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("pbf", help="Geofabrik China extract")
parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[3] / ".cache/transport/hk-transit")
args = parser.parse_args()
base = args.folder
src = args.pbf
with open(src, "rb") as stream:
    if (
        hashlib.file_digest(stream, "sha256").hexdigest()
        != "20d98eb26d0409da2cd1596987a12444b67f2ff2351ffda61a5c571b6dfe7eaa"
    ):
        raise ValueError("Review OSM snapshot")


def read(key):
    return json.loads(gzip.decompress((base / (key + ".json.gz")).read_bytes()))


patterns = read("patterns")
points = read("points")


def norm(s):
    return (
        re.sub(r"[ ()]", "", unicodedata.normalize("NFKC", s))
        .replace("茘", "荔")
        .replace("臺", "台")
    )


def dist(a, b):
    return math.hypot(103000 * (a[0] - b[0]), 111000 * (a[1] - b[1]))


def extract(kind, ids):
    return o.FileProcessor(src, kind).with_filter(o.filter.IdFilter(list(ids)))


refs = {p["line"] for p in patterns}
routes = {}
ways = set()
nodes = set()
for r in o.FileProcessor(src, o.osm.RELATION).with_filter(
    o.filter.TagFilter(
        ("route", "subway"),
        ("route", "light_rail"),
        ("route", "tram"),
        ("route", "funicular"),
    )
):
    ref = r.tags.get("ref")
    operator = r.tags.get("operator", "")
    if "Hongkong Tramways" in operator:
        ref = "tram"
    elif "Peak Tramways" in operator:
        ref = "funicular"
    elif ref not in refs or "MTR" not in operator:
        continue
    path = [
        x.ref
        for x in r.members
        if x.type == "w" and x.role in ("", "forward", "backward")
    ]
    stops = [x.ref for x in r.members if x.type == "n" and x.role.startswith("stop")]
    routes[r.id] = ref, path, stops
    ways.update(path)
    nodes.update(stops)
segments = {}
for way in extract(o.osm.WAY, ways):
    segments[way.id] = [x.ref for x in way.nodes]
    nodes.update(segments[way.id])
coords = {}
names = {}
for node in extract(o.osm.NODE, nodes):
    coords[node.id] = node.location.lon, node.location.lat
    names[node.id] = norm(node.tags.get("name:zh", ""))


def path(graph, start, end):
    queue = [(0, start, None)]
    seen = {}
    while queue:
        cost, i, last = heapq.heappop(queue)
        if i in seen:
            continue
        seen[i] = last
        if i == end:
            result = []
            while i is not None:
                result.append(coords[i])
                i = seen[i]
            direct = dist(coords[start], coords[end])
            if direct > 0 and cost <= direct * 2.9:
                return [
                    [round(x, 6), round(y, 6)]
                    for x, y in LineString(result[::-1]).simplify(0.000025).coords
                ]
            return
        for j in graph[i]:
            if j not in seen:
                heapq.heappush(queue, (cost + dist(coords[i], coords[j]), j, i))


shapes = {}
for p in patterns:
    line = p["line"]
    labels = [norm(points[s]["zhHant"]) for s in p["stops"]]
    candidates = []
    for rid, (ref, ws, ns) in routes.items():
        if line != ref:
            continue
        listed = [names[n] for n in ns]
        if (
            listed == labels
            or any(labels[i : i + len(listed)] == listed for i in range(len(labels)))
            or any(listed[i : i + len(labels)] == labels for i in range(len(listed)))
        ):
            candidates.append((abs(len(listed) - len(labels)), rid))
    for _, rid in sorted(candidates):
        ref, ws, ns = routes[rid]
        graph = defaultdict(set)
        for w in ws:
            for u, v in pairwise(segments[w]):
                graph[u].add(v)
                graph[v].add(u)
        pairs = {(names[a], names[b]): (a, b) for a, b in pairwise(ns)}
        for i, (a, b) in enumerate(pairwise(p["stops"])):
            key = "/".join((line, a, b))
            ends = pairs.get((labels[i], labels[i + 1]))
            if key in shapes or not ends:
                continue
            if any(
                dist(coords[u], points[s]["position"]) > 550
                for u, s in zip(ends, (a, b))
            ):
                continue
            curve = path(graph, *ends)
            if curve:
                shapes[key] = curve
surface = read("surface")
points.update(surface["points"])
patterns.extend(surface["patterns"])
for p in surface["patterns"]:
    stops = p["stops"]
    for mode, ws, ns in routes.values():
        if mode != p["mode"] or len(stops) != len(ns):
            continue
        if (
            mode == "funicular"
            and dist(points[stops[0]]["position"], coords[ns[-1]]) < 90
        ):
            ns = ns[::-1]
        gaps = [dist(points[key]["position"], coords[n]) for key, n in zip(stops, ns)]
        if sum(g < 70 for g in gaps) < 0.8 * len(gaps):
            continue
        graph = defaultdict(set)
        for way in ws:
            for a, b in pairwise(segments[way]):
                graph[a].add(b)
                graph[b].add(a)
        for i, (a, b) in enumerate(pairwise(ns)):
            if max(gaps[i : i + 2]) > 90:
                continue
            curve = path(graph, a, b)
            if curve:
                shapes["/".join((p["line"], stops[i], stops[i + 1]))] = curve
expected = {
    "/".join((p["line"], a, b)) for p in patterns for a, b in pairwise(p["stops"])
}
print(
    len(shapes), "of", len(expected), "missing", sorted(expected - shapes.keys())[:16]
)
if len(shapes) < len(expected) * 0.90:
    raise ValueError("Review coverage")
(base / "rail.json.gz").write_bytes(
    gzip.compress(
        json.dumps(shapes, separators=(",", ":"), sort_keys=True).encode(), mtime=0
    )
)
