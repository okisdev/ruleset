# /// script
# requires-python = ">=3.11"
# dependencies = ["osmium==4.4.0"]
# ///
"""Build Singapore bus route shapes from a verified BBBike OSM extract and LTA DataMall JSON.

Run offline with:
  uv run pipeline/extract/singapore/shapes.py <singapore.pbf> <bus-routes.json> <bus-stops.json>
"""

import argparse
import gzip
import json
import math
import statistics
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import osmium

DEFAULT_FOLDER = Path(__file__).resolve().parents[3] / ".cache/transport/sg-transit"
DEFAULT_VERIFY = ("190.1", "190.2", "11.1", "36.1")

# Local equirectangular scale centered on Singapore (1.35 N).
LAT0 = 1.35
M_PER_DEG_LAT = 110_574.0
M_PER_DEG_LON = 111_320.0 * math.cos(math.radians(LAT0))

STOP_ROLES = frozenset(
    {
        "stop",
        "stop_entry_only",
        "stop_exit_only",
        "platform",
        "platform_entry_only",
        "platform_exit_only",
    }
)

# Strict acceptance thresholds: skip uncertain shapes rather than emitting bad geometry.
MAX_STOP_DIST_M = 140.0
MAX_TERMINAL_DIST_M = 300.0
MIN_MATCH_RATIO = 0.85
MAX_MEDIAN_DIST_M = 45.0
MAX_P90_DIST_M = 100.0
MAX_BACKTRACK_M = 35.0
MAX_WRONG_WAY_RATIO = 0.08
SIMPLIFY_TOL_M = 3.5
SKIP_PENALTY = 500.0


@dataclass(frozen=True)
class StopCall:
    seq: int
    code: str
    lon: float
    lat: float
    distance_km: float | None


@dataclass(frozen=True)
class WayData:
    id: int
    nodes: tuple[int, ...]
    coords: tuple[tuple[float, float], ...]
    oneway: int  # +1 forward only, -1 reverse only, 0 bidirectional
    roundabout: bool


@dataclass(frozen=True)
class BusRelation:
    id: int
    ref: str
    name: str
    from_tag: str
    to_tag: str
    way_ids: tuple[int, ...]
    stop_codes: frozenset[str]


@dataclass(frozen=True)
class Alignment:
    rel_ids: tuple[int, ...]
    coords: list[tuple[float, float]]
    total_m: float
    wrong_way_m: float
    matched_count: int
    total_stops: int
    first_idx: int
    last_idx: int
    s_first: float
    s_last: float
    median_dist: float
    p90_dist: float
    max_non_terminal_dist: float
    lta_total_m: float | None
    stop_ref_hits: int
    score: float


def to_xy(lon: float, lat: float) -> tuple[float, float]:
    return lon * M_PER_DEG_LON, lat * M_PER_DEG_LAT


def seg_dist_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot((b[0] - a[0]) * M_PER_DEG_LON, (b[1] - a[1]) * M_PER_DEG_LAT)


def polyline_length_m(coords: list[tuple[float, float]]) -> float:
    return sum(seg_dist_m(a, b) for a, b in zip(coords, coords[1:]))


def oneway_dir(tags) -> int:
    if (
        tags.get("oneway:bus") == "no"
        or tags.get("busway") == "opposite_lane"
        or tags.get("busway:left") == "opposite_lane"
        or tags.get("busway:right") == "opposite_lane"
    ):
        return 0
    ow = tags.get("oneway", "")
    if ow in ("yes", "true", "1"):
        return 1
    if ow in ("-1", "reverse"):
        return -1
    if ow == "no":
        return 0
    if tags.get("junction") in ("roundabout", "circular"):
        return 1
    if tags.get("highway") in ("motorway", "motorway_link"):
        return 1
    return 0


def load_lta_patterns(
    routes_path: Path, stops_path: Path
) -> dict[str, tuple[str, int, list[StopCall]]]:
    raw_stops = json.loads(stops_path.read_text(encoding="utf-8"))
    stops_by_code: dict[str, tuple[float, float]] = {}
    for row in raw_stops:
        code = str(row.get("BusStopCode", "")).strip()
        lat = row.get("Latitude")
        lon = row.get("Longitude")
        if (
            code
            and isinstance(lat, (int, float))
            and isinstance(lon, (int, float))
            and math.isfinite(lat)
            and math.isfinite(lon)
            and (lat != 0 or lon != 0)
        ):
            stops_by_code[code] = (float(lon), float(lat))

    raw_routes = json.loads(routes_path.read_text(encoding="utf-8"))
    grouped: dict[tuple[str, int], list[tuple[int, str, float | None]]] = defaultdict(list)
    for row in raw_routes:
        service_no = str(row.get("ServiceNo", "")).strip()
        direction = row.get("Direction")
        seq = row.get("StopSequence")
        code = str(row.get("BusStopCode", "")).strip()
        dist = row.get("Distance")
        if not service_no or direction is None or seq is None or not code:
            continue
        dist_km = (
            float(dist)
            if isinstance(dist, (int, float)) and math.isfinite(dist) and dist >= 0
            else None
        )
        grouped[(service_no, int(direction))].append((int(seq), code, dist_km))

    patterns: dict[str, tuple[str, int, list[StopCall]]] = {}
    for (service_no, direction), rows in grouped.items():
        rows.sort(key=lambda item: item[0])
        calls: list[StopCall] = []
        seen_seq: set[int] = set()
        for seq, code, dist_km in rows:
            if seq in seen_seq:
                continue
            seen_seq.add(seq)
            pos = stops_by_code.get(code)
            if pos is None:
                continue
            calls.append(StopCall(seq=seq, code=code, lon=pos[0], lat=pos[1], distance_km=dist_km))
        key = f"{service_no}.{direction}"
        patterns[key] = (service_no, direction, calls)
    return patterns


