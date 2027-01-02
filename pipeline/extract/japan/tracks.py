# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.4.0", "shapely==2.2.0", "opencc==1.4.2"]
# ///
"""Build Japan's ODbL 1.0 physical rail network, passenger service systems, stopping tiers,
station numbering/kana metadata, and low-zoom overview from a verified Geofabrik Japan extract."""

from __future__ import annotations

import argparse
import collections
import gzip
import hashlib
import json
import math
import re
from pathlib import Path

import osmium
from opencc import OpenCC
from shapely.geometry import LineString
from shapely.ops import linemerge

ROOT = Path(__file__).resolve().parents[3]
THROUGH_FILE = ROOT / "data/travel/jp-through-running.json"
SOURCE_URL = "https://download.geofabrik.de/asia/japan/japan-270101.osm.pbf"
EXPECTED_SHA256 = "2e1d528915f233e63a87d4c722d9ea6ea37aba26493f782d01cee25a7f0cc1e2"
LICENSE = "© OpenStreetMap contributors, Open Database License 1.0"

T2S = OpenCC("t2s")
S2HK = OpenCC("s2hk")

RAIL_WAY_TYPES = {"rail", "subway", "light_rail", "tram", "monorail", "funicular", "narrow_gauge"}
ROUTE_TYPES = {"train", "subway", "light_rail", "tram", "monorail", "funicular", "railway"}
MASTER_TYPES = {"train", "subway", "light_rail", "tram", "monorail", "funicular"}
CSS_COLORS = {
    "red": "#D81920",
    "blue": "#0066CC",
    "green": "#00854A",
    "darkgreen": "#006400",
    "orange": "#F58220",
    "yellow": "#E5A91C",
    "purple": "#7C3AED",
    "pink": "#E95295",
    "brown": "#8B4513",
    "cyan": "#00A7DB",
    "teal": "#008080",
    "navy": "#003F8A",
    "maroon": "#800020",
    "lime": "#84CC16",
    "gray": "#6B7280",
    "grey": "#6B7280",
    "black": "#222222",
    "white": "#5C6B73",
    "gold": "#D4A017",
    "silver": "#8E9AAF",
    "magenta": "#C026D3",
    "indigo": "#4338CA",
    "crimson": "#DC143C",
    "coral": "#F97316",
    "skyblue": "#0EA5E9",
    "dodgerblue": "#1E90FF",
    "limegreen": "#32CD32",
    "forestgreen": "#228B22",
    "darkblue": "#00338D",
    "darkred": "#991B1B",
    "darkorange": "#C2410C",
    "violet": "#7C3AED",
}

TIER_PATTERNS: list[tuple[str, str, str, str, str, str]] = [
    (r"快速特急|快特|エアポート快特|アクセス特急", "rapid-limited-express", "Rapid Limited Express", "快速特急", "快速特急", "快速特急"),
    (r"特別急行|特急|ライナー|スカイライナー|はるか|ラピート|のぞみ|ひかり|こだま|はやぶさ|こまち|やまびこ|つばさ|かがやき|はくたか|みずほ|さくら", "limited-express", "Limited Express", "特急", "特急", "特急"),
    (r"通勤特急", "commuter-limited-express", "Commuter Limited Express", "通勤特急", "通勤特急", "通勤特急"),
    (r"快速急行", "rapid-express", "Rapid Express", "快速急行", "快速急行", "快速急行"),
    (r"通勤急行", "commuter-express", "Commuter Express", "通勤急行", "通勤急行", "通勤急行"),
    (r"区間急行", "section-express", "Section Express", "区间急行", "區間急行", "区間急行"),
    (r"急行", "express", "Express", "急行", "急行", "急行"),
    (r"新快速", "special-rapid", "Special Rapid", "新快速", "新快速", "新快速"),
    (r"特別快速|特快", "special-rapid", "Special Rapid", "特别快速", "特別快速", "特別快速"),
    (r"通勤快速", "commuter-rapid", "Commuter Rapid", "通勤快速", "通勤快速", "通勤快速"),
    (r"区間快速", "section-rapid", "Section Rapid", "区间快速", "區間快速", "区間快速"),
    (r"快速", "rapid", "Rapid", "快速", "快速", "快速"),
    (r"準急|区間準急|通勤準急", "semi-express", "Semi-Express", "准急", "準急", "準急"),
    (r"各駅停車|各停|普通", "local", "Local", "普通／各站停车", "普通／各站停車", "各駅停車"),
]


def dist_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    return 111195.0 * math.hypot((a[0] - b[0]) * math.cos(math.radians((a[1] + b[1]) / 2.0)), a[1] - b[1])


