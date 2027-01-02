# /// script
# dependencies = ["duckdb==2.0.1", "opencc==1.4.2", "shapely==2.2.0"]
# ///
"""Run uv run web/areas.py <cache> with Natural Earth 1:10m admin_1_states_provinces v5.1.2 as <cache>/regions.raw."""

import hashlib
import json
import re
import sys
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

import duckdb
import shapely as geo
from opencc import OpenCC
from shapely.geometry import shape

WEB = Path(__file__).resolve().parent
CACHE = Path(sys.argv[1])
OUTPUT = WEB / "public/areas"
RELEASE = "2026-12-16.0"
EARTH = "Natural Earth 1:10m, public domain"
CREDIT = "© OpenStreetMap contributors, ODbL 1.0. https://www.openstreetmap.org/copyright"
DISTRICTS = {
    "cn-shanghai": [371650, 398348, 398350, 398351, 398353, 398374, 398886, 398899,
                    1278188, 1278189, 1673543, 3292750, 3292751, 3292756, 3292760, 3293722],
    "hk-hong-kong": [8480494, 8480823, 8191142, 8368100, 7351646, 2558883, 2670978,
                     2558879, 2800200, 2800201, 2800277, 8477820, 9159733, 2800276,
                     2558880, 2558881, 9159737, 8189562],
    "jp-tokyo": [1543055, 1543056, 1758858, 1758878, 1758888, 1758891, 1758897,
                 1758936, 1758947, 1759474, 1759477, 1759506, 1760038, 1760040, 1760078,
                 1760119, 1760124, 1761717, 1761718, 1761742, 1761743, 3554015, 3554304],
    "tw-taipei": [2782528, 2783061, 2822029, 2822030, 2869465, 2881027, 2881028,
                  2881029, 2881105, 2905064, 2905065, 2905066],
    "us-new-york": [369518, 369519, 2552450, 2552485, 962876],
}
BOUNDS = {
    "cn": (118.4, 30.2, 123.5, 34.0),
    "hk": (113.7, 22.1, 114.6, 22.7),
    "tw": (121.4, 24.8, 121.7, 25.33),
    "us": (-74.35, 40.42, -73.6, 41.00),
}
BOROUGHS = {
    "r369518": ("Brooklyn", "布鲁克林区"),
    "r369519": ("Queens", "皇后区"),
    "r2552450": ("The Bronx", "布朗克斯区"),
    "r2552485": ("Manhattan", "曼哈顿区"),
    "r962876": ("Staten Island", "斯塔滕岛区"),
}
simplify = OpenCC("hk2s").convert
traditional = OpenCC("s2hk").convert


def named(name, chinese):
    if not name:
        raise ValueError("Missing area name")
    if not chinese:
        return {"names": {"en": name}}
    zh = simplify(chinese)
    return {"names": {"en": name, "zh-Hans": zh, "zh-Hant": traditional(zh)}}


def regions():
    raw = (CACHE / "regions.raw").read_bytes()
    if hashlib.sha256(raw).hexdigest() != "22d0e3ad85eb3e27f17cabf8ba2d50e554fbc27a87796ff891d958185da62fb5":
        raise ValueError("Unexpected Natural Earth state boundary file")
    places = {p["code"] for p in json.loads((WEB / "src/page/places.json").read_text())}
    countries = defaultdict(list)
    for f in json.loads(raw)["features"]:
        p = f["properties"]
        region = p["iso_a2"].lower()
        if region in places and region != "hk" and p["name_en"]:
            countries[region].append(f)
    for region, features in countries.items():
        if len(features) < 2:
            continue
        counts = Counter(f["properties"]["iso_3166_2"] for f in features)
        for f in features:
            row = f["properties"]
            code = row["iso_3166_2"]
            p = named(row["name_en"], row["name_zh"])
            if counts[code] == 1 and re.fullmatch(region.upper() + "-[A-Z0-9]{1,3}", code):
                p.update(id=code.lower(), subdivision=code[3:])
            else:
                p.update(id=region + "-ne-" + str(row["ne_id"]))
            yield {**p, "region": region, "level": "region"}, shape(f["geometry"])


def wards(ids):
    path = CACHE / "jp-geom.json"
    if not path.exists():
        query = f'[out:json][timeout:60][date:"{RELEASE[:10]}T00:00:00Z"];rel(id:{",".join(map(str, ids))});out geom;'
        url = "https://overpass-api.de/api/interpreter?" + urllib.parse.urlencode({"data": query})
        request = urllib.request.Request(url, headers={"User-Agent": "AtlasDirectory/1.0 (atlas.harisfox.com)"})
        with urllib.request.urlopen(request, timeout=90) as response:
            data = response.read(16 * 1024 * 1024)
        json.loads(data)
        path.write_bytes(data)
    for relation in json.loads(path.read_text())["elements"]:
        tags = relation["tags"]
        ways = [
            geo.LineString([(p["lon"], p["lat"]) for p in m["geometry"]])
            for m in relation["members"] if m["type"] == "way" and m["role"] in ("outer", "inner")
        ]
        if any(not g.is_empty for g in geo.polygonize_full(ways)[1:]):
            raise ValueError(tags["name"] + " has incomplete boundary segments")
        yield "r" + str(relation["id"]), tags["name:en"], tags["name:zh-Hans"], geo.build_area(geo.MultiLineString(ways))