def read_osm_bus_data(
    pbf_path: Path, target_refs: set[str]
) -> tuple[dict[str, list[BusRelation]], dict[int, WayData]]:
    """Two-pass offline PBF read: collect bus relations + stop refs, then load referenced ways."""
    stop_refs: dict[tuple[str, int], str] = {}
    raw_relations: list[tuple[int, str, str, str, str, list[int], list[tuple[str, int]]]] = []
    needed_ways: set[int] = set()

    pass1 = osmium.FileProcessor(str(pbf_path)).with_filter(
        osmium.filter.TagFilter(
            ("route", "bus"),
            ("highway", "bus_stop"),
            ("public_transport", "platform"),
            ("public_transport", "stop_position"),
        )
    )
    for item in pass1:
        tags = item.tags
        if item.is_node():
            ref = tags.get("ref", "").strip()
            if ref:
                stop_refs[("n", item.id)] = ref
        elif item.is_way():
            ref = tags.get("ref", "").strip()
            if ref:
                stop_refs[("w", item.id)] = ref
        elif item.is_relation():
            if tags.get("type") != "route" or tags.get("route") != "bus":
                continue
            if tags.get("state") in ("proposed", "abandoned", "disused"):
                continue
            ref_raw = tags.get("ref", "").strip()
            if not ref_raw:
                continue
            ref_norm = ref_raw.upper()
            if ref_norm not in target_refs:
                continue

            way_ids: list[int] = []
            stop_members: list[tuple[str, int]] = []
            has_forward = False
            has_backward = False
            for m in item.members:
                role = m.role or ""
                if role in STOP_ROLES:
                    stop_members.append((m.type, m.ref))
                    continue
                if m.type != "w":
                    continue
                if role == "forward":
                    has_forward = True
                elif role == "backward":
                    has_backward = True
                elif role != "":
                    # Ignore non-route helper roles (e.g. hail_and_ride, alternative).
                    continue
                way_ids.append(m.ref)

            # Reject PTv1 bidirectional relations that mix forward and backward ways.
            if not way_ids or (has_forward and has_backward):
                continue

            needed_ways.update(way_ids)
            raw_relations.append(
                (
                    item.id,
                    ref_norm,
                    tags.get("name", ""),
                    tags.get("from", ""),
                    tags.get("to", ""),
                    way_ids,
                    stop_members,
                )
            )

    relations_by_ref: dict[str, list[BusRelation]] = defaultdict(list)
    for rel_id, ref_norm, name, from_tag, to_tag, way_ids, stop_members in raw_relations:
        codes = frozenset(
            stop_refs[key] for key in stop_members if key in stop_refs
        )
        relations_by_ref[ref_norm].append(
            BusRelation(
                id=rel_id,
                ref=ref_norm,
                name=name,
                from_tag=from_tag,
                to_tag=to_tag,
                way_ids=tuple(way_ids),
                stop_codes=codes,
            )
        )

    ways: dict[int, WayData] = {}
    if needed_ways:
        pass2 = (
            osmium.FileProcessor(str(pbf_path))
            .with_locations("flex_mem")
            .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
        )
        for item in pass2:
            if not item.is_way() or item.id not in needed_ways:
                continue
            if len(item.nodes) < 2:
                continue
            node_ids: list[int] = []
            coords: list[tuple[float, float]] = []
            valid = True
            for node in item.nodes:
                if not node.location.valid():
                    valid = False
                    break
                node_ids.append(node.ref)
                coords.append((round(node.lon, 6), round(node.lat, 6)))
            if not valid:
                continue
            tags = item.tags
            is_closed = len(node_ids) >= 4 and node_ids[0] == node_ids[-1]
            roundabout = is_closed and tags.get("junction") in ("roundabout", "circular")
            ways[item.id] = WayData(
                id=item.id,
                nodes=tuple(node_ids),
                coords=tuple(coords),
                oneway=oneway_dir(tags),
                roundabout=roundabout,
            )

    return relations_by_ref, ways


def is_closed_way(way: WayData) -> bool:
    return len(way.nodes) >= 4 and way.nodes[0] == way.nodes[-1]


def nearest_ring_index(
    ring_coords: tuple[tuple[float, float], ...], target: tuple[float, float]
) -> int:
    best_i = 0
    best_d = float("inf")
    for i, pt in enumerate(ring_coords):
        d = seg_dist_m(pt, target)
        if d < best_d:
            best_d = d
            best_i = i
    return best_i