def clean_color(raw: str | None, fallback: str) -> str:
    if not raw:
        return fallback
    c = raw.strip().lower()
    if re.fullmatch(r"#[0-9a-f]{6}", c):
        return c.upper()
    if re.fullmatch(r"#[0-9a-f]{3}", c):
        return ("#" + "".join(ch * 2 for ch in c[1:])).upper()
    if c in CSS_COLORS:
        return CSS_COLORS[c]
    return fallback


def jp_to_zh(text: str) -> tuple[str, str]:
    zh = T2S.convert(text)
    zh = zh.replace("駅", "站").replace("線", "线").replace("鐵道", "铁道").replace("電鉄", "电铁").replace("電鐵", "电铁")
    zht = S2HK.convert(zh)
    for src, fix in [("曲", "麴"), ("卷", "捲"), ("松", "鬆"), ("谷", "穀"), ("台", "檯")]:
        if src in text and fix in zht:
            zht = zht.replace(fix, src)
    return zh, zht


def norm_ja(text: str | None) -> str:
    if not text:
        return ""
    s = text.strip()
    for suf in ("駅", "停留場", "停留所", "電停"):
        if s.endswith(suf) and len(s) > len(suf):
            s = s[: -len(suf)]
    s = re.sub(r"[\s\u3000・]", "", s)
    return s.replace("ヶ", "ケ").replace("ヵ", "カ").replace("ノ", "の").replace("鉃", "鉄")


def strip_route_variant(name: str) -> str:
    s = re.sub(r"[\s\u3000]+", " ", name).strip()
    # Remove direction suffixes like "(A => B)", "（A→B）", ": A→B", "(外回り)", "(内回り)"
    s = re.sub(r"\s*[\(（][^()（）]*(?:=>|->|→|←|⇒|⇔|～|~|方面|回り|上り|下り|行き|行|系統)[^()（）]*[\)）]\s*$", "", s)
    s = re.sub(r"\s*[:：]\s*.*?(?:=>|->|→|←|⇒|～|~).*$", "", s)
    s = re.sub(r"\s*[\(（](?:北行|南行|東行|西行|内回り|外回り|上り|下り|往復)[\)）]\s*$", "", s)
    # Remove trailing stopping tier keywords to find base corridor name
    s = re.sub(
        r"\s+(?:各駅停車|各停|普通|快速特急|快特|エアポート快特|アクセス特急|通勤特急|特急|快速急行|通勤急行|区間急行|急行|新快速|特別快速|通勤快速|区間快速|快速|区間準急|通勤準急|準急)$",
        "",
        s,
    )
    return s.strip()


def detect_tier(name: str, tags: dict[str, str]) -> tuple[str, str, str, str, str] | None:
    svc = tags.get("service", "")
    text = f"{name} {svc}"
    for pat, tid, en, zh, zht, loc in TIER_PATTERNS:
        if re.search(pat, text):
            return tid, en, zh, zht, loc
    return None


def classify_way_mode(tags: dict[str, str]) -> str:
    rw = tags.get("railway", "rail")
    if tags.get("highspeed") == "yes" or "新幹線" in (tags.get("name") or "") or tags.get("voltage") == "25000":
        return "shinkansen"
    if rw == "subway":
        return "subway"
    if rw == "tram":
        return "tram"
    if rw == "monorail":
        return "monorail"
    if rw == "funicular":
        return "funicular"
    if rw == "light_rail":
        name = tags.get("name") or ""
        if any(k in name for k in ("リニモ", "東部丘陵")):
            return "maglev"
        if any(k in name for k in ("ライナー", "ゆりかもめ", "ポートタウン", "シーサイド", "アストラム", "舎人", "ニューシャトル")):
            return "agt"
        return "tram"
    return "rail"


def is_abandoned(tags: dict[str, str]) -> bool:
    for k in ("disused", "abandoned", "construction", "proposed", "razed", "removed", "historic"):
        if tags.get(k) in ("yes", "rail", "railway", "train", "tram", "subway"):
            return True
    name = tags.get("name", "")
    if any(w in name for w in ("古い", "廃止", "廃線", "休止", "未成", "建設中")):
        return True
    return False


def save_gz(folder: Path, name: str, obj) -> int:
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")
    if len(text) > 14 * 1024 * 1024:
        raise ValueError(f"Oversized asset {name}: {len(text)} bytes")
    out = folder / (name + ".json.gz")
    tmp = out.with_suffix(".tmp")
    tmp.write_bytes(gzip.compress(text, compresslevel=8, mtime=0))
    tmp.replace(out)
    return len(text)


def frame_of(points) -> list[float]:
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    return [round(min(xs), 5), round(min(ys), 5), round(max(xs), 5), round(max(ys), 5)]