def land(region, ids):
    path = CACHE / (region.upper() + "geom.json")
    if not path.exists():
        west, south, east, north = BOUNDS[region]
        source = f"s3://overturemaps-us-west-2/release/{RELEASE}/theme=divisions/type=division_area/*"
        with duckdb.connect(config={"threads": 4, "memory_limit": "1GB"}) as db:
            db.execute("LOAD httpfs; SET s3_region='us-west-2'; SET http_timeout=60; SET http_retries=1")
            rows = db.execute("""
                SELECT split_part(sources[1].record_id, '@', 1) AS osm, names."primary",
                       names.common['en'], names.common['zh'], ST_AsWKB(geometry), sources
                FROM read_parquet(?)
                WHERE bbox.xmin >= ? AND bbox.ymin >= ? AND bbox.xmax <= ? AND bbox.ymax <= ?
                  AND country = ? AND is_land AND osm IN (SELECT unnest(?))
                ORDER BY osm
            """, [source, west, south, east, north, region.upper(), ["r" + str(i) for i in ids]]).fetchall()
        if len(rows) != len(ids):
            raise ValueError(region + " has missing or repeated district boundaries")
        path.write_text(json.dumps(rows, default=lambda blob: blob.hex()))
    for osm, primary, en, zh, wkb, sources in json.loads(path.read_text()):
        if any(s["dataset"] != "OpenStreetMap" for s in sources):
            raise ValueError(osm + " requires review of its sources")
        if region == "us":
            en, zh = BOROUGHS[osm]
        yield osm, en or primary, zh or primary, geo.from_wkb(wkb)


def districts():
    for city, ids in DISTRICTS.items():
        region, key = city.split("-", 1)
        source = json.loads((WEB.parent / "data/cities" / (region + ".json")).read_text())[key]
        rows = list(wards(ids) if region == "jp" else land(region, ids))
        if sorted(r[0] for r in rows) != sorted("r" + str(i) for i in ids):
            raise ValueError(city + " has inconsistent district IDs")
        for osm, name, zh, polygon in rows:
            p = named(name, zh)
            if "subdivision" in source:
                p["subdivision"] = source["subdivision"]
            yield {**p, "id": city + "-" + osm, "level": "district", "city": city, "region": region}, polygon


def features(rows, district, parent=None):
    precision = 6 if district else 4
    polygons = geo.set_precision([geometry for _, geometry in rows], 10 ** -precision)
    shapes = geo.coverage_simplify(polygons, 0.00009 if district else 0.006)
    if not geo.coverage_is_valid(shapes):
        raise ValueError("Shared boundaries disagree in " + rows[0][0]["region"])
    for (p, _), shape in zip(rows, shapes):
        if shape.is_empty or not shape.is_valid or shape.geom_type not in ("Polygon", "MultiPolygon"):
            raise ValueError("Invalid shape " + p["id"])
        main = max(geo.get_parts(shape), key=lambda part: part.area)
        # A district may include offshore waters or distant enclaves absent from its regional map.
        if parent is not None and not parent.contains(main.representative_point()):
            main = max(geo.get_parts(shape.intersection(parent)), key=lambda part: part.area)
        at = main.representative_point()
        p["center"] = [round(at.x, 7), round(at.y, 7)]
        p["frame"] = [round(x, precision) for x in main.bounds]
        coordinates = json.loads(geo.to_geojson(geo.orient_polygons(shape)), parse_float=lambda v: round(float(v), precision))
        yield {"type": "Feature", "properties": p, "geometry": coordinates}


def write():
    countries = defaultdict(list)
    cities = defaultdict(list)
    for p, geometry in regions():
        countries[p["region"]].append((p, geometry))
    for p, geometry in districts():
        cities[p["region"]].append((p, geometry))
    results = {}
    for place in sorted(countries.keys() | cities.keys()):
        rows, notice = [], []
        if place in countries:
            rows.extend(features(countries[place], False))
            notice.append(EARTH)
        if place in cities:
            subdivision = cities[place][0][0].get("subdivision")
            parent = None
            if subdivision:
                parent = shape(next(f["geometry"] for f in rows if f["properties"].get("subdivision") == subdivision))
            rows.extend(features(cities[place], True, parent))
            if place != "jp":
                notice.append("Overture Maps Foundation " + RELEASE)
            notice.append(CREDIT)
        rows.sort(key=lambda f: f["properties"]["id"])
        body = {"type": "FeatureCollection", "notice": ". ".join(notice), "features": rows}
        results[OUTPUT / (place + ".json")] = json.dumps(body, ensure_ascii=False, separators=(",", ":"))
    results[WEB / "src/area-regions.json"] = json.dumps(sorted(countries.keys() | cities.keys()), indent=2)
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for path, content in results.items():
        temp = path.with_suffix(".tmp")
        try:
            temp.write_text(content + "\n")
            temp.replace(path)
        finally:
            temp.unlink(missing_ok=True)


if __name__ == "__main__":
    write()