def slice_ring(
    ring_nodes: tuple[int, ...],
    ring_coords: tuple[tuple[float, float], ...],
    entry_idx: int,
    exit_idx: int,
    reverse: bool = False,
) -> tuple[list[int], list[tuple[float, float]]]:
    """Slice a closed ring from entry_idx to exit_idx (excluding entry_idx, including exit_idx)."""
    n = len(ring_nodes)
    step = -1 if reverse else 1
    out_nodes: list[int] = []
    out_coords: list[tuple[float, float]] = []
    idx = (entry_idx + step) % n
    while True:
        out_nodes.append(ring_nodes[idx])
        out_coords.append(ring_coords[idx])
        if idx == exit_idx:
            break
        idx = (idx + step) % n
    return out_nodes, out_coords


def shared_exit_candidates(curr: WayData, nxt: WayData) -> list[int]:
    """Return OSM node IDs where curr can legally hand off to nxt."""
    nxt_closed = is_closed_way(nxt)
    nxt_ends = set(nxt.nodes[:-1]) if nxt_closed else {nxt.nodes[0], nxt.nodes[-1]}
    curr_nodes = curr.nodes[:-1] if is_closed_way(curr) else curr.nodes
    hits = [nid for nid in curr_nodes if nid in nxt_ends]
    if hits:
        return list(dict.fromkeys(hits))
    # Fallback: nxt itself is unsplit, so check any shared OSM node.
    nxt_all = set(nxt.nodes)
    return list(dict.fromkeys(nid for nid in curr_nodes if nid in nxt_all))


