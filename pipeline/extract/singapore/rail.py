# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.4.0", "shapely==2.2.0"]
# ///
"""Match scheduled adjacent stops to shared OSM track nodes within each rail line."""
import argparse
import gzip
import hashlib
import heapq
import json
import math
from collections import defaultdict
from itertools import pairwise
from pathlib import Path

import osmium
from shapely import LineString

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("pbf", type=Path, help="BBBike Singapore extract")
parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[3] / ".cache/transport/sg-transit")
args = parser.parse_args()
base = args.folder
src = args.pbf
if hashlib.sha256(src.read_bytes()).hexdigest() != "4ee466c2581ff8fb9680593ac2353250ca2c53a45f3daad371699e79ec68fe69":
    raise ValueError("Check the Singapore extract revision")
net = json.loads(gzip.decompress((base / "network.json.gz").read_bytes()))
refs = defaultdict(set)
for r in osmium.FileProcessor(str(src)).with_filter(osmium.filter.EntityFilter(osmium.osm.RELATION)):
    if r.tags.get("route") in ("subway", "light_rail", "monorail"):
        for m in r.members:
            if m.type == "w" and m.role in ("", "forward", "backward"):
                refs[m.ref].add(r.tags.get("ref", ""))

coords = {}
tracks = defaultdict(lambda: defaultdict(dict))
def distance(a, b):
    return math.dist(a, b) * 111000

for w in osmium.FileProcessor(str(src)).with_locations().with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)):
    if w.id not in refs:
        continue
    for n in w.nodes:
        coords[n.ref] = (n.lon, n.lat)
    for ref in refs[w.id]:
        for a, b in pairwise(n.ref for n in w.nodes):
            tracks[ref][a][b] = tracks[ref][b][a] = distance(coords[a], coords[b])

def path(graph, a, b):
    start, end = [net["points"][k]["position"] for k in (a,b)]
    near = [(distance(start, coords[i]), i) for i in graph if distance(start, coords[i]) < 250]
    targets = {i: distance(end, coords[i]) for i in graph if distance(end, coords[i]) < 250}
    queue = [(d*4, i, None) for d,i in near]
    heapq.heapify(queue)
    previous = {}
    best = math.inf
    finish = None
    while queue:
        cost, node, parent = heapq.heappop(queue)
        if cost >= best:
            break
        if node in previous:
            continue
        previous[node] = parent
        if node in targets and cost+4*targets[node] < best:
            best = cost+4*targets[node]
            finish = node
        for nxt, length in graph[node].items():
            if nxt not in previous:
                heapq.heappush(queue,(cost+length, nxt, node))
    route = []
    while finish is not None:
        route.append(coords[finish])
        finish = previous[finish]
    if len(route)<2:
        return
    route.reverse()
    meters=sum(distance(x,y) for x,y in pairwise(route))
    direct=distance(start,end)
    if not direct*.65 < meters < direct*2.25:
        return
    return [[round(x,6),round(y,6)] for x,y in LineString(route).simplify(.000032).coords]

shapes={}
missing=[]
for line in net["patterns"]:
    if line["mode"]=="bus":
        continue
    code=line["line"]
    ref={"BP":"BPLRT","SE":"SKLRT","SW":"SKLRT","PE":"PGLRT","PW":"PGLRT"}.get(code,code+"L")
    for a,b in pairwise(line["stops"]):
        key=code+"/"+a+"/"+b
        if key not in shapes:
            shapes[key]=path(tracks[ref],a,b)
            if not shapes[key]:
                missing.append(key)
print("Rail links",len(shapes),"unmatched",len(missing),missing[:10])
out={k:v for k,v in shapes.items() if v}
(base/"rail.json.gz").write_bytes(gzip.compress(json.dumps(out,separators=(",",":")).encode(),mtime=0))
