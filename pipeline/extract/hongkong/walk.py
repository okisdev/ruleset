# /// script
# requires-python = ">=3.11"
# dependencies = ["scipy==1.17.1"]
# ///
"""Derive the MTR pedestrian graph from the published CSDI datasets."""
import argparse, collections, gzip, heapq, json, math
from pathlib import Path
from scipy.spatial import cKDTree

root = Path(__file__).resolve().parents[3]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="folder with indoor.geojson and outdoor.geojson")
parser.add_argument("--folder", type=Path, default=root / ".cache/transport/hk-transit")
args = parser.parse_args()
base = args.folder
src = args.source


def read(k):
    return json.loads(gzip.decompress((base / (k + ".json.gz")).read_bytes()))


def emit(k, v):
    raw = json.dumps(
        v, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()
    (base / (k + ".json.gz")).write_bytes(gzip.compress(raw, mtime=0))
    print(k, len(raw), flush=True)


def norm(x):
    return x.replace("茘", "荔").replace("臺", "台")


def metric(p):
    return ((p[0] - 114) * 103000, (p[1] - 22) * 111000, p[2] * 5)


def pos(p):
    return (round(p[0], 7), round(p[1], 7), round(p[2], 2))


def valid(p):
    return (
        p["Enabled"] == "True"
        and p["AccessTimeID"] is None
        and p["Direction"] in ("Both Ways", "One Way Forward", "One Way Backward")
    )


def blocked(p):
    return (
        p["WheelchairBarrier"] != "False"
        or p["FeatureType"] in ["Staircase", "Escalator", "Stairlift"]
        or bool(p.get("ObstaclesType"))
    )


plans = read("indoor")
points = read("points")
points.update(read("surface")["points"])
byname = {norm(p["zhHant"]): key for key, p in points.items() if key in plans}
features = json.loads((src / "indoor.geojson").read_bytes())["features"]
terms = {}
for x in features:
    p = x["properties"]
    name = norm((p["AliasNameTC"] or "").split("鐵路站")[0])
    if name in byname:
        terms[p["TerminalID"]] = byname[name]
if set(terms.values()) != set(plans):
    raise ValueError("Incomplete station graph")
stations = collections.defaultdict(list)
for x in features:
    p = x["properties"]
    if valid(p):
        stations[terms[p["TerminalID"]]].append(x)
graphs = {}
for key, rows in stations.items():
    plan = plans[key]
    nodes = {}
    links = []
    kinds = [
        "Footway",
        "Lift",
        "Escalator",
        "Staircase",
        "Ramp",
        "Travelator",
        "Stairlift",
    ]
    for r in rows:
        p = r["properties"]
        c = r["geometry"]["coordinates"]
        a, b = [nodes.setdefault(pos(v), len(nodes)) for v in [c[0], c[-1]]]
        if a == b:
            continue
        if p["Direction"] == "One Way Backward":
            a, b = b, a
        links.append(
            [
                a,
                b,
                max(1, round(p["Shape_Length"] * 10)),
                kinds.index(p["FeatureType"]),
                int(blocked(p)),
                int(p["Direction"] == "Both Ways"),
            ]
        )
    xyz = list(nodes)
    tree = cKDTree([metric(q) for q in xyz])
    anchors = {}
    gates = []
    for i, fl in enumerate(plan["floors"]):
        for j, t in enumerate(fl["facilities"]):
            pos3 = t["point"]
            length, k = tree.query(metric(pos3))
            if length > 9 or abs(xyz[k][2] - pos3[2]) > 1.1:
                continue
            if t["kind"] == "faregate":
                gates += tree.query_ball_point(metric(pos3), 3.5)
            anchors[str(i) + "/" + str(j)] = int(k)
    graphs[key] = dict(
        nodes=xyz, links=links, anchors=anchors, gates=sorted(set(gates))
    )
emit("pedestrian", graphs)


# Ground links use the same three-dimensional endpoint identity as the indoor graph.
def outdoor():
    with (src / "outdoor.geojson").open(encoding="utf-8-sig") as stream:
        decoder = json.JSONDecoder()
        buf = ""
        while '"features"' not in buf:
            chunk = stream.read(65536)
            if not chunk:
                raise ValueError("Missing pedestrian features")
            buf += chunk
        buf = buf.split('"features"', 1)[1].split("[", 1)[1]
        offset = 0
        while True:
            if len(buf) - offset < 65536:
                buf = buf[offset:] + stream.read(262144)
                offset = 0
            while offset < len(buf) and buf[offset] in " ,\r\n\t":
                offset += 1
            if offset < len(buf) and buf[offset] == "]":
                return
            feature, offset = decoder.raw_decode(buf, offset)
            yield feature


def paths():
    from collections import defaultdict

    near = set()
    anchors = defaultdict(list)
    for key, plan in plans.items():
        for f in plan["floors"]:
            for p in f["facilities"]:
                if p.get("ref"):
                    anchors[key].append((p["point"], p["ref"]))
    for key, p in points.items():
        if key not in plans:
            anchors[key].append((p["position"], p["codes"][0]))
    for key in ["hk-wek"]:
        anchors[key].append(
            (
                json.loads((root / "data/stations/hk.json").read_bytes())[
                    key[3:]
                ]["position"],
                "WEK",
            )
        )

    def area(q):
        return int(q[0] * 100), int(q[1] * 100)

    for sites in anchors.values():
        for q, _ in sites:
            x, y = area(q)
            near.update((x + i, y + j) for i in range(-1, 2) for j in range(-1, 2))
    nodes = {}
    adj = defaultdict(list)

    def edge(f):
        p = f["properties"]
        if not valid(p) or p["FeatureType"] in [
            "Generalized Walkway inside Park",
            "Generalized Walkway inside Village",
        ]:
            return
        q = f["geometry"]["coordinates"]
        if (
            f["geometry"]["type"] != "LineString"
            or not q
            or area(q[0]) not in near
            or len(q[0]) != 3
        ):
            return
        a, b = [nodes.setdefault(pos(c), len(nodes)) for c in [q[0], q[-1]]]
        length = p["Shape_Length"]
        if length <= 0 or a == b:
            return
        if p["Direction"] != "One Way Backward":
            adj[a].append((b, length))
        if p["Direction"] != "One Way Forward":
            adj[b].append((a, length))

    for f in outdoor():
        edge(f)
    xyz = list(nodes)
    tree = cKDTree([metric(q) for q in xyz])
    flat = cKDTree([metric(q)[:2] for q in xyz])
    starts = defaultdict(list)
    dest = defaultdict(list)
    for key, sites in anchors.items():
        for q, ref in sites:
            if len(q) == 3:
                gap, k = tree.query(metric(q))
                if gap > 13 or abs(q[2] - xyz[k][2]) > 1.5:
                    continue
            else:
                gap, k = flat.query(metric([*q, 0])[:2])
                if gap > 22:
                    continue
            starts[key].append((float(gap), int(k), ref))
            dest[int(k)].append((key, float(gap), ref))
    result = []
    for key, entries in sorted(starts.items()):
        queue = entries[:]
        heapq.heapify(queue)
        seen = {}
        best = {}
        while queue:
            cost, u, ref = heapq.heappop(queue)
            if u in seen:
                continue
            seen[u] = cost
            for other, gap, there in dest.get(u, []):
                length = cost + gap
                if (
                    other != key
                    and length <= 750
                    and length > 0
                    and (other not in best or length < best[other][0])
                ):
                    best[other] = (length, ref, there)
            for v, w in adj[u]:
                if v not in seen and cost + w <= 750:
                    heapq.heappush(queue, (cost + w, v, ref))
        result.extend(
            [key, other, math.ceil(m), a, b]
            for other, (m, a, b) in sorted(best.items())
        )
    print(
        "anchors",
        len(starts),
        "links",
        len(result),
        [r for r in result if r[0] in ("hk-tst", "hk-cen", "hk-wek", "hk-aus")][:13],
        flush=True,
    )
    if not result:
        raise ValueError("No transfer paths")
    emit("links", result)


paths()