def chain_relation_ways(
    way_ids: tuple[int, ...],
    ways: dict[int, WayData],
    first_stop: tuple[float, float],
    last_stop: tuple[float, float],
) -> list[tuple[list[int], list[tuple[float, float]], float]]:
    """Chain ordered OSM ways strictly by shared OSM node IDs. No fabricated connectors."""
    if not way_ids:
        return []
    seq: list[WayData] = []
    for wid in way_ids:
        w = ways.get(wid)
        if w is None:
            return []
        seq.append(w)

    if len(seq) == 1:
        w0 = seq[0]
        if is_closed_way(w0):
            ring_n = w0.nodes[:-1]
            ring_c = w0.coords[:-1]
            start_i = nearest_ring_index(ring_c, first_stop)
            reverse = w0.oneway == -1
            rest_n, rest_c = slice_ring(ring_n, ring_c, start_i, start_i, reverse=reverse)
            return [([ring_n[start_i]] + rest_n, [ring_c[start_i]] + rest_c, 0.0)]
        fwd_len = polyline_length_m(list(w0.coords))
        return [
            (list(w0.nodes), list(w0.coords), fwd_len if w0.oneway == -1 else 0.0),
            (list(w0.nodes[::-1]), list(w0.coords[::-1]), fwd_len if w0.oneway == 1 else 0.0),
        ]

    # Build initial candidate states for way 0: (node_ids, coords, wrong_way_m)
    w0 = seq[0]
    w1 = seq[1]
    starts: list[tuple[list[int], list[tuple[float, float]], float]] = []
    exits0 = shared_exit_candidates(w0, w1)
    if not exits0:
        return []

    if is_closed_way(w0):
        ring_n = w0.nodes[:-1]
        ring_c = w0.coords[:-1]
        start_i = nearest_ring_index(ring_c, first_stop)
        reverse = w0.oneway == -1
        for exit_node in exits0:
            exit_i = ring_n.index(exit_node)
            if exit_i == start_i:
                starts.append(([ring_n[start_i]], [ring_c[start_i]], 0.0))
            else:
                rn, rc = slice_ring(ring_n, ring_c, start_i, exit_i, reverse=reverse)
                starts.append(([ring_n[start_i]] + rn, [ring_c[start_i]] + rc, 0.0))
    else:
        w0_len = polyline_length_m(list(w0.coords))
        if w0.nodes[-1] in exits0:
            starts.append((list(w0.nodes), list(w0.coords), w0_len if w0.oneway == -1 else 0.0))
        if w0.nodes[0] in exits0:
            starts.append(
                (list(w0.nodes[::-1]), list(w0.coords[::-1]), w0_len if w0.oneway == 1 else 0.0)
            )
        # Unsplit initial way: exit node is interior to w0.
        if not starts:
            for exit_node in exits0:
                idx = w0.nodes.index(exit_node)
                if idx > 0:
                    sn = list(w0.nodes[: idx + 1])
                    sc = list(w0.coords[: idx + 1])
                    starts.append((sn, sc, polyline_length_m(sc) if w0.oneway == -1 else 0.0))
                if idx < len(w0.nodes) - 1:
                    sn = list(w0.nodes[idx:][::-1])
                    sc = list(w0.coords[idx:][::-1])
                    starts.append((sn, sc, polyline_length_m(sc) if w0.oneway == 1 else 0.0))

    completed: list[tuple[list[int], list[tuple[float, float]], float]] = []
    for init_nodes, init_coords, init_ww in starts:
        chain_nodes = list(init_nodes)
        chain_coords = list(init_coords)
        wrong_way_m = init_ww
        ok = True

        for i in range(1, len(seq)):
            w = seq[i]
            prev = chain_nodes[-1]
            nxt = seq[i + 1] if i + 1 < len(seq) else None

            if is_closed_way(w):
                ring_n = w.nodes[:-1]
                ring_c = w.coords[:-1]
                if prev not in ring_n:
                    ok = False
                    break
                entry_i = ring_n.index(prev)
                reverse = w.oneway == -1
                if nxt is not None:
                    exits = shared_exit_candidates(w, nxt)
                    if not exits:
                        ok = False
                        break
                    # Prefer a non-trivial exit node that is distinct from entry if multiple exist.
                    chosen = exits[0]
                    if len(exits) > 1:
                        non_same = [e for e in exits if e != prev]
                        if non_same:
                            chosen = non_same[0]
                    exit_i = ring_n.index(chosen)
                    rn, rc = slice_ring(ring_n, ring_c, entry_i, exit_i, reverse=reverse)
                    chain_nodes.extend(rn)
                    chain_coords.extend(rc)
                else:
                    exit_i = nearest_ring_index(ring_c, last_stop)
                    if exit_i != entry_i:
                        rn, rc = slice_ring(ring_n, ring_c, entry_i, exit_i, reverse=reverse)
                        chain_nodes.extend(rn)
                        chain_coords.extend(rc)
                continue

            # Open way
            if prev == w.nodes[0]:
                # Check whether w continues cleanly to nxt from w.nodes[-1] or splits interiorly.
                if nxt is not None and w.nodes[-1] not in set(nxt.nodes):
                    exits = [e for e in shared_exit_candidates(w, nxt) if e != prev]
                    if not exits:
                        ok = False
                        break
                    exit_i = w.nodes.index(exits[0])
                    seg_n = list(w.nodes[1 : exit_i + 1])
                    seg_c = list(w.coords[1 : exit_i + 1])
                else:
                    seg_n = list(w.nodes[1:])
                    seg_c = list(w.coords[1:])
                if w.oneway == -1:
                    wrong_way_m += polyline_length_m([chain_coords[-1]] + seg_c)
                chain_nodes.extend(seg_n)
                chain_coords.extend(seg_c)
            elif prev == w.nodes[-1]:
                if nxt is not None and w.nodes[0] not in set(nxt.nodes):
                    exits = [e for e in shared_exit_candidates(w, nxt) if e != prev]
                    if not exits:
                        ok = False
                        break
                    exit_i = w.nodes.index(exits[0])
                    seg_n = list(w.nodes[exit_i : len(w.nodes) - 1][::-1])
                    seg_c = list(w.coords[exit_i : len(w.coords) - 1][::-1])
                else:
                    seg_n = list(w.nodes[-2::-1])
                    seg_c = list(w.coords[-2::-1])
                if w.oneway == 1:
                    wrong_way_m += polyline_length_m([chain_coords[-1]] + seg_c)
                chain_nodes.extend(seg_n)
                chain_coords.extend(seg_c)
            elif prev in w.nodes:
                # Unsplit way: enter at interior shared OSM node.
                entry_i = w.nodes.index(prev)
                if nxt is not None:
                    exits = [e for e in shared_exit_candidates(w, nxt) if e != prev]
                    if not exits:
                        ok = False
                        break
                    exit_i = w.nodes.index(exits[0])
                    if exit_i > entry_i:
                        seg_n = list(w.nodes[entry_i + 1 : exit_i + 1])
                        seg_c = list(w.coords[entry_i + 1 : exit_i + 1])
                        if w.oneway == -1:
                            wrong_way_m += polyline_length_m([chain_coords[-1]] + seg_c)
                    else:
                        seg_n = list(w.nodes[exit_i:entry_i][::-1])
                        seg_c = list(w.coords[exit_i:entry_i][::-1])
                        if w.oneway == 1:
                            wrong_way_m += polyline_length_m([chain_coords[-1]] + seg_c)
                    chain_nodes.extend(seg_n)
                    chain_coords.extend(seg_c)
                else:
                    # Terminal unsplit way: pick the half moving closer to last_stop.
                    fwd_n = list(w.nodes[entry_i + 1 :])
                    fwd_c = list(w.coords[entry_i + 1 :])
                    rev_n = list(w.nodes[:entry_i][::-1])
                    rev_c = list(w.coords[:entry_i][::-1])
                    fwd_d = seg_dist_m(fwd_c[-1], last_stop) if fwd_c else float("inf")
                    rev_d = seg_dist_m(rev_c[-1], last_stop) if rev_c else float("inf")
                    if fwd_d <= rev_d and fwd_c:
                        if w.oneway == -1:
                            wrong_way_m += polyline_length_m([chain_coords[-1]] + fwd_c)
                        chain_nodes.extend(fwd_n)
                        chain_coords.extend(fwd_c)
                    elif rev_c:
                        if w.oneway == 1:
                            wrong_way_m += polyline_length_m([chain_coords[-1]] + rev_c)
                        chain_nodes.extend(rev_n)
                        chain_coords.extend(rev_c)
                    else:
                        ok = False
                        break
            else:
                # Disconnected OSM relation: never fabricate a connector.
                ok = False
                break

        if ok and len(chain_coords) >= 2:
            completed.append((chain_nodes, chain_coords, wrong_way_m))

    return completed