def build(pbf_path: Path, date_str: str, folder: Path) -> None:
    out_dir = folder / "network"
    print(f"Verifying SHA256 of {pbf_path}...", flush=True)
    with pbf_path.open("rb") as f:
        got_sha = hashlib.file_digest(f, "sha256").hexdigest()
    if got_sha != EXPECTED_SHA256:
        raise SystemExit(f"Unexpected PBF SHA256: {got_sha} != {EXPECTED_SHA256}")

    directory = json.loads(gzip.decompress((folder / "directory.json.gz").read_bytes()).decode("utf-8"))
    operators_by_id = {o["id"]: o for o in directory["operators"]}
    stations_list = directory["stations"]
    stations_by_id = {s["id"]: s for s in stations_list}
    lines_by_id = {ln["id"]: ln for ln in directory["lines"]}
    through_cfg = json.loads(THROUGH_FILE.read_text("utf-8"))

    # Spatial grid for directory stations (20 cells per degree ~ 5km)
    st_grid: dict[tuple[int, int], list[dict]] = collections.defaultdict(list)
    for s in stations_list:
        lng, lat = s["position"]
        st_grid[(int(lng * 20), int(lat * 20))].append(s)

    def match_station(
        pos: tuple[float, float],
        name_ja: str | None = None,
        hint_op: str | None = None,
        max_dist: float = 450.0,
    ) -> dict | None:
        gx, gy = int(pos[0] * 20), int(pos[1] * 20)
        nname = norm_ja(name_ja)
        best = None
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for s in st_grid[(gx + dx, gy + dy)]:
                    d = dist_m(pos, (s["position"][0], s["position"][1]))
                    if d > max_dist:
                        continue
                    sn = norm_ja(s["local"])
                    exact = bool(nname and sn == nname)
                    partial = bool(nname and sn and (nname in sn or sn in nname))
                    op_ok = bool(hint_op and s["operator"] == hint_op)
                    score = (
                        0 if (exact and op_ok) else 1 if exact else 2 if (partial and op_ok) else 3 if op_ok else 4 if partial else 5,
                        round(d),
                    )
                    if best is None or score < best[0]:
                        best = (score, d, s)
        if best is None:
            return None
        # Require name match if distance > 180m
        if best[0][0] >= 5 and best[1] > 180.0:
            return None
        return best[2]

    # Normalize operator lookup from OSM operator strings
    op_alias: dict[str, str] = {}
    for o in directory["operators"]:
        for key in (o["local"], o["name"], o["id"], o["local"].replace("株式会社", ""), o["local"].replace("鉄道", "鉄")):
            k = norm_ja(key).lower()
            if k:
                op_alias[k] = o["id"]
    op_alias.update(
        {
            "jreast": "jr-east",
            "jrcentral": "jr-central",
            "jrwest": "jr-west",
            "jrkyushu": "jr-kyushu",
            "jrhokkaido": "jr-hokkaido",
            "jrshikoku": "jr-shikoku",
            "tokyometro": "tokyo-metro",
            "東京都交通局": "toei",
            "toei": "toei",
            "osakametro": "osaka-metro",
            "箱根登山鉄道": "odakyu-hakone",
            "京浜急行": "keikyu",
            "京急": "keikyu",
            "東急": "tokyu",
            "小田急": "odakyu",
            "京王": "keio",
            "西武": "seibu",
            "東武": "tobu",
            "京成": "keisei",
            "相鉄": "sotetsu",
            "名鉄": "meitetsu",
            "近鉄": "kintetsu",
            "南海": "nankai",
            "京阪": "keihan",
            "阪急": "hankyu",
            "阪神": "hanshin",
            "西鉄": "nishitetsu",
            "横浜市交通局": "yokohama-municipal",
            "名古屋市交通局": "nagoya-municipal",
            "京都市交通局": "kyoto-municipal",
            "神戸市交通局": "kobe-municipal",
            "福岡市交通局": "fukuoka-municipal",
            "札幌市交通局": "sapporo-municipal",
            "仙台市交通局": "sendai-municipal",
            "富士急行": "fujikyu",
            "新京成電鉄": "keisei",
        }
    )

    def resolve_op(raw_op: str | None) -> str | None:
        if not raw_op:
            return None
        cleaned = norm_ja(raw_op).replace("株式会社", "").lower()
        if cleaned in op_alias:
            return op_alias[cleaned]
        for k, oid in op_alias.items():
            if len(k) >= 3 and (k in cleaned or cleaned in k):
                return oid
        return None

    # Pass 1: Read railway ways, station nodes, route relations and route_masters from PBF
    print("Reading Japan OSM railway ways, station nodes, and route relations...", flush=True)
    nodes: dict[int, tuple[float, float]] = {}
    ways: dict[int, dict] = {}
    osm_stations: dict[int, dict] = {}
    routes: dict[int, dict] = {}
    masters: dict[int, dict] = {}

    proc = (
        osmium.FileProcessor(str(pbf_path))
        .with_locations("flex_mem")
        .with_filter(
            osmium.filter.TagFilter(
                ("railway", "rail"),
                ("railway", "subway"),
                ("railway", "light_rail"),
                ("railway", "tram"),
                ("railway", "monorail"),
                ("railway", "funicular"),
                ("railway", "narrow_gauge"),
                ("railway", "station"),
                ("railway", "halt"),
                ("railway", "tram_stop"),
                ("public_transport", "stop_position"),
                ("route", "train"),
                ("route", "subway"),
                ("route", "light_rail"),
                ("route", "tram"),
                ("route", "monorail"),
                ("route", "funicular"),
                ("route", "railway"),
                ("route_master", "train"),
                ("route_master", "subway"),
                ("route_master", "light_rail"),
                ("route_master", "tram"),
                ("route_master", "monorail"),
                ("route_master", "funicular"),
            )
        )
    )

    for item in proc:
        t = dict(item.tags)
        if item.is_node():
            if not item.location.valid():
                continue
            pos = (round(item.location.lon, 5), round(item.location.lat, 5))
            if not (122.0 <= pos[0] <= 154.0 and 20.0 <= pos[1] <= 46.0):
                continue
            rw = t.get("railway")
            if rw in ("station", "halt", "tram_stop") or t.get("public_transport") == "stop_position":
                osm_stations[item.id] = {
                    "id": item.id,
                    "pos": pos,
                    "rw": rw or "stop_position",
                    "name": t.get("name", ""),
                    "en": t.get("name:en", ""),
                    "kana": t.get("name:ja-Hira") or t.get("name:ja_kana") or t.get("name:ja-Kana") or "",
                    "ref": t.get("ref", ""),
                    "operator": t.get("operator", ""),
                }
        elif item.is_way():
            rw = t.get("railway")
            if rw not in RAIL_WAY_TYPES or len(item.nodes) < 2 or is_abandoned(t):
                continue
            w_nodes = []
            valid = True
            for nd in item.nodes:
                if not nd.location.valid():
                    valid = False
                    break
                pt = (round(nd.lon, 5), round(nd.lat, 5))
                if not (122.0 <= pt[0] <= 154.0 and 20.0 <= pt[1] <= 46.0):
                    valid = False
                    break
                nodes[nd.ref] = pt
                w_nodes.append(nd.ref)
            if not valid or len(w_nodes) < 2:
                continue
            ways[item.id] = {
                "nodes": w_nodes,
                "mode": classify_way_mode(t),
                "name": t.get("name", ""),
                "operator": resolve_op(t.get("operator")),
                "service": t.get("service", ""),
                "usage": t.get("usage", ""),
                "gauge": t.get("gauge", ""),
                "electrified": t.get("electrified", ""),
                "voltage": t.get("voltage", ""),
                "frequency": t.get("frequency", ""),
                "speed": t.get("maxspeed", ""),
                "tunnel": t.get("tunnel") in ("yes", "building_passage", "avalanche_protector"),
                "bridge": t.get("bridge") in ("yes", "viaduct", "cantilever", "movable"),
            }
        elif item.is_relation():
            if is_abandoned(t):
                continue
            rtype = t.get("type")
            if rtype == "route" and t.get("route") in ROUTE_TYPES:
                way_refs = [m.ref for m in item.members if m.type == "w"]
                stop_refs = [m.ref for m in item.members if m.type == "n" and ("stop" in m.role or m.role == "")]
                if not way_refs:
                    continue
                routes[item.id] = {
                    "id": item.id,
                    "route": t["route"],
                    "name": t.get("name", ""),
                    "en": t.get("name:en", ""),
                    "zh": t.get("name:zh-Hans") or t.get("name:zh", ""),
                    "zhHant": t.get("name:zh-Hant", ""),
                    "ref": t.get("ref", ""),
                    "operator": t.get("operator", ""),
                    "network": t.get("network", ""),
                    "colour": t.get("colour", ""),
                    "service": t.get("service", ""),
                    "ways": way_refs,
                    "stops": stop_refs,
                }
            elif rtype == "route_master" and t.get("route_master") in MASTER_TYPES:
                rel_refs = [m.ref for m in item.members if m.type == "r"]
                if not rel_refs:
                    continue
                masters[item.id] = {
                    "id": item.id,
                    "route_master": t["route_master"],
                    "name": t.get("name", ""),
                    "en": t.get("name:en", ""),
                    "zh": t.get("name:zh-Hans") or t.get("name:zh", ""),
                    "zhHant": t.get("name:zh-Hant", ""),
                    "ref": t.get("ref", ""),
                    "operator": t.get("operator", ""),
                    "colour": t.get("colour", ""),
                    "members": rel_refs,
                }

    print(
        f"Loaded {len(ways)} ways, {len(nodes)} vertices, {len(osm_stations)} station/stop nodes, "
        f"{len(routes)} routes, {len(masters)} route_masters.",
        flush=True,
    )

    # 2. Match OSM station nodes to directory stations -> station-meta (kana + station numbers + osmId)
    station_meta: dict[str, dict] = {}
    osm_node_to_station: dict[int, str] = {}

    for nid, st in osm_stations.items():
        if st["rw"] == "stop_position":
            continue
        hint = resolve_op(st["operator"])
        m = match_station(st["pos"], st["name"], hint, 350.0)
        if not m:
            continue
        sid = m["id"]
        osm_node_to_station[nid] = sid
        meta = station_meta.setdefault(sid, {})
        if st["kana"] and not meta.get("kana"):
            meta["kana"] = st["kana"]
        if st["ref"]:
            parts = [p.strip() for p in re.split(r"[;,/\s]+", st["ref"]) if p.strip() and len(p.strip()) <= 10]
            # Keep genuine Japanese station codes like JY01, M16, KS02, UEN, A01, OH01, I-13
            valid_codes = [p for p in parts if re.fullmatch(r"[A-Za-z]{1,4}[-]?\d{1,3}[A-Za-z]?|[A-Z]{3}", p)]
            if valid_codes:
                existing = set(meta.get("codes", []))
                existing.update(valid_codes)
                meta["codes"] = sorted(existing)
        if "osmId" not in meta:
            meta["osmId"] = nid

    # Also resolve stop_position nodes for route stop extraction
    for nid, st in osm_stations.items():
        if nid in osm_node_to_station:
            continue
        hint = resolve_op(st["operator"])
        m = match_station(st["pos"], st["name"], hint, 300.0)
        if m:
            osm_node_to_station[nid] = m["id"]

    # 3. Assemble canonical Passenger Service Lines from route_masters + orphan passenger routes
    claimed_routes: set[int] = set()
    service_groups: list[dict] = []

    def route_mode(r_kind: str, name: str, op_id: str | None) -> str:
        if "新幹線" in name or "shinkansen" in name.lower():
            return "shinkansen"
        if r_kind == "funicular":
            return "funicular"
        if r_kind == "monorail":
            return "monorail"
        if r_kind == "subway" or op_id in ("tokyo-metro", "osaka-metro", "yokohama-municipal", "nagoya-municipal", "kyoto-municipal", "kobe-municipal", "fukuoka-municipal", "sapporo-municipal", "sendai-municipal"):
            if op_id == "osaka-metro" and "ポートタウン" in name:
                return "agt"
            return "subway"
        if r_kind == "tram":
            return "tram"
        if r_kind == "light_rail":
            if op_id == "linimo" or "リニモ" in name:
                return "maglev"
            if op_id in ("yurikamome", "kobe-new-transit", "astram", "kanazawa-seaside", "new-shuttle", "yamaman") or "舎人" in name:
                return "agt"
            return "tram"
        return "rail"

    # 3a. Process route_masters first
    for mid, m in sorted(masters.items()):
        child_routes = [routes[rid] for rid in m["members"] if rid in routes and routes[rid]["route"] != "railway"]
        if not child_routes:
            continue
        for r in child_routes:
            claimed_routes.add(r["id"])
        service_groups.append(
            {
                "key": f"m{mid}",
                "name": m["name"] or strip_route_variant(child_routes[0]["name"]),
                "en": m["en"] or child_routes[0]["en"],
                "zh": m["zh"] or child_routes[0]["zh"],
                "zhHant": m["zhHant"] or child_routes[0]["zhHant"],
                "ref": m["ref"] or child_routes[0]["ref"],
                "operator": m["operator"] or child_routes[0]["operator"],
                "colour": m["colour"] or child_routes[0]["colour"],
                "kind": m["route_master"],
                "routes": child_routes,
                "osmIds": [mid] + [r["id"] for r in child_routes],
            }
        )

    # 3b. Group remaining unclaimed passenger routes (excluding route=railway which are infrastructure) by (operator, base_name)
    orphan_buckets: dict[tuple[str, str, str], list[dict]] = collections.defaultdict(list)
    for rid, r in sorted(routes.items()):
        if rid in claimed_routes or r["route"] == "railway":
            continue
        base = strip_route_variant(r["name"])
        if not base:
            continue
        op_hint = resolve_op(r["operator"]) or norm_ja(r["operator"])
        orphan_buckets[(r["route"], op_hint, base)].append(r)

    for (r_kind, _, base), rlist in sorted(orphan_buckets.items()):
        lead = rlist[0]
        service_groups.append(
            {
                "key": f"r{lead['id']}",
                "name": base,
                "en": strip_route_variant(lead["en"]) if lead["en"] else "",
                "zh": strip_route_variant(lead["zh"]) if lead["zh"] else "",
                "zhHant": strip_route_variant(lead["zhHant"]) if lead["zhHant"] else "",
                "ref": lead["ref"],
                "operator": lead["operator"],
                "colour": lead["colour"],
                "kind": r_kind,
                "routes": rlist,
                "osmIds": [r["id"] for r in rlist],
            }
        )

    # 3c. Also pull in route=railway relations whose name is not yet represented (useful for rural lines without route=train!)
    existing_norm_names = {norm_ja(g["name"]) for g in service_groups}
    for rid, r in sorted(routes.items()):
        if r["route"] != "railway" or not r["name"]:
            continue
        base = strip_route_variant(r["name"])
        if not base or norm_ja(base) in existing_norm_names:
            continue
        existing_norm_names.add(norm_ja(base))
        service_groups.append(
            {
                "key": f"rw{rid}",
                "name": base,
                "en": strip_route_variant(r["en"]) if r["en"] else "",
                "zh": strip_route_variant(r["zh"]) if r["zh"] else "",
                "zhHant": strip_route_variant(r["zhHant"]) if r["zhHant"] else "",
                "ref": r["ref"],
                "operator": r["operator"],
                "colour": r["colour"],
                "kind": "train",
                "routes": [r],
                "osmIds": [rid],
            }
        )

    # Build way -> service list & finalize JpServiceLine records
    way_services: dict[int, list[str]] = collections.defaultdict(list)
    services_out: list[dict] = []
    service_shapes: dict[str, list[list[list[float]]]] = {}
    used_service_ids: set[str] = set()

    for g in service_groups:
        valid_ways = []
        seen_w = set()
        for r in g["routes"]:
            for wid in r["ways"]:
                if wid in ways and wid not in seen_w:
                    seen_w.add(wid)
                    valid_ways.append(wid)
        if not valid_ways:
            continue

        # Collect ordered stops per child route and detect stopping tiers
        tier_stops: dict[str, tuple[str, str, str, str, list[str]]] = {}
        best_stops: list[str] = []
        all_matched_ops: collections.Counter[str] = collections.Counter()
        statutory_counts: collections.Counter[str] = collections.Counter()

        for r in g["routes"]:
            r_stops: list[str] = []
            for nid in r["stops"]:
                sid = osm_node_to_station.get(nid)
                if sid and (not r_stops or r_stops[-1] != sid):
                    r_stops.append(sid)
            if len(r_stops) > len(best_stops):
                best_stops = r_stops
            for sid in r_stops:
                st = stations_by_id[sid]
                all_matched_ops[st["operator"]] += 1
                for lref in st["lines"]:
                    statutory_counts[lref["line"]] += 1
            tier = detect_tier(r["name"], {"service": r.get("service", "")})
            if tier and len(r_stops) >= 2:
                tid, ten, tzh, tzht, tloc = tier
                prev = tier_stops.get(tid)
                if prev is None or len(r_stops) > len(prev[4]):
                    tier_stops[tid] = (ten, tzh, tzht, tloc, r_stops)

        # Fallback: if relation had no stop members (common on route=railway), snap stations along ways using directory lines
        op_id = resolve_op(g["operator"])
        if not op_id and all_matched_ops:
            op_id = all_matched_ops.most_common(1)[0][0]
        if not op_id:
            # Try majority operator on constituent ways
            w_ops = collections.Counter(ways[wid]["operator"] for wid in valid_ways if ways[wid]["operator"])
            if w_ops:
                op_id = w_ops.most_common(1)[0][0]
        if not op_id or op_id not in operators_by_id:
            continue

        # Ensure service has stations (fallback to nearest stations of matching statutory line if route lacked stop nodes)
        if len(best_stops) < 2:
            # Match by name to directory statutory lines of this operator
            gn = norm_ja(g["name"])
            for ln in directory["lines"]:
                if ln["operator"] == op_id and (norm_ja(ln["local"]) in gn or gn in norm_ja(ln["local"])):
                    best_stops = list(ln["stations"])
                    statutory_counts[ln["id"]] += len(best_stops)
                    break
        if len(best_stops) < 2:
            continue

        # Deduplicate service ID
        sid_key = f"jp-svc-{op_id}-{g['key']}"
        if sid_key in used_service_ids:
            continue
        used_service_ids.add(sid_key)

        # Compute length and simplified MultiLineString geometry
        way_geoms = []
        total_km = 0.0
        for wid in valid_ways:
            pts = [nodes[nid] for nid in ways[wid]["nodes"]]
            if len(pts) >= 2:
                way_geoms.append(LineString(pts))
                for i in range(1, len(pts)):
                    total_km += dist_m(pts[i - 1], pts[i]) / 1000.0
        if not way_geoms:
            continue

        merged = linemerge(way_geoms)
        parts = list(getattr(merged, "geoms", [merged]))
        simplified_paths: list[list[list[float]]] = []
        for part in parts:
            simp = part.simplify(0.0004, preserve_topology=False)
            coords = [[round(x, 5), round(y, 5)] for x, y in simp.coords]
            if len(coords) >= 2:
                simplified_paths.append(coords)
        if not simplified_paths:
            continue

        mode = route_mode(g["kind"], g["name"], op_id)
        color = clean_color(g["colour"], operators_by_id[op_id]["color"])
        zh, zht = jp_to_zh(g["name"])
        if g["zh"]:
            zh = g["zh"]
        if g["zhHant"]:
            zht = g["zhHant"]
        en = g["en"] or g["name"]
        code = g["ref"].strip() if g["ref"] and len(g["ref"].strip()) <= 8 else None

        multi_ops = [oid for oid, cnt in all_matched_ops.most_common() if cnt >= 2 and oid in operators_by_id]
        stat_lines = [lid for lid, cnt in statutory_counts.most_common(6) if cnt >= 2 and lid in lines_by_id]

        shard = int(hashlib.sha1(sid_key.encode()).hexdigest()[:4], 16) % 16
        svc_rec: dict = {
            "id": sid_key,
            "operator": op_id,
            "name": en,
            "zh": zh,
            "zhHant": zht,
            "local": g["name"],
            "mode": mode,
            "color": color,
            "statutoryLines": stat_lines,
            "stops": best_stops,
            "distanceKm": round(total_km, 1),
            "shapeShard": shard,
            "osmIds": g["osmIds"][:12],
        }
        if len(multi_ops) > 1:
            svc_rec["operators"] = multi_ops
        if code:
            svc_rec["code"] = code
        if len(tier_stops) >= 2:
            svc_rec["tiers"] = [
                {"id": tid, "name": ten, "zh": tzh, "zhHant": tzht, "local": tloc, "stops": tstops}
                for tid, (ten, tzh, tzht, tloc, tstops) in sorted(tier_stops.items())
            ]

        services_out.append(svc_rec)
        service_shapes[sid_key] = simplified_paths
        for wid in valid_ways:
            if len(way_services[wid]) < 8:
                way_services[wid].append(sid_key)

    # 4. Link Through-Running Corridors to matched services
    through_out: list[dict] = []
    for corr in through_cfg:
        matched_svcs = []
        for s in services_out:
            hay = f"{s['local']} {s['name']}"
            if s["operator"] in corr["operators"] and any(kw in hay for kw in corr["keywords"]):
                matched_svcs.append(s["id"])
        # Keep top representative services (avoid bloating with dozens of branch duplicates)
        matched_svcs = sorted(set(matched_svcs))[:24]
        through_out.append(
            {
                "id": corr["id"],
                "name": corr["name"],
                "zh": corr["zh"],
                "zhHant": corr["zhHant"],
                "local": corr["local"],
                "operators": corr["operators"],
                "services": matched_svcs,
                "junctions": corr["junctions"],
                "note": corr["note"],
            }
        )
        for sid in matched_svcs:
            # Attach corridor ID back onto service
            for s in services_out:
                if s["id"] == sid:
                    s.setdefault("through", []).append(corr["id"])

    for s in services_out:
        if "through" in s:
            s["through"] = sorted(set(s["through"]))

    services_out.sort(key=lambda s: (-len(s["stops"]), -s["distanceKm"], s["id"]))

    # 5. Build national low-zoom overview (simplified lines for all services + Shinkansen)
    overview_out = []
    for s in services_out:
        paths = service_shapes[s["id"]]
        # Simplify aggressively for national zoom 4..8 overview
        tol = 0.004 if s["mode"] in ("shinkansen", "rail") else 0.0015
        ov_paths = []
        for coords in paths:
            ls = LineString(coords).simplify(tol, preserve_topology=False)
            if ls.length < 0.002 and s["mode"] == "rail":
                continue
            pts = [[round(x, 4), round(y, 4)] for x, y in ls.coords]
            if len(pts) >= 2:
                ov_paths.append(pts)
        if ov_paths:
            overview_out.append([s["id"], s["color"], s["mode"], ov_paths])

    # 6. Build adaptive KD-tree physical track cells
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in out_dir.glob("*.json.gz"):
        old.unlink()

    joins = collections.Counter(nid for w in ways.values() for nid in w["nodes"])
    way_centers = {}
    gauges = collections.Counter()
    electrifications = collections.Counter()

    for wid, w in ways.items():
        pts = [nodes[nid] for nid in w["nodes"]]
        mid = pts[len(pts) // 2]
        way_centers[wid] = mid
        if w["gauge"]:
            gauges[w["gauge"]] += 1
        if w["voltage"] and w["electrified"] not in ("no", ""):
            label = f"{w['voltage']}V" + (f" {w['frequency']}Hz" if w["frequency"] and w["frequency"] != "0" else " DC")
            electrifications[label] += 1
        elif w["electrified"] == "no":
            electrifications["non-electrified"] += 1

    cells_meta: list[dict] = []

    def cut(wids: list[int]) -> None:
        if len(wids) > 1800:
            xs = [way_centers[i][0] for i in wids]
            ys = [way_centers[i][1] for i in wids]
            axis = 0 if (max(xs) - min(xs)) > (max(ys) - min(ys)) else 1
            wids.sort(key=lambda i: way_centers[i][axis])
            mid = len(wids) // 2
            cut(wids[:mid])
            cut(wids[mid:])
            return
        tracks = []
        all_pts = []
        for wid in wids:
            w = ways[wid]
            path_ids = w["nodes"]
            path = [[nodes[n][0], nodes[n][1]] for n in path_ids]
            all_pts.extend(path)
            jn = [[i, n] for i, n in enumerate(path_ids) if i in (0, len(path_ids) - 1) or joins[n] > 1]
            row: dict = {
                "id": wid,
                "mode": w["mode"],
                "services": way_services.get(wid, []),
                "nodes": jn,
                "path": path,
            }
            for field in ("name", "operator", "service", "usage", "gauge", "electrified", "voltage", "frequency", "speed"):
                if w[field]:
                    row[field] = w[field]
            if w["tunnel"]:
                row["tunnel"] = True
            if w["bridge"]:
                row["bridge"] = True
            tracks.append(row)
        cell_name = f"tracks-{len(cells_meta)}"
        save_gz(out_dir, cell_name, tracks)
        cells_meta.append({"file": cell_name, "frame": frame_of(all_pts), "total": len(tracks)})

    cut(list(ways.keys()))

    # 7. Save sharded service shapes (16 shards), services, through-running, station-meta, overview, network
    shards: list[dict[str, list[list[list[float]]]]] = [{} for _ in range(16)]
    for s in services_out:
        shards[s["shapeShard"]][s["id"]] = service_shapes[s["id"]]
    for idx, bucket in enumerate(shards):
        save_gz(out_dir, f"service-shapes-{idx}", bucket)

    save_gz(out_dir, "services", services_out)
    save_gz(out_dir, "through", through_out)
    save_gz(out_dir, "station-meta", station_meta)
    save_gz(out_dir, "overview", overview_out)
    save_gz(
        out_dir,
        "network",
        {
            "source": SOURCE_URL,
            "date": date_str,
            "sha256": got_sha,
            "license": LICENSE,
            "tracks": len(ways),
            "vertices": len(nodes),
            "gauges": dict(gauges.most_common(12)),
            "electrifications": dict(electrifications.most_common(12)),
            "cells": cells_meta,
        },
    )

    codes_cnt = sum(1 for m in station_meta.values() if m.get("codes"))
    kana_cnt = sum(1 for m in station_meta.values() if m.get("kana"))
    tier_cnt = sum(1 for s in services_out if s.get("tiers"))
    print(
        f"Built Japan OSM rail network in {out_dir}: {len(ways)} tracks in {len(cells_meta)} cells, "
        f"{len(services_out)} passenger services ({tier_cnt} with stopping tiers), {len(through_out)} through corridors, "
        f"{codes_cnt} stations with station numbers, {kana_cnt} with kana readings.",
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pbf", type=Path, help="Geofabrik Japan extract")
    parser.add_argument("date", nargs="?", default="2027-01-01")
    parser.add_argument("--folder", type=Path, default=ROOT / ".cache/transport/jp-rail")
    args = parser.parse_args()
    build(args.pbf, args.date, args.folder)
