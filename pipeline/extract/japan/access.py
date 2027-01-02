# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.4.0", "shapely==2.2.0", "opencc==1.4.2"]
# ///
"""Build Japan's ODbL 1.0 nationwide station exits, 401-hub transfer walking links,
and major mega-hub multi-level indoor floor plans + walk graphs from Geofabrik Japan OSM PBF."""

from __future__ import annotations

import argparse
import collections
import gzip
import hashlib
import heapq
import json
import math
import re
import sys
from pathlib import Path

import osmium
from opencc import OpenCC
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

SOURCE_URL = "https://download.geofabrik.de/asia/japan/japan-270101.osm.pbf"

t2s = OpenCC("t2s")
s2t = OpenCC("s2tw")

FOOT_HIGHWAYS = {
    "footway",
    "pedestrian",
    "steps",
    "corridor",
    "path",
    "living_street",
    "service",
    "cycleway",
}

EXIT_NAME_RE = re.compile(r"(口|出口|改札|Exit|Gate|Entrance)", re.I)

FACILITY_LABELS: dict[str, tuple[str, str, str]] = {
    "entry": ("Exit", "出入口", "出入口"),
    "platform": ("Platform", "站台", "月台"),
    "faregate": ("Ticket gate", "检票口", "閘機"),
    "elevator": ("Elevator", "无障碍电梯", "升降機"),
    "information": ("Ticket office / Info", "售票处／问讯处", "售票處／詢問處"),
    "restroom.wheelchair": ("Accessible restroom", "无障碍洗手间", "無障礙洗手間"),
    "restroom": ("Restroom", "洗手间", "洗手間"),
}


def write_gz(path: Path, payload: object) -> int:
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    compressed = gzip.compress(raw, compresslevel=9, mtime=0)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(compressed)
    return len(raw)


def haversine_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    r = 6371000.0
    lat1, lon1 = math.radians(a[1]), math.radians(a[0])
    lat2, lon2 = math.radians(b[1]), math.radians(b[0])
    dlat, dlon = lat2 - lat1, lon2 - lon1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def parse_levels(tags: dict[str, str]) -> list[int]:
    raw = tags.get("level") or ""
    out: list[int] = []
    for part in re.split(r"[;,]", raw):
        part = part.strip()
        if not part:
            continue
        m = re.fullmatch(r"(-?\d+)(?:\.\d+)?(?:-(-?\d+)(?:\.\d+)?)?", part)
        if m:
            a = int(m.group(1))
            b = int(m.group(2)) if m.group(2) is not None else a
            lo, hi = max(-6, min(a, b)), min(6, max(a, b))
            for lv in range(lo, hi + 1):
                if lv not in out:
                    out.append(lv)
    if out:
        return out
    layer = tags.get("layer") or ""
    if re.fullmatch(r"-?\d+", layer.strip()):
        lv = max(-4, min(4, int(layer.strip())))
        return [lv]
    if tags.get("location") == "underground" or tags.get("tunnel") in ("yes", "building_passage"):
        return [-1]
    if tags.get("bridge") in ("yes", "viaduct"):
        return [1]
    return [0]


def floor_names(level: int) -> tuple[str, str, str]:
    if level < 0:
        n = abs(level)
        return (f"B{n}", f"地下{n}层 (B{n})", f"地下{n}層 (B{n})")
    if level == 0:
        return ("Ground (1F)", "地面层 (1F)", "地面層 (1F)")
    return (f"{level + 1}F", f"地上{level + 1}层 ({level + 1}F)", f"地上{level + 1}層 ({level + 1}F)")


def simplify_ring(coords: list[tuple[float, float]]) -> list[list[float]]:
    if len(coords) < 4:
        return []
    ring = [[round(x, 6), round(y, 6)] for x, y in coords]
    if ring[0] != ring[-1]:
        ring.append(ring[0])
    # Deduplicate consecutive identical points
    dedup = [ring[0]]
    for pt in ring[1:]:
        if pt != dedup[-1]:
            dedup.append(pt)
    if len(dedup) < 4:
        return []
    return dedup