def align_stops_to_polyline(
    rel_ids: tuple[int, ...],
    coords: list[tuple[float, float]],
    wrong_way_m: float,
    calls: list[StopCall],
    stop_ref_hits: int,
) -> Alignment | None:
    """Align ordered LTA stops monotonically along a candidate polyline via Viterbi DP."""
    n_stops = len(calls)
    if n_stops < 2 or len(coords) < 2:
        return None

    xy = [to_xy(lon, lat) for lon, lat in coords]
    cum = [0.0] * len(xy)
    seg_lens: list[float] = []
    grid: dict[tuple[int, int], list[int]] = defaultdict(list)
    cell_m = 250.0

    for i in range(len(xy) - 1):
        ax, ay = xy[i]
        bx, by = xy[i + 1]
        length = math.hypot(bx - ax, by - ay)
        seg_lens.append(length)
        cum[i + 1] = cum[i] + length
        gx0 = math.floor(min(ax, bx) / cell_m)
        gx1 = math.floor(max(ax, bx) / cell_m)
        gy0 = math.floor(min(ay, by) / cell_m)
        gy1 = math.floor(max(ay, by) / cell_m)
        for gx in range(gx0, gx1 + 1):
            for gy in range(gy0, gy1 + 1):
                grid[(gx, gy)].append(i)

    total_m = cum[-1]
    if total_m < 100.0:
        return None
    if wrong_way_m / total_m > MAX_WRONG_WAY_RATIO:
        return None

    # Collect local-minimum projection candidates per stop along polyline arc-length.
    cands: list[list[tuple[float, float]]] = []
    for j, call in enumerate(calls):
        sx, sy = to_xy(call.lon, call.lat)
        max_d = MAX_TERMINAL_DIST_M if j in (0, n_stops - 1) else MAX_STOP_DIST_M
        rad = math.ceil(max_d / cell_m)
        gx = math.floor(sx / cell_m)
        gy = math.floor(sy / cell_m)
        seen_segs: set[int] = set()
        raw_hits: list[tuple[float, float]] = []

        for dx_cell in range(-rad, rad + 1):
            for dy_cell in range(-rad, rad + 1):
                for seg_i in grid.get((gx + dx_cell, gy + dy_cell), ()):
                    if seg_i in seen_segs:
                        continue
                    seen_segs.add(seg_i)
                    ax, ay = xy[seg_i]
                    bx, by = xy[seg_i + 1]
                    vx = bx - ax
                    vy = by - ay
                    seg_l2 = vx * vx + vy * vy
                    if seg_l2 <= 1e-9:
                        t = 0.0
                    else:
                        t = ((sx - ax) * vx + (sy - ay) * vy) / seg_l2
                        if t < 0.0:
                            t = 0.0
                        elif t > 1.0:
                            t = 1.0
                    px = ax + t * vx
                    py = ay + t * vy
                    d = math.hypot(sx - px, sy - py)
                    if d <= max_d:
                        raw_hits.append((cum[seg_i] + t * seg_lens[seg_i], d))

        if not raw_hits:
            cands.append([])
            continue

        raw_hits.sort(key=lambda item: item[0])
        clustered: list[tuple[float, float]] = []
        best_s, best_d = raw_hits[0]
        last_s = best_s
        for s_val, d_val in raw_hits[1:]:
            if s_val - last_s <= 60.0:
                if d_val < best_d:
                    best_s, best_d = s_val, d_val
                last_s = s_val
            else:
                clustered.append((best_s, best_d))
                best_s, best_d = s_val, d_val
                last_s = s_val
        clustered.append((best_s, best_d))

        if len(clustered) > 12:
            clustered = sorted(
                sorted(clustered, key=lambda item: item[1])[:12],
                key=lambda item: item[0],
            )
        cands.append(clustered)

    # Quick reject if fewer than minimum stops even have a single candidate near the polyline.
    min_needed = n_stops if n_stops <= 4 else (
        n_stops - 1 if n_stops <= 10 else math.ceil(n_stops * MIN_MATCH_RATIO)
    )
    if sum(1 for c in cands if c) < min_needed:
        return None

    # Viterbi DP for monotonic forward stop alignment.
    # dp[j][c] = (cost, prev_j, prev_c)
    dp: list[list[tuple[float, int, int]]] = [[] for _ in range(n_stops)]
    max_gap = 6
    for j in range(n_stops):
        if not cands[j]:
            continue
        lta_j = calls[j].distance_km
        for c_idx, (s_curr, d_curr) in enumerate(cands[j]):
            # Option 1: start aligned sequence at stop j
            best_cost = j * SKIP_PENALTY + d_curr + 0.02 * s_curr
            best_prev = (-1, -1)

            # Option 2: continue from an earlier matched stop p
            for p in range(max(0, j - max_gap), j):
                if not dp[p]:
                    continue
                lta_p = calls[p].distance_km
                skip_cost = (j - p - 1) * SKIP_PENALTY
                for pc_idx, (prev_cost, _, _) in enumerate(dp[p]):
                    s_prev = cands[p][pc_idx][0]
                    if s_curr < s_prev - MAX_BACKTRACK_M:
                        continue
                    ds = max(0.0, s_curr - s_prev)
                    prog_pen = 0.0
                    if lta_j is not None and lta_p is not None and lta_j >= lta_p:
                        dl = (lta_j - lta_p) * 1000.0
                        if ds > max(1800.0, dl * 2.5 + 1000.0):
                            continue
                        prog_pen = 0.08 * abs(ds - dl)
                    cand_cost = prev_cost + skip_cost + d_curr + prog_pen
                    if cand_cost < best_cost:
                        best_cost = cand_cost
                        best_prev = (p, pc_idx)

            dp[j].append((best_cost, best_prev[0], best_prev[1]))

    best_end_cost = float("inf")
    best_end = (-1, -1)
    for j in range(n_stops):
        for c_idx, (cost, _, _) in enumerate(dp[j]):
            s_end = cands[j][c_idx][0]
            total_cost = cost + (n_stops - 1 - j) * SKIP_PENALTY + 0.02 * (total_m - s_end)
            if total_cost < best_end_cost:
                best_end_cost = total_cost
                best_end = (j, c_idx)

    if best_end[0] < 0:
        return None

    matched: list[tuple[int, float, float]] = []
    cur_j, cur_c = best_end
    while cur_j >= 0:
        s_val, d_val = cands[cur_j][cur_c]
        matched.append((cur_j, s_val, d_val))
        _, cur_j, cur_c = dp[cur_j][cur_c]
    matched.reverse()

    matched_count = len(matched)
    if matched_count < min_needed:
        return None

    first_idx, s_first, _ = matched[0]
    last_idx, s_last, _ = matched[-1]

    # Require endpoints of the LTA pattern to be covered.
    if n_stops < 5:
        if first_idx != 0 or last_idx != n_stops - 1:
            return None
    else:
        if first_idx > 1 or last_idx < n_stops - 2:
            return None

    # Reject large unmatched polyline tails before first stop or after last stop.
    lead_tail = s_first
    end_tail = total_m - s_last
    tail_limit = min(1500.0, max(700.0, 0.08 * total_m))
    if lead_tail > tail_limit or end_tail > tail_limit:
        return None

    # Verify spatial tightness across matched stops.
    non_term_dists = [d for idx, _, d in matched if idx not in (0, n_stops - 1)]
    all_dists = [d for _, _, d in matched]
    check_dists = non_term_dists if non_term_dists else all_dists
    med_d = statistics.median(check_dists)
    sorted_d = sorted(check_dists)
    p90_d = sorted_d[min(len(sorted_d) - 1, int(0.9 * (len(sorted_d) - 1)))]
    max_nt_d = max(check_dists)
    if med_d > MAX_MEDIAN_DIST_M or p90_d > MAX_P90_DIST_M:
        return None

    # Compare total length and covered span against LTA DataMall distances.
    lta_first = calls[0].distance_km
    lta_last = calls[-1].distance_km
    lta_total_m = (
        (lta_last - lta_first) * 1000.0
        if lta_first is not None and lta_last is not None and lta_last > lta_first
        else None
    )
    if lta_total_m is not None and lta_total_m >= 500.0:
        if abs(total_m - lta_total_m) > max(650.0, 0.22 * lta_total_m):
            return None

    c_first_km = calls[first_idx].distance_km
    c_last_km = calls[last_idx].distance_km
    if c_first_km is not None and c_last_km is not None and c_last_km > c_first_km:
        lta_span_m = (c_last_km - c_first_km) * 1000.0
        osm_span_m = max(0.0, s_last - s_first)
        if lta_span_m >= 500.0 and abs(osm_span_m - lta_span_m) > max(650.0, 0.22 * lta_span_m):
            return None

    # Lower score is better.
    miss_frac = 1.0 - (matched_count / n_stops)
    len_err = (
        abs(total_m - lta_total_m) / max(1000.0, lta_total_m)
        if lta_total_m is not None and lta_total_m >= 500.0
        else 0.0
    )
    ref_bonus = min(stop_ref_hits / max(1, n_stops), 1.0) * 15.0
    score = (
        miss_frac * 500.0
        + med_d * 1.5
        + p90_d * 0.5
        + len_err * 200.0
        + (lead_tail + end_tail) * 0.03
        + (wrong_way_m / total_m) * 300.0
        - ref_bonus
    )

    return Alignment(
        rel_ids=rel_ids,
        coords=coords,
        total_m=total_m,
        wrong_way_m=wrong_way_m,
        matched_count=matched_count,
        total_stops=n_stops,
        first_idx=first_idx,
        last_idx=last_idx,
        s_first=s_first,
        s_last=s_last,
        median_dist=med_d,
        p90_dist=p90_d,
        max_non_terminal_dist=max_nt_d,
        lta_total_m=lta_total_m,
        stop_ref_hits=stop_ref_hits,
        score=score,
    )


