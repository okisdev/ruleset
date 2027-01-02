# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely==2.2.0", "opencc==1.4.2"]
# ///
"""Convert CSDI venue archives to per-station floor plans and public facilities."""
import argparse, gzip, json, re, zipfile
from pathlib import Path
from shapely.geometry import shape
from opencc import OpenCC

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="folder with index.geojson and venues/")
parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[3] / ".cache/transport/hk-transit")
args = parser.parse_args()
base = args.folder
src = args.source
hans = OpenCC("t2s").convert


def normal(s):
    return s.replace("鐵路站", "").replace("茘", "荔").replace("臺", "台").strip()


def labels(values):
    en = values.get("en") or values.get("zh") or ""
    zh = values.get("zh") or en
    return dict(name=en, zhHant=zh, zh=hans(zh))


def shrink(g):
    geom = shape(g).simplify(0.000008)
    rings = [geom] if geom.geom_type == "Polygon" else geom.geoms
    return [
        [[round(x, 6), round(y, 6)] for x, y, *_ in r.coords]
        for poly in rings
        for r in [poly.exterior, *poly.interiors]
    ]


points = json.loads(gzip.decompress((base / "points.json.gz").read_bytes()))
lookup = {
    normal(p["zhHant"]): i
    for i, p in points.items()
    if p.get("arrivalCode", "").isalpha()
}
index = json.loads((src / "index.geojson").read_bytes())["features"]
files = {
    r["properties"]["Venue_ID"]: r["properties"]
    for r in index
    if r["properties"]["Type"] == "trainstation"
}
if len(files) != 98:
    raise ValueError("Review indoor coverage")
plans = {}
exits = []
for vid, info in sorted(files.items()):
    key = lookup[normal(info["Venue_Chi_name"])]
    z = zipfile.ZipFile(src / "venues" / (vid + ".zip"))

    def read(name):
        entry = next(
            t for t in z.infolist() if t.filename.endswith("/" + name + ".geojson")
        )
        if entry.file_size > 30000000:
            raise ValueError(entry.filename)
        return json.loads(z.read(entry))["features"]

    if read("venue")[0]["id"] != vid:
        raise ValueError(key)
    levels = {}
    for l in read("level"):
        p = l["properties"]
        levels[l["id"]] = dict(
            **labels(p["name"]),
            ordinal=int(p["ordinal"]),
            rings=shrink(l["geometry"]),
            units=[],
            facilities=[]
        )
    units = {}
    for u in read("unit"):
        p = u["properties"]
        if p.get("restriction"):
            continue
        level = levels[p["level_id"]]
        units[u["id"]] = p["level_id"]
        level["units"].extend(shrink(u["geometry"]))
    for a in read("amenity"):
        p = a["properties"]
        ls = [units[x] for x in p["unit_ids"] if x in units]
        if not ls:
            continue
        level = levels[ls[0]]
        coords = a["geometry"]["coordinates"]
        pos = [round(c, 7) for c in coords]
        item = dict(**labels(p["name"] or {}), kind=p["category"], point=pos)
        if p["category"] == "entry":
            m = re.search(r"\bExit\s+([A-Z][0-9]*)\b", item["name"], re.I)
            if m:
                item["ref"] = m[1].upper()
        level["facilities"].append(item)
    floors = sorted(levels.values(), key=lambda x: -x["ordinal"])
    plans[key] = dict(station=key, asOf=info["REVISIONDATE"], floors=floors)
    entries = {}
    for f in floors:
        for a in f["facilities"]:
            ref = a.get("ref")
            if ref and (ref not in entries or "Ground" in f["name"]):
                entries[ref] = a["point"][:2]
    exits.extend([[key, ref, pos] for ref, pos in entries.items()])
if set(plans) != set(lookup.values()):
    raise ValueError("Inconsistent venue directory")
for k, v in [("indoor", plans), ("exits", exits)]:
    raw = json.dumps(
        v, separators=(",", ":"), ensure_ascii=False, allow_nan=False
    ).encode()
    print(k, len(v), len(raw), flush=True)
    (base / (k + ".json.gz")).write_bytes(gzip.compress(raw, mtime=0))
print(
    "facilities", sum(len(f["facilities"]) for p in plans.values() for f in p["floors"])
)