def geom_to_rings(geom, max_rings: int = 40) -> list[list[list[float]]]:
    rings: list[list[list[float]]] = []
    if geom.is_empty:
        return rings
    polys = [geom] if geom.geom_type == "Polygon" else list(geom.geoms) if geom.geom_type == "MultiPolygon" else []
    polys.sort(key=lambda g: g.area, reverse=True)
    for poly in polys[:max_rings]:
        sim = poly.simplify(0.000012, preserve_topology=True)
        if sim.is_empty or sim.geom_type != "Polygon":
            continue
        ext = simplify_ring(list(sim.exterior.coords))
        if ext:
            rings.append(ext)
    return rings


def compute_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fp:
        while chunk := fp.read(8 * 1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


class SpatialGrid:
    def __init__(self, cell_deg: float = 0.01) -> None:
        self.cell = cell_deg
        self.buckets: dict[tuple[int, int], list] = collections.defaultdict(list)

    def add_point(self, lon: float, lat: float, item: object) -> None:
        cx, cy = int(math.floor(lon / self.cell)), int(math.floor(lat / self.cell))
        self.buckets[(cx, cy)].append(item)

    def add_bbox(self, w: float, s: float, e: float, n: float, item: object) -> None:
        x0, x1 = int(math.floor(w / self.cell)), int(math.floor(e / self.cell))
        y0, y1 = int(math.floor(s / self.cell)), int(math.floor(n / self.cell))
        for cx in range(x0, x1 + 1):
            for cy in range(y0, y1 + 1):
                self.buckets[(cx, cy)].append(item)

    def query(self, lon: float, lat: float, pad: int = 1) -> list:
        cx, cy = int(math.floor(lon / self.cell)), int(math.floor(lat / self.cell))
        out = []
        for dx in range(-pad, pad + 1):
            for dy in range(-pad, pad + 1):
                items = self.buckets.get((cx + dx, cy + dy))
                if items:
                    out.extend(items)
        return out


def dijkstra_hub(
    adj: dict[int, list[tuple[int, float, int, bool, bool]]],
    start_nodes: list[int],
    end_nodes: set[int],
    step_free: bool = False,
) -> tuple[float, bool] | None:
    if not start_nodes or not end_nodes:
        return None
    dist: dict[int, float] = {}
    indoor_len: dict[int, float] = {}
    pq: list[tuple[float, int]] = []
    for s in start_nodes:
        dist[s] = 0.0
        indoor_len[s] = 0.0
        heapq.heappush(pq, (0.0, s))
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist.get(u, 1e18):
            continue
        if u in end_nodes:
            return d, indoor_len[u] >= d * 0.45
        if d > 1800.0:
            continue
        for v, w, kind, is_step, is_ind in adj.get(u, ()):
            if step_free and is_step:
                continue
            nd = d + w
            if nd < dist.get(v, 1e18):
                dist[v] = nd
                indoor_len[v] = indoor_len[u] + (w if is_ind else 0.0)
                heapq.heappush(pq, (nd, v))
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path, help="Geofabrik Japan extract")
    parser.add_argument("date", nargs="?", default="2027-01-01")
    parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[3] / ".cache/transport/jp-rail")
    args = parser.parse_args()
    pbf_path: Path = args.pbf
    as_of: str = args.date
    out_dir: Path = args.folder / "access"
    if not pbf_path.exists():
        sys.exit(f"Missing PBF file: {pbf_path}")

    directory = json.loads(gzip.decompress((args.folder / "directory.json.gz").read_bytes()))
    stations: list[dict] = directory["stations"]
    hubs: list[dict] = directory["hubs"]
    st_by_id = {s["id"]: s for s in stations}

    # Spatial index of all 9,513 stations for fast nationwide exit reconciliation
    st_grid = SpatialGrid(0.01)
    for st in stations:
        st_grid.add_point(st["position"][0], st["position"][1], st)

    # Compute buffered bounding boxes for all 401 hubs (walk links) & 30 curated named mega-hubs (indoor maps)
    hub_bboxes: dict[str, tuple[float, float, float, float]] = {}
    hub_grid = SpatialGrid(0.01)
    mega_hub_ids: set[str] = set()
    mega_bboxes: dict[str, tuple[float, float, float, float]] = {}
    mega_grid = SpatialGrid(0.01)

    for hub in hubs:
        pts = [st_by_id[sid]["position"] for sid in hub["stations"] if sid in st_by_id]
        if not pts:
            continue
        lons = [p[0] for p in pts]
        lats = [p[1] for p in pts]
        # ~400m buffer for hub transfer walk network
        w, e = min(lons) - 0.0045, max(lons) + 0.0045
        s, n = min(lats) - 0.0038, max(lats) + 0.0038
        hub_bboxes[hub["id"]] = (w, s, e, n)
        hub_grid.add_bbox(w, s, e, n, hub["id"])

        if not hub["id"].startswith("jp-hub-0"):
            mega_hub_ids.add(hub["id"])
            # ~320m buffer around curated mega-hub stations for indoor plan
            mw, me = min(lons) - 0.0035, max(lons) + 0.0035
            ms, mn = min(lats) - 0.0030, max(lats) + 0.0030
            mega_bboxes[hub["id"]] = (mw, ms, me, mn)
            mega_grid.add_bbox(mw, ms, me, mn, hub["id"])

    print(
        f"Scanning {pbf_path.name} for exits across {len(stations)} stations, "
        f"walks across {len(hubs)} hubs, and indoor maps for {len(mega_hub_ids)} mega-hubs...",
        flush=True,
    )

    exits_by_station: dict[str, list[dict]] = collections.defaultdict(list)
    seen_exit_nodes: set[int] = set()

    # Hub pedestrian graph edges: hub_id -> list of (nid_a, lon_a, lat_a, nid_b, lon_b, lat_b, kind, is_step, is_ind, levels)
    hub_edges: dict[str, list[tuple]] = collections.defaultdict(list)
    # Mega-hub indoor polygons & facilities
    mega_polys: dict[str, list[tuple[list[int], str, list[tuple[float, float]]]]] = collections.defaultdict(list)
    mega_facs: dict[str, list[tuple[int, str, str, str, float, float, int]]] = collections.defaultdict(list)
    mega_elev_nodes: dict[str, list[tuple[int, float, float, list[int]]]] = collections.defaultdict(list)

    def in_box(lon: float, lat: float, box: tuple[float, float, float, float]) -> bool:
        return box[0] <= lon <= box[2] and box[1] <= lat <= box[3]

    proc = (
        osmium.FileProcessor(str(pbf_path))
        .with_locations("flex_mem")
        .with_filter(osmium.filter.EntityFilter(osmium.osm.NODE | osmium.osm.WAY))
        .with_filter(
            osmium.filter.TagFilter(
                ("railway", "subway_entrance"),
                ("railway", "train_station_entrance"),
                ("railway", "platform"),
                ("railway", "station"),
                ("public_transport", "platform"),
                ("entrance", "main"),
                ("entrance", "exit"),
                ("entrance", "yes"),
                ("highway", "footway"),
                ("highway", "pedestrian"),
                ("highway", "steps"),
                ("highway", "corridor"),
                ("highway", "path"),
                ("highway", "living_street"),
                ("highway", "elevator"),
                ("indoor", "level"),
                ("indoor", "area"),
                ("indoor", "corridor"),
                ("indoor", "room"),
                ("building", "train_station"),
                ("building", "station"),
                ("building", "transportation"),
                ("barrier", "turnstile"),
                ("barrier", "gate"),
                ("amenity", "toilets"),
                ("information", "office"),
                ("information", "counter"),
                ("shop", "ticket"),
            )
        )
    )

    for item in proc:
        tags = item.tags
        if item.is_node():
            if not item.location.valid():
                continue
            lon, lat = item.location.lon, item.location.lat
            railway = tags.get("railway")
            highway = tags.get("highway")
            barrier = tags.get("barrier")
            amenity = tags.get("amenity")
            entrance = tags.get("entrance")
            info = tags.get("information")

            # 1. Nationwide station exits
            is_exit = railway in ("subway_entrance", "train_station_entrance") or (
                entrance in ("main", "yes", "exit")
                and bool(tags.get("ref") or (tags.get("name") and EXIT_NAME_RE.search(tags.get("name", ""))))
            )
            if is_exit and item.id not in seen_exit_nodes:
                cands = st_grid.query(lon, lat, pad=1)
                if cands:
                    max_r = 380.0 if railway in ("subway_entrance", "train_station_entrance") else 220.0
                    best_st = None
                    best_d = max_r
                    for st in cands:
                        d = haversine_m((lon, lat), tuple(st["position"]))
                        if d < best_d:
                            best_d = d
                            best_st = st
                    if best_st is not None:
                        seen_exit_nodes.add(item.id)
                        ref = (tags.get("ref") or "").strip()[:32]
                        local = (tags.get("name:ja") or tags.get("name") or "").strip()[:80]
                        en = (tags.get("name:en") or "").strip()[:80]
                        ex: dict = {
                            "id": item.id,
                            "position": [round(lon, 6), round(lat, 6)],
                        }
                        if ref:
                            ex["ref"] = ref
                        if en and en != local:
                            ex["name"] = en
                        if local:
                            ex["local"] = local
                        wc = tags.get("wheelchair")
                        if wc == "yes":
                            ex["wheelchair"] = True
                        elif wc == "no":
                            ex["wheelchair"] = False
                        if tags.get("elevator") == "yes" or highway == "elevator":
                            ex["elevator"] = True
                        lv = (tags.get("level") or "").strip()[:16]
                        if lv:
                            ex["level"] = lv
                        exits_by_station[best_st["id"]].append(ex)

            # 2. Mega-hub indoor facilities & elevator shafts
            m_cands = mega_grid.query(lon, lat, pad=0)
            if not m_cands:
                continue
            matched_megas = [hid for hid in set(m_cands) if in_box(lon, lat, mega_bboxes[hid])]
            if not matched_megas:
                continue

            fac_kind = None
            ref_val = (tags.get("ref") or "").strip()[:24]
            if is_exit:
                fac_kind = "entry"
            elif highway == "elevator":
                fac_kind = "elevator"
            elif barrier in ("turnstile", "gate") and tags.get("access") != "private":
                fac_kind = "faregate"
            elif amenity == "toilets":
                fac_kind = "restroom.wheelchair" if tags.get("wheelchair") == "yes" else "restroom"
            elif info in ("office", "counter") or tags.get("shop") == "ticket":
                fac_kind = "information"
            elif railway == "platform" or tags.get("public_transport") == "platform":
                fac_kind = "platform"

            if not fac_kind:
                continue
            tdict = dict(tags)
            levels = parse_levels(tdict)
            local_name = (tags.get("name:ja") or tags.get("name") or ref_val or "").strip()[:64]
            en_name = (tags.get("name:en") or local_name or ref_val or "").strip()[:64]

            for hid in matched_megas:
                if fac_kind == "elevator":
                    mega_elev_nodes[hid].append((item.id, lon, lat, levels))
                for lv in levels[:3]:
                    mega_facs[hid].append((item.id, fac_kind, en_name, local_name, lon, lat, lv))

        elif item.is_way():
            if len(item.nodes) < 2 or tags.get("access") in ("private", "no"):
                continue
            hw = tags.get("highway")
            indoor = tags.get("indoor")
            railway = tags.get("railway")
            pt = tags.get("public_transport")
            building = tags.get("building")

            is_foot = (
                hw in FOOT_HIGHWAYS
                or hw == "elevator"
                or indoor in ("corridor", "area")
                or railway == "platform"
                or pt == "platform"
            )
            is_poly_cand = (
                item.is_closed()
                and len(item.nodes) >= 4
                and (
                    indoor in ("level", "area", "corridor", "room")
                    or railway in ("platform", "station")
                    or pt == "platform"
                    or building in ("train_station", "station", "transportation")
                )
            )
            if not is_foot and not is_poly_cand:
                continue

            try:
                first_loc = item.nodes[0].location
                if not first_loc.valid():
                    continue
                flon, flat = first_loc.lon, first_loc.lat
            except osmium.InvalidLocationError:
                continue

            h_cands = hub_grid.query(flon, flat, pad=0)
            m_cands = mega_grid.query(flon, flat, pad=0)
            if not h_cands and not m_cands:
                continue

            matched_hubs = [hid for hid in set(h_cands) if in_box(flon, flat, hub_bboxes[hid])]
            matched_megas = [hid for hid in set(m_cands) if in_box(flon, flat, mega_bboxes[hid])]
            if not matched_hubs and not matched_megas:
                continue

            pts: list[tuple[int, float, float]] = []
            for nd in item.nodes:
                try:
                    if nd.location.valid():
                        pts.append((nd.ref, nd.location.lon, nd.location.lat))
                except osmium.InvalidLocationError:
                    continue
            if len(pts) < 2:
                continue

            tdict = dict(tags)
            levels = parse_levels(tdict)

            if is_foot and (matched_hubs or matched_megas):
                conveying = tags.get("conveying")
                if hw == "elevator":
                    kind = 1
                    is_step = False
                elif hw == "steps":
                    if conveying in ("yes", "forward", "backward", "reversible"):
                        kind = 2
                        is_step = True
                    elif tags.get("ramp") == "yes" or tags.get("ramp:wheelchair") == "yes":
                        kind = 4
                        is_step = False
                    else:
                        kind = 3
                        is_step = True
                elif conveying in ("yes", "forward", "backward", "reversible"):
                    kind = 5
                    is_step = False
                elif tags.get("ramp") == "yes":
                    kind = 4
                    is_step = False
                else:
                    kind = 0
                    is_step = False

                is_ind = (
                    tags.get("tunnel") in ("yes", "building_passage")
                    or tags.get("covered") == "yes"
                    or bool(indoor)
                    or min(levels) < 0
                )

                for i in range(len(pts) - 1):
                    id_a, lon_a, lat_a = pts[i]
                    id_b, lon_b, lat_b = pts[i + 1]
                    if id_a == id_b:
                        continue
                    edge = (id_a, lon_a, lat_a, id_b, lon_b, lat_b, kind, is_step, is_ind, levels)
                    for hid in matched_hubs:
                        hub_edges[hid].append(edge)

            if is_poly_cand and matched_megas and len(pts) >= 4:
                role = (
                    "floor"
                    if indoor == "level"
                    or building in ("train_station", "station", "transportation")
                    or railway == "station"
                    else "unit"
                )
                coords = [(lon, lat) for _, lon, lat in pts]
                for hid in matched_megas:
                    mega_polys[hid].append((levels, role, coords))
                    if railway == "platform" or pt == "platform":
                        ref_val = (tags.get("ref") or "").strip()[:24]
                        local_name = (
                            tags.get("name:ja") or tags.get("name") or (f"{ref_val}番線" if ref_val else "")
                        ).strip()[:64]
                        en_name = (tags.get("name:en") or (f"Platform {ref_val}" if ref_val else local_name)).strip()[
                            :64
                        ]
                        if local_name or en_name:
                            cx = sum(c[0] for c in coords) / len(coords)
                            cy = sum(c[1] for c in coords) / len(coords)
                            mega_facs[hid].append((item.id, "platform", en_name, local_name, cx, cy, levels[0]))

    print("PBF scan complete, reconciling exits, hub walks, and indoor plans...", flush=True)

    # Deduplicate and sort exits per station
    clean_exits: dict[str, list[dict]] = {}
    total_exits = 0
    for sid, ex_list in sorted(exits_by_station.items()):
        ex_list.sort(key=lambda e: (e.get("ref") or "zzz", e.get("local") or e.get("name") or "", e["id"]))
        clean_exits[sid] = ex_list
        total_exits += len(ex_list)
    print(f"  Exits: {total_exits} across {len(clean_exits)} stations")

    # Build hub transfer walking links across all 401 hubs
    walks: list[dict] = []
    osm_routed = 0
    walk_hubs: set[str] = set()

    for hub in hubs:
        hid = hub["id"]
        sts = [st_by_id[sid] for sid in hub["stations"] if sid in st_by_id]
        if len(sts) < 2:
            continue

        # Build local pedestrian adjacency for this hub
        node_pos: dict[int, tuple[float, float]] = {}
        adj: dict[int, list[tuple[int, float, int, bool, bool]]] = collections.defaultdict(list)
        for id_a, lon_a, lat_a, id_b, lon_b, lat_b, kind, is_step, is_ind, _levels in hub_edges.get(hid, ()):
            node_pos[id_a] = (lon_a, lat_a)
            node_pos[id_b] = (lon_b, lat_b)
            dist_m = max(1.0, haversine_m((lon_a, lat_a), (lon_b, lat_b)))
            adj[id_a].append((id_b, dist_m, kind, is_step, is_ind))
            adj[id_b].append((id_a, dist_m, kind, is_step, is_ind))

        # Snap each station in the hub to up to 5 nearest pedestrian nodes within 160m
        snapped: dict[str, list[int]] = {}
        if node_pos:
            node_items = list(node_pos.items())
            for st in sts:
                sp = tuple(st["position"])
                near = []
                for nid, npos in node_items:
                    d = haversine_m(sp, npos)
                    if d <= 160.0:
                        near.append((d, nid))
                near.sort()
                snapped[st["id"]] = [nid for _, nid in near[:5]]

        sts.sort(key=lambda s: s["id"])
        for i in range(len(sts)):
            for j in range(i + 1, len(sts)):
                a, b = sts[i], sts[j]
                straight = haversine_m(tuple(a["position"]), tuple(b["position"]))
                separate_gates = a["operator"] != b["operator"] or any(
                    "新幹線" in ln["line"] or "shinkansen" in ln["line"] for ln in a["lines"]
                ) != any("新幹線" in ln["line"] or "shinkansen" in ln["line"] for ln in b["lines"])

                res = dijkstra_hub(adj, snapped.get(a["id"], []), set(snapped.get(b["id"], [])), step_free=False)
                if res is not None and res[0] <= max(straight * 3.5 + 220.0, 1400.0):
                    metres = max(15, int(round(res[0])))
                    is_indoor = res[1]
                    sf = dijkstra_hub(adj, snapped.get(a["id"], []), set(snapped.get(b["id"], [])), step_free=True)
                    step_free = sf is not None and sf[0] <= metres * 2.2 + 150.0
                    source = "osm"
                    osm_routed += 1
                else:
                    metres = max(25, int(round(straight * 1.28)))
                    is_indoor = False
                    step_free = None
                    source = "estimate"

                minutes = max(1, int(math.ceil(metres / 72.0)) + (1 if separate_gates else 0))
                row: dict = {
                    "from": a["id"],
                    "to": b["id"],
                    "hub": hid,
                    "metres": metres,
                    "minutes": minutes,
                    "source": source,
                    "separateGates": separate_gates,
                }
                if step_free is not None:
                    row["stepFree"] = step_free
                if is_indoor:
                    row["indoor"] = True
                walks.append(row)
                walk_hubs.add(hid)

    walks.sort(key=lambda w: (w["hub"], w["from"], w["to"]))
    print(f"  Hub walks: {len(walks)} links across {len(walk_hubs)} hubs ({osm_routed} OSM-routed)")

    # Build multi-level StationPlan & IndoorGraph for curated mega-hubs
    indoor_dir = out_dir / "indoor"
    walk_dir = out_dir / "walk"
    for d in (out_dir, indoor_dir, walk_dir):
        if d.exists():
            for p in d.glob("*.json.gz"):
                p.unlink()

    indoor_hubs: list[str] = []
    walk_graph_hubs: list[str] = []

    for hid in sorted(mega_hub_ids):
        polys = mega_polys.get(hid, [])
        facs = mega_facs.get(hid, [])
        edges = hub_edges.get(hid, [])
        if not facs and not polys:
            continue

        # Collect active levels
        level_polys_floor: dict[int, list[Polygon]] = collections.defaultdict(list)
        level_polys_unit: dict[int, list[Polygon]] = collections.defaultdict(list)
        level_facs: dict[int, list[tuple]] = collections.defaultdict(list)

        for levels, role, coords in polys:
            try:
                poly = Polygon(coords)
                if not poly.is_valid:
                    poly = poly.buffer(0)
                if poly.is_empty or poly.area < 1e-11:
                    continue
                for lv in levels[:3]:
                    if role == "floor":
                        level_polys_floor[lv].append(poly)
                    else:
                        level_polys_unit[lv].append(poly)
            except Exception:
                continue

        # Deduplicate facilities per (level, kind, rounded pos)
        seen_fac: set[tuple] = set()
        for oid, kind, en_n, local_n, lon, lat, lv in facs:
            key = (lv, kind, round(lon, 5), round(lat, 5), local_n)
            if key in seen_fac:
                continue
            seen_fac.add(key)
            level_facs[lv].append((oid, kind, en_n, local_n, lon, lat))

        all_levels = sorted(set(level_polys_floor.keys()) | set(level_polys_unit.keys()) | set(level_facs.keys()))
        # Keep meaningful levels (-4..3) with at least 2 features or polygons
        floors: list[dict] = []
        floor_level_map: list[int] = []
        for lv in all_levels:
            if lv < -4 or lv > 3:
                continue
            fp = level_polys_floor.get(lv, [])
            up = level_polys_unit.get(lv, [])
            fl = level_facs.get(lv, [])
            if len(fp) + len(up) + len(fl) < 3:
                continue

            # Floor outline rings: union of floor polygons, or buffered union of units + pedestrian ways on this level
            base_geoms = list(fp) + list(up)
            if not base_geoms:
                # Build footprint from pedestrian corridors on this level
                lines = [
                    LineString([(e[1], e[2]), (e[4], e[5])]).buffer(0.00009)
                    for e in edges
                    if lv in e[9]
                ]
                base_geoms = lines[:250]
            if not base_geoms:
                continue

            try:
                outline = unary_union(base_geoms).buffer(0.00004)
            except Exception:
                continue
            rings = geom_to_rings(outline, max_rings=18)
            if not rings:
                continue
            units = geom_to_rings(unary_union(up), max_rings=45) if up else []

            # Format facilities (cap at 140 per floor prioritizing exits, platforms, faregates, elevators)
            prio = {"entry": 0, "platform": 1, "faregate": 2, "elevator": 3, "restroom.wheelchair": 4, "information": 5, "restroom": 6}
            fl.sort(key=lambda x: (prio.get(x[1], 9), x[2], x[0]))
            facilities_out = []
            height = float(lv * 4)
            for _oid, kind, en_n, local_n, lon, lat in fl[:140]:
                def_en, def_zh, def_hant = FACILITY_LABELS[kind]
                en_label = en_n or def_en
                zh_label = t2s.convert(local_n) if local_n else def_zh
                hant_label = s2t.convert(zh_label) if local_n else def_hant
                item: dict = {
                    "name": en_label,
                    "zh": zh_label,
                    "zhHant": hant_label,
                    "kind": kind,
                    "point": [round(lon, 6), round(lat, 6), height],
                }
                if kind == "entry" and local_n and len(local_n) <= 18:
                    item["ref"] = local_n
                facilities_out.append(item)

            if not facilities_out:
                continue
            fname, fzh, fhant = floor_names(lv)
            floors.append(
                {
                    "name": fname,
                    "zh": fzh,
                    "zhHant": fhant,
                    "ordinal": lv,
                    "rings": rings,
                    "units": units,
                    "facilities": facilities_out,
                }
            )
            floor_level_map.append(lv)

        if not floors:
            continue

        plan = {
            "station": hid,
            "asOf": as_of.replace("-", ""),
            "floors": floors,
        }
        write_gz(indoor_dir / f"{hid}.json.gz", plan)
        indoor_hubs.append(hid)

        # Build compact multi-level IndoorGraph for this mega-hub
        level_set = set(floor_level_map)
        node_idx: dict[tuple[int, int], int] = {}
        nodes_out: list[list[float]] = []
        links_out: list[list[int]] = []
        seen_links: set[tuple[int, int, int]] = set()

        def get_node(osm_id: int, lv: int, lon: float, lat: float) -> int:
            k = (osm_id, lv)
            idx = node_idx.get(k)
            if idx is None:
                idx = len(nodes_out)
                node_idx[k] = idx
                nodes_out.append([round(lon, 6), round(lat, 6), float(lv * 4)])
            return idx

        for id_a, lon_a, lat_a, id_b, lon_b, lat_b, kind, is_step, _is_ind, e_levels in edges:
            active_lvs = [lv for lv in e_levels if lv in level_set]
            if not active_lvs:
                continue
            dm = max(10, int(round(haversine_m((lon_a, lat_a), (lon_b, lat_b)) * 10)))
            barrier = 1 if is_step else 0
            # Vertical connector if way spans multiple levels (stairs/escalator/elevator)
            if len(active_lvs) >= 2:
                lv0, lv1 = active_lvs[0], active_lvs[-1]
                u = get_node(id_a, lv0, lon_a, lat_a)
                v = get_node(id_b, lv1, lon_b, lat_b)
                lk = (min(u, v), max(u, v), kind)
                if u != v and lk not in seen_links:
                    seen_links.add(lk)
                    links_out.append([u, v, max(dm, abs(lv1 - lv0) * 40), kind, barrier, 1])
            else:
                lv = active_lvs[0]
                u = get_node(id_a, lv, lon_a, lat_a)
                v = get_node(id_b, lv, lon_b, lat_b)
                lk = (min(u, v), max(u, v), kind)
                if u != v and lk not in seen_links:
                    seen_links.add(lk)
                    links_out.append([u, v, dm, kind, barrier, 1])

        # Add vertical lift shafts connecting elevators across levels
        for nid, lon, lat, e_lvs in mega_elev_nodes.get(hid, ()):
            lvs = sorted(lv for lv in e_lvs if lv in level_set)
            if len(lvs) < 2:
                lvs = sorted(level_set)
            for a_i in range(len(lvs) - 1):
                u = get_node(nid, lvs[a_i], lon, lat)
                v = get_node(nid, lvs[a_i + 1], lon, lat)
                lk = (min(u, v), max(u, v), 1)
                if u != v and lk not in seen_links:
                    seen_links.add(lk)
                    links_out.append([u, v, abs(lvs[a_i + 1] - lvs[a_i]) * 40, 1, 0, 1])

        # Snap anchorable facilities on each floor to nearest graph node on same level (<= 45m)
        nodes_by_lv: dict[int, list[int]] = collections.defaultdict(list)
        for ni, pt in enumerate(nodes_out):
            nodes_by_lv[int(round(pt[2] / 4.0))].append(ni)

        anchors: dict[str, int] = {}
        gates: set[int] = set()
        for fi, fl in enumerate(floors):
            lv = fl["ordinal"]
            cand_nodes = nodes_by_lv.get(lv, [])
            if not cand_nodes:
                continue
            for fj, fac in enumerate(fl["facilities"]):
                if fac["kind"] not in ("platform", "entry", "faregate", "information", "restroom.wheelchair", "elevator"):
                    continue
                fp = (fac["point"][0], fac["point"][1])
                best_n = -1
                best_d = 45.0
                for ni in cand_nodes:
                    d = haversine_m(fp, (nodes_out[ni][0], nodes_out[ni][1]))
                    if d < best_d:
                        best_d = d
                        best_n = ni
                if best_n >= 0:
                    anchors[f"{fi}/{fj}"] = best_n
                    if fac["kind"] == "faregate":
                        gates.add(best_n)

        # Also connect elevators to nearby level nodes within 25m so vertical lifts bridge disconnected floors
        for fi, fl in enumerate(floors):
            lv = fl["ordinal"]
            cand_nodes = nodes_by_lv.get(lv, [])
            for fj, fac in enumerate(fl["facilities"]):
                if fac["kind"] != "elevator":
                    continue
                key = f"{fi}/{fj}"
                if key not in anchors:
                    continue
                enode = anchors[key]
                ep = (nodes_out[enode][0], nodes_out[enode][1])
                for ni in cand_nodes:
                    if ni == enode:
                        continue
                    d = haversine_m(ep, (nodes_out[ni][0], nodes_out[ni][1]))
                    if d <= 20.0:
                        lk = (min(enode, ni), max(enode, ni), 0)
                        if lk not in seen_links:
                            seen_links.add(lk)
                            links_out.append([enode, ni, max(10, int(round(d * 10))), 0, 0, 1])

        if len(anchors) >= 2 and links_out:
            graph = {
                "nodes": nodes_out,
                "links": links_out,
                "anchors": anchors,
                "gates": sorted(gates),
            }
            write_gz(walk_dir / f"{hid}.json.gz", graph)
            walk_graph_hubs.append(hid)

    sha256 = compute_sha256(pbf_path)
    ex_bytes = write_gz(out_dir / "exits.json.gz", clean_exits)
    wk_bytes = write_gz(out_dir / "walks.json.gz", walks)
    access_index = {
        "source": SOURCE_URL,
        "date": as_of,
        "sha256": sha256,
        "license": "ODbL 1.0",
        "exits": total_exits,
        "exitStations": len(clean_exits),
        "walks": len(walks),
        "walkHubs": len(walk_hubs),
        "indoorHubs": indoor_hubs,
        "walkGraphHubs": walk_graph_hubs,
    }
    write_gz(out_dir / "index.json.gz", access_index)
    print(
        f"Built Japan access layer: {total_exits} exits ({ex_bytes / 1024:.1f} KiB raw), "
        f"{len(walks)} hub walks ({wk_bytes / 1024:.1f} KiB raw), "
        f"{len(indoor_hubs)} indoor mega-hubs, {len(walk_graph_hubs)} indoor walk graphs."
    )


if __name__ == "__main__":
    main()