def sample_polyline(coords: list[tuple[float, float]], count: int = 24) -> list[tuple[float, float]]:
    if len(coords) <= 2:
        return coords
    xy = [to_xy(lon, lat) for lon, lat in coords]
    cum = [0.0]
    for a, b in zip(xy, xy[1:]):
        cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    total = cum[-1]
    if total <= 0:
        return [coords[0]] * count
    out: list[tuple[float, float]] = []
    seg = 0
    for k in range(count):
        target = total * k / (count - 1)
        while seg + 1 < len(cum) - 1 and cum[seg + 1] < target:
            seg += 1
        span = cum[seg + 1] - cum[seg]
        t = (target - cum[seg]) / span if span > 1e-9 else 0.0
        ax, ay = coords[seg]
        bx, by = coords[seg + 1]
        out.append((ax + t * (bx - ax), ay + t * (by - ay)))
    return out


def polylines_divergent(a: Alignment, b: Alignment) -> bool:
    if abs(a.total_m - b.total_m) > max(400.0, 0.08 * max(a.total_m, b.total_m)):
        return True
    sa = sample_polyline(a.coords)
    sb = sample_polyline(b.coords)
    max_sep = max(seg_dist_m(pa, pb) for pa, pb in zip(sa, sb))
    return max_sep > 250.0


def simplify_dp(coords: list[tuple[float, float]], tol_m: float) -> list[list[float]]:
    """Iterative Douglas-Peucker simplification in local metric space, rounded to 5 decimals."""
    if len(coords) <= 2:
        out: list[list[float]] = []
        for lon, lat in coords:
            pt = [round(lon, 5), round(lat, 5)]
            if not out or out[-1] != pt:
                out.append(pt)
        return out

    xy = [to_xy(lon, lat) for lon, lat in coords]
    keep = [False] * len(coords)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(coords) - 1)]

    while stack:
        start, end = stack.pop()
        if end - start <= 1:
            continue
        ax, ay = xy[start]
        bx, by = xy[end]
        vx = bx - ax
        vy = by - ay
        l2 = vx * vx + vy * vy

        max_d = -1.0
        max_i = -1
        for i in range(start + 1, end):
            px, py = xy[i]
            if l2 <= 1e-9:
                d = math.hypot(px - ax, py - ay)
            else:
                t = ((px - ax) * vx + (py - ay) * vy) / l2
                if t < 0.0:
                    t = 0.0
                elif t > 1.0:
                    t = 1.0
                d = math.hypot(px - (ax + t * vx), py - (ay + t * vy))
            if d > max_d:
                max_d = d
                max_i = i

        if max_d > tol_m and max_i > 0:
            keep[max_i] = True
            stack.append((start, max_i))
            stack.append((max_i, end))

    out: list[list[float]] = []
    for flag, (lon, lat) in zip(keep, coords):
        if not flag:
            continue
        pt = [round(lon, 5), round(lat, 5)]
        if not out or out[-1] != pt:
            out.append(pt)
    return out


def match_patterns(
    patterns: dict[str, tuple[str, int, list[StopCall]]],
    relations_by_ref: dict[str, list[BusRelation]],
    ways: dict[int, WayData],
) -> tuple[dict[str, Alignment], dict[str, str]]:
    """Match LTA service directions to trusted OSM bus relations."""
    by_service: dict[str, list[tuple[str, int, list[StopCall]]]] = defaultdict(list)
    for key, (service_no, direction, calls) in patterns.items():
        by_service[service_no].append((key, direction, calls))

    accepted: dict[str, Alignment] = {}
    skipped: dict[str, str] = {}

    for service_no, entries in sorted(by_service.items()):
        rels = relations_by_ref.get(service_no.upper(), [])
        if not rels:
            for key, _, _ in entries:
                skipped[key] = "no_osm_relation"
            continue

        # Score every (direction, relation) pair.
        candidates_by_key: dict[str, list[Alignment]] = {}
        had_chain_by_key: dict[str, bool] = {}

        for key, _, calls in entries:
            if len(calls) < 2:
                skipped[key] = "too_few_stops"
                continue
            first_pos = (calls[0].lon, calls[0].lat)
            last_pos = (calls[-1].lon, calls[-1].lat)
            call_codes = {c.code for c in calls}
            aligned_list: list[Alignment] = []
            chains_by_rel: dict[int, list[tuple[list[int], list[tuple[float, float]], float]]] = {}
            any_chain = False

            for rel in rels:
                chains = chain_relation_ways(rel.way_ids, ways, first_pos, last_pos)
                if not chains:
                    # Retry with consecutive duplicate way IDs collapsed (accidental mapper duplicates).
                    dedup_ids = tuple(
                        wid for i, wid in enumerate(rel.way_ids) if i == 0 or wid != rel.way_ids[i - 1]
                    )
                    if len(dedup_ids) < len(rel.way_ids):
                        chains = chain_relation_ways(dedup_ids, ways, first_pos, last_pos)
                if not chains:
                    continue
                any_chain = True
                chains_by_rel[rel.id] = chains
                ref_hits = len(call_codes & rel.stop_codes)
                best_for_rel: Alignment | None = None
                for _, coords, ww_m in chains:
                    al = align_stops_to_polyline((rel.id,), coords, ww_m, calls, ref_hits)
                    if al is not None and (best_for_rel is None or al.score < best_for_rel.score):
                        best_for_rel = al
                if best_for_rel is not None:
                    aligned_list.append(best_for_rel)

            # For single-direction LTA loop services mapped as two OSM half-loop relations,
            # allow joining ONLY when the two halves share an exact OSM junction node.
            is_loop = len(entries) == 1 and calls[0].code == calls[-1].code
            if not aligned_list and is_loop and len(chains_by_rel) >= 2:
                rel_map = {r.id: r for r in rels}
                rel_ids = list(chains_by_rel.keys())
                for ra in rel_ids:
                    for rb in rel_ids:
                        if ra == rb:
                            continue
                        ref_hits = len(call_codes & (rel_map[ra].stop_codes | rel_map[rb].stop_codes))
                        best_pair: Alignment | None = None
                        for na, ca, wwa in chains_by_rel[ra]:
                            for nb, cb, wwb in chains_by_rel[rb]:
                                if na[-1] != nb[0]:
                                    continue
                                merged_coords = ca + cb[1:]
                                al = align_stops_to_polyline(
                                    (ra, rb), merged_coords, wwa + wwb, calls, ref_hits
                                )
                                if al is not None and (best_pair is None or al.score < best_pair.score):
                                    best_pair = al
                        if best_pair is not None:
                            aligned_list.append(best_pair)

            aligned_list.sort(key=lambda item: item.score)
            candidates_by_key[key] = aligned_list
            had_chain_by_key[key] = any_chain

        # Select unique trusted relation per direction, rejecting ambiguous ties.
        provisional: dict[str, Alignment] = {}
        for key, _, calls in entries:
            if key in skipped:
                continue
            al_list = candidates_by_key.get(key, [])
            if not al_list:
                skipped[key] = "alignment_failed" if had_chain_by_key.get(key) else "disconnected_ways"
                continue
            top = al_list[0]
            if len(al_list) >= 2:
                second = al_list[1]
                # Skip if two materially different OSM routes tie closely in quality.
                if (second.score - top.score) <= 12.0 and polylines_divergent(top, second):
                    skipped[key] = "ambiguous"
                    continue
            provisional[key] = top

        # Guard against assigning the same OSM relation to both directions of a 2-way service.
        if len(provisional) == 2:
            keys = list(provisional.keys())
            a, b = provisional[keys[0]], provisional[keys[1]]
            if set(a.rel_ids) & set(b.rel_ids):
                # Keep only if one direction is overwhelmingly better; otherwise skip both.
                if a.score + 40.0 < b.score:
                    accepted[keys[0]] = a
                    skipped[keys[1]] = "shared_relation_conflict"
                elif b.score + 40.0 < a.score:
                    accepted[keys[1]] = b
                    skipped[keys[0]] = "shared_relation_conflict"
                else:
                    skipped[keys[0]] = "shared_relation_conflict"
                    skipped[keys[1]] = "shared_relation_conflict"
                continue

        for key, al in provisional.items():
            accepted[key] = al

    return accepted, skipped


def write_shapes(output_path: Path, shapes: dict[str, list[list[float]]]) -> tuple[int, int]:
    ordered = {k: shapes[k] for k in sorted(shapes)}
    raw = json.dumps(ordered, separators=(",", ":"), allow_nan=False).encode("utf-8")
    compressed = gzip.compress(raw, compresslevel=7, mtime=0)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    stage = output_path.with_suffix(output_path.suffix + ".tmp")
    try:
        stage.write_bytes(compressed)
        stage.replace(output_path)
    finally:
        stage.unlink(missing_ok=True)
    return len(raw), len(compressed)


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Singapore bus shapes from OSM PBF + LTA JSON.")
    parser.add_argument("pbf", type=Path, help="Path to local BBBike singapore.pbf extract")
    parser.add_argument("routes", type=Path, help="Path to LTA DataMall bus-routes.json")
    parser.add_argument("stops", type=Path, help="Path to LTA DataMall bus-stops.json")
    parser.add_argument("--folder", type=Path, default=DEFAULT_FOLDER)
    parser.add_argument(
        "--verify",
        nargs="*",
        default=list(DEFAULT_VERIFY),
        help="Service.Direction keys to print detailed verification for",
    )
    args = parser.parse_args()

    patterns = load_lta_patterns(args.routes, args.stops)
    target_refs = {service_no.upper() for service_no, _, _ in patterns.values()}
    relations_by_ref, ways = read_osm_bus_data(args.pbf, target_refs)
    accepted, skipped = match_patterns(patterns, relations_by_ref, ways)

    shapes: dict[str, list[list[float]]] = {}
    for key, al in accepted.items():
        pts = simplify_dp(al.coords, SIMPLIFY_TOL_M)
        if len(pts) >= 2:
            shapes[key] = pts
        else:
            skipped[key] = "degenerate_polyline"

    output = args.folder / "shapes.json.gz"
    raw_bytes, gz_bytes = write_shapes(output, shapes)

    total = len(patterns)
    matched = len(shapes)
    pct = (100.0 * matched / total) if total else 0.0
    print(f"coverage: {matched}/{total} ({pct:.1f}%) service directions")
    print(f"output: {output} ({raw_bytes:,} bytes raw, {gz_bytes:,} bytes gz)")

    reasons: dict[str, int] = defaultdict(int)
    for reason in skipped.values():
        reasons[reason] += 1
    if reasons:
        summary = ", ".join(f"{k}={v}" for k, v in sorted(reasons.items()))
        print(f"skipped: {sum(reasons.values())} ({summary})")

    for key in args.verify:
        if key in shapes and key in accepted:
            al = accepted[key]
            pts = shapes[key]
            lta_km = f"{al.lta_total_m / 1000:.1f}" if al.lta_total_m is not None else "n/a"
            print(
                f"verify {key}: OK rel={al.rel_ids} stops={al.matched_count}/{al.total_stops} "
                f"med={al.median_dist:.1f}m p90={al.p90_dist:.1f}m "
                f"osm={al.total_m / 1000:.1f}km lta={lta_km}km pts={len(pts)} "
                f"start={pts[0]} end={pts[-1]}"
            )
        else:
            reason = skipped.get(key, "not_in_lta")
            print(f"verify {key}: SKIPPED ({reason})")


if __name__ == "__main__":
    main()
