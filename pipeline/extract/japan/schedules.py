# /// script
# requires-python = ">=3.11"
# ///
"""Build Japan open rail & tram schedules and fares (CC BY / CC0).

Inputs:
  - ODPT Public API (keyless CC BY 4.0, Tokyo Metropolitan Bureau of Transportation / Toei)
  - GTFS Data Repository Japan (9 verified active CC BY 4.0 / CC0 / CC BY 2.1 JP rail/tram/DMV feeds)
  - Built Atlas Japan rail directory & service catalog (for deterministic station/service linkage)

Outputs:
  - schedules/index.json.gz
  - schedules/<feed>.json.gz (10 feeds: toei + 9 gtfs-jp feeds)
  - fares/<feed>.json.gz (9 feeds with fare tables: toei + 8 gtfs-jp feeds)
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import re
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

ODPT_API = "https://api-public.odpt.org/api/v4/"
GTFS_API = "https://api.gtfs-data.jp/v2/"

# Canonical metadata for the 9 verified active open rail/tram/DMV GTFS-JP feeds.
GTFS_FEEDS: list[dict[str, str]] = [
    {
        "id": "gtfs-konan",
        "manifest_id": "hirosakicity:kounan-tetsudou",
        "file": "hirosakicity_kounan-tetsudou.zip",
        "operator": "konan",
        "name": "Konan Railway",
        "local": "弘南鉄道",
        "license": "CC BY 4.0",
        "org_path": "organizations/hirosakicity/feeds/kounan-tetsudou/files/feed.zip?rid=current",
    },
    {
        "id": "gtfs-yamagata",
        "manifest_id": "yamagatatetsudo:flowerliner",
        "file": "yamagatatetsudo_flowerliner.zip",
        "operator": "yamagata",
        "name": "Yamagata Railway (Flower Nagai Line)",
        "local": "山形鉄道",
        "license": "CC BY 4.0",
        "org_path": "organizations/yamagatatetsudo/feeds/flowerliner/files/feed.zip?rid=current",
    },
    {
        "id": "gtfs-toyama-tram",
        "manifest_id": "chitetsu:chitetsushinaidensha",
        "file": "chitetsu_chitetsushinaidensha.zip",
        "operator": "toyama-chiho",
        "name": "Toyama Chiho Railway City Tram",
        "local": "富山地方鉄道市内電車",
        "license": "CC0 1.0",
        "org_path": "organizations/chitetsu/feeds/chitetsushinaidensha/files/feed.zip?rid=current",
    },
    {
        "id": "gtfs-akechi",
        "manifest_id": "aketetsu:akechirailway",
        "file": "aketetsu_akechirailway.zip",
        "operator": "akechi",
        "name": "Akechi Railway",
        "local": "明知鉄道",
        "license": "CC BY 4.0",
        "org_path": "organizations/aketetsu/feeds/akechirailway/files/feed.zip?rid=current",
    },
    {
        "id": "gtfs-ise",
        "manifest_id": "isetetu:iserailway",
        "file": "isetetu_iserailway.zip",
        "operator": "ise",
        "name": "Ise Railway",
        "local": "伊勢鉄道",
        "license": "CC BY 4.0",
        "org_path": "organizations/isetetu/feeds/iserailway/files/feed.zip?rid=current",
    },
    {
        "id": "gtfs-asa-dmv",
        "manifest_id": "asatetu:asakaigantetsudo",
        "file": "asatetu_asakaigantetsudo.zip",
        "operator": "asa-coast",
        "name": "Asa Coast Railway (DMV)",
        "local": "阿佐海岸鉄道（DMV）",
        "license": "CC BY 4.0",
        "org_path": "organizations/asatetu/feeds/asakaigantetsudo/files/feed.zip?rid=current",
    },
    {
        "id": "gtfs-tosaden",
        "manifest_id": "tosaden-kotsu:GTFS-Tosadentraffic_Streetcar",
        "file": "tosaden-kotsu_GTFS-Tosadentraffic_Streetcar.zip",
        "operator": "tosaden",
        "name": "Tosaden Streetcar",
        "local": "とさでん交通路面電車",
        "license": "CC BY 4.0",
        "org_path": "organizations/tosaden-kotsu/feeds/GTFS-Tosadentraffic_Streetcar/files/feed.zip?rid=current",
    },
    {
        "id": "gtfs-kumamoto-tram",
        "manifest_id": "kumamoto-shiden:kumamotoshiden",
        "file": "kumamoto-shiden_kumamotoshiden.zip",
        "operator": "kumamoto-tram",
        "name": "Kumamoto City Tram",
        "local": "熊本市電",
        "license": "CC BY 2.1 JP",
        "org_path": "organizations/kumamoto-shiden/feeds/kumamotoshiden/files/feed.zip?rid=current",
    },
    {
        "id": "gtfs-kumamoto-dentetsu",
        "manifest_id": "kumamotodentetsu:kumamotodentetsu",
        "file": "kumamotodentetsu_kumamotodentetsu.zip",
        "operator": "kumamoto-dentetsu",
        "name": "Kumamoto Electric Railway",
        "local": "熊本電気鉄道",
        "license": "CC0 1.0",
        "org_path": "organizations/kumamotodentetsu/feeds/kumamotodentetsu/files/feed.zip?rid=current",
    },
]

# Through-running destinations outside Toei's own stops referenced in Toei ODPT timetables.
TOEI_EXTERNAL_DESTS: dict[str, tuple[str, str, str]] = {
    "odpt.Station:Hokuso.Hokuso.ImbaNihonIdai": ("Imba-Nihon-Idai", "印旛日本医大", "hokuso"),
    "odpt.Station:Hokuso.Hokuso.InzaiMakinohara": ("Inzai-Makinohara", "印西牧の原", "hokuso"),
    "odpt.Station:Keikyu.Airport.HanedaAirportTerminal1and2": (
        "Haneda Airport Terminal 1·2",
        "羽田空港第1・第2ターミナル",
        "keikyu",
    ),
    "odpt.Station:Keikyu.Kurihama.KeikyuKurihama": ("Keikyu Kurihama", "京急久里浜", "keikyu"),
    "odpt.Station:Keikyu.Kurihama.Misakiguchi": ("Misakiguchi", "三崎口", "keikyu"),
    "odpt.Station:Keikyu.Kurihama.Miurakaigan": ("Miurakaigan", "三浦海岸", "keikyu"),
    "odpt.Station:Keikyu.Main.KanagawaShimmachi": ("Kanagawa-Shimmachi", "神奈川新町", "keikyu"),
    "odpt.Station:Keikyu.Main.KanazawaBunko": ("Kanazawa-Bunko", "金沢文庫", "keikyu"),
    "odpt.Station:Keikyu.Main.Shinagawa": ("Shinagawa", "品川", "keikyu"),
    "odpt.Station:Keikyu.Zushi.ZushiHayama": ("Zushi-Hayama", "逗子・葉山", "keikyu"),
    "odpt.Station:Keio.KeioNew.Sasazuka": ("Sasazuka", "笹塚", "keio"),
    "odpt.Station:Keio.Sagamihara.Hashimoto": ("Hashimoto", "橋本", "keio"),
    "odpt.Station:Keio.Sagamihara.KeioTamaCenter": ("Keio-Tama-Center", "京王多摩センター", "keio"),
    "odpt.Station:Keio.Sagamihara.Wakabadai": ("Wakabadai", "若葉台", "keio"),
    "odpt.Station:Keisei.Main.KeiseiNarita": ("Keisei-Narita", "京成成田", "keisei"),
    "odpt.Station:Keisei.Main.KeiseiSakura": ("Keisei-Sakura", "京成佐倉", "keisei"),
    "odpt.Station:Keisei.Main.KeiseiTakasago": ("Keisei-Takasago", "京成高砂", "keisei"),
    "odpt.Station:Keisei.Main.NaritaAirportTerminal1": ("Narita Airport Terminal 1", "成田空港", "keisei"),
    "odpt.Station:Keisei.Main.Sogosando": ("Sogosando", "宗吾参道", "keisei"),
    "odpt.Station:Keisei.NaritaSkyAccess.NaritaAirportTerminal1": (
        "Narita Airport Terminal 1 (Sky Access)",
        "成田空港（スカイアクセス）",
        "keisei",
    ),
    "odpt.Station:Keisei.Oshiage.Aoto": ("Aoto", "青砥", "keisei"),
    "odpt.Station:Shibayama.Shibayama.ShibayamaChiyoda": ("Shibayama-Chiyoda", "芝山千代田", "shibayama"),
    "odpt.Station:Sotetsu.Izumino.Shonandai": ("Shonandai", "湘南台", "sotetsu"),
    "odpt.Station:Sotetsu.Main.Ebina": ("Ebina", "海老名", "sotetsu"),
    "odpt.Station:Sotetsu.Main.Yamato": ("Yamato", "大和", "sotetsu"),
    "odpt.Station:Sotetsu.SotetsuShinYokohama.Nishiya": ("Nishiya", "西谷", "sotetsu"),
    "odpt.Station:Tokyu.Meguro.Hiyoshi": ("Hiyoshi", "日吉", "tokyu"),
    "odpt.Station:Tokyu.Meguro.MusashiKosugi": ("Musashi-Kosugi", "武蔵小杉", "tokyu"),
    "odpt.Station:Tokyu.TokyuShinYokohama.ShinYokohama": ("Shin-Yokohama", "新横浜", "tokyu"),
}

TOEI_LINE_COLORS: dict[str, str] = {
    "Asakusa": "#e85298",
    "Mita": "#0079c2",
    "Shinjuku": "#6cbb5a",
    "Oedo": "#b6007a",
    "Arakawa": "#ee86a7",
    "NipporiToneri": "#ff69b4",
}

TOEI_LINE_CODES: dict[str, str] = {
    "Asakusa": "A",
    "Mita": "I",
    "Shinjuku": "S",
    "Oedo": "E",
    "Arakawa": "SA",
    "NipporiToneri": "NT",
}

ODPT_CAL_MAP: dict[str, tuple[str, str, list[int]]] = {
    "odpt.Calendar:Weekday": ("Weekday", "平日", [1, 1, 1, 1, 1, 0, 0]),
    "odpt.Calendar:Saturday": ("Saturday", "土曜", [0, 0, 0, 0, 0, 1, 0]),
    "odpt.Calendar:Holiday": ("Sunday & Holiday", "休日", [0, 0, 0, 0, 0, 0, 1]),
    "odpt.Calendar:SaturdayHoliday": ("Saturday & Holiday", "土休日", [0, 0, 0, 0, 0, 1, 1]),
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


def norm_name(name: str) -> str:
    s = re.sub(r"[\s　・･（）()【】「」『』\[\]]+", "", name or "")
    s = re.sub(r"(停留場|電停|駅|駅前|駅南口|駅北口)$", "", s)
    return s


def iso_date(raw: str | None) -> str | None:
    if not raw:
        return None
    s = raw.strip()
    if re.fullmatch(r"\d{8}", s):
        return f"{s[0:4]}-{s[4:6]}-{s[6:8]}"
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        return s
    return None


def parse_hhmm(raw: str | None) -> int | None:
    if not raw:
        return None
    parts = raw.strip().split(":")
    if len(parts) < 2:
        return None
    try:
        h = int(parts[0])
        m = int(parts[1])
        sec = int(parts[2]) if len(parts) > 2 else 0
    except ValueError:
        return None
    return h * 60 + m + (1 if sec >= 30 else 0)


class StationMatcher:
    def __init__(self, directory: dict) -> None:
        self.by_op: dict[str, list[dict]] = defaultdict(list)
        for st in directory["stations"]:
            self.by_op[st["operator"]].append(st)

    def match(
        self,
        operator: str,
        name: str,
        pos: tuple[float, float] | None,
        max_dist: float = 650.0,
    ) -> str | None:
        cands = self.by_op.get(operator, [])
        if not cands:
            return None
        n = norm_name(name)
        best: dict | None = None
        best_d = 1e9
        for st in cands:
            d = haversine_m(pos, tuple(st["position"])) if pos else 0.0
            sn = norm_name(st["local"])
            if (st["local"] == name or sn == n or (len(n) >= 2 and (n in sn or sn in n))) and d < 1200.0:
                if d < best_d:
                    best = st
                    best_d = d
        if best is not None:
            return best["id"]
        if pos is not None:
            for st in cands:
                d = haversine_m(pos, tuple(st["position"]))
                if d < best_d and d <= max_dist:
                    best = st
                    best_d = d
            if best is not None:
                return best["id"]
        return None


def build_toei(
    odpt_dir: Path,
    matcher: StationMatcher,
    services: list[dict],
    lines: list[dict],
) -> tuple[dict, dict, dict]:
    railways = json.loads((odpt_dir / "Railway.json").read_text("utf-8"))
    stations_raw = json.loads((odpt_dir / "Station.json").read_text("utf-8"))
    types_raw = json.loads((odpt_dir / "TrainType.json").read_text("utf-8"))
    tt_raw = json.loads((odpt_dir / "TrainTimetable_full.json").read_text("utf-8"))
    fares_raw = json.loads((odpt_dir / "RailwayFare_full.json").read_text("utf-8"))

    # Compute deterministic combined digest of the ODPT inputs
    digest = hashlib.sha256()
    for fn in ("Railway.json", "Station.json", "TrainType.json", "TrainTimetable_full.json", "RailwayFare_full.json"):
        digest.update((odpt_dir / fn).read_bytes())
    sha256 = digest.hexdigest()

    toei_svcs = {s.get("code"): s["id"] for s in services if s["operator"] == "toei" and s.get("code")}
    toei_lines = [ln for ln in lines if ln["operator"] == "toei"]

    def match_statutory(suffix: str) -> str | None:
        hints = {
            "Asakusa": "1号線浅草線",
            "Mita": "6号線三田線",
            "Shinjuku": "10号線新宿線",
            "Oedo": "12号線大江戸線",
            "Arakawa": "荒川線",
            "NipporiToneri": "日暮里・舎人ライナー",
        }
        hint = hints.get(suffix, suffix)
        for ln in toei_lines:
            if hint in ln["local"]:
                return ln["id"]
        return None

    # Routes
    routes: list[dict] = []
    route_idx_by_odpt: dict[str, int] = {}
    for rw in sorted(railways, key=lambda r: r["owl:sameAs"]):
        odpt_id = rw["owl:sameAs"]
        suffix = odpt_id.split(".")[-1]
        title = rw.get("odpt:railwayTitle") or {}
        code = rw.get("odpt:lineCode") or TOEI_LINE_CODES.get(suffix)
        route = {
            "id": f"toei-{suffix.lower()}",
            "name": title.get("en") or suffix,
            "local": title.get("ja") or rw.get("dc:title") or suffix,
            "odptRailway": suffix,
        }
        if code:
            route["code"] = code
        if suffix in TOEI_LINE_COLORS:
            route["color"] = TOEI_LINE_COLORS[suffix]
        if code and code in toei_svcs:
            route["service"] = toei_svcs[code]
        stat_line = match_statutory(suffix)
        if stat_line:
            route["statutoryLine"] = stat_line
        route_idx_by_odpt[odpt_id] = len(routes)
        routes.append(route)

    # Stops (compact short IDs: e.g. Asakusa.Shinbashi)
    def short_stop(odpt_st: str) -> str:
        if odpt_st.startswith("odpt.Station:Toei."):
            return odpt_st[len("odpt.Station:Toei.") :]
        return odpt_st

    stops: dict[str, dict] = {}
    for st in sorted(stations_raw, key=lambda s: s["owl:sameAs"]):
        sid = short_stop(st["owl:sameAs"])
        title = st.get("odpt:stationTitle") or {}
        ja = title.get("ja") or st.get("dc:title") or sid
        en = title.get("en") or ja
        pos = (
            (round(float(st["geo:long"]), 6), round(float(st["geo:lat"]), 6))
            if "geo:long" in st and "geo:lat" in st
            else None
        )
        matched = matcher.match("toei", ja, pos)
        entry: dict = {"name": en, "local": ja}
        if st.get("odpt:stationCode"):
            entry["code"] = st["odpt:stationCode"]
        if matched:
            entry["station"] = matched
        if pos:
            entry["position"] = [pos[0], pos[1]]
        stops[sid] = entry

    # External through-running destinations
    external_dests: dict[str, dict] = {}
    for odpt_id, (en, ja, op_id) in sorted(TOEI_EXTERNAL_DESTS.items()):
        short_id = "ext:" + odpt_id.split(":", 1)[1]
        matched = matcher.match(op_id, ja, None)
        entry = {"name": en, "local": ja}
        if matched:
            entry["station"] = matched
        external_dests[short_id] = entry

    def dest_key(odpt_st: str) -> str:
        if odpt_st.startswith("odpt.Station:Toei."):
            return short_stop(odpt_st)
        return "ext:" + odpt_st.split(":", 1)[1]

    # Train types
    train_types: dict[str, dict[str, str]] = {}
    for tt in sorted(types_raw, key=lambda t: t["owl:sameAs"]):
        key = tt["owl:sameAs"].split(".")[-1]
        title = tt.get("odpt:trainTypeTitle") or {}
        train_types[key] = {
            "name": title.get("en") or key,
            "local": title.get("ja") or tt.get("dc:title") or key,
        }
    train_types.setdefault("Local", {"name": "Local", "local": "各駅停車"})

    # Calendars
    used_cals = sorted({t.get("odpt:calendar", "odpt.Calendar:Weekday") for t in tt_raw})
    calendars: list[dict] = []
    cal_idx: dict[str, int] = {}
    for c in used_cals:
        cid = c.split(":")[-1]
        label, local, days = ODPT_CAL_MAP.get(c, (cid, cid, [1, 1, 1, 1, 1, 1, 1]))
        cal_idx[c] = len(calendars)
        calendars.append({"id": cid, "label": label, "local": local, "days": days})

    # Profiles & runs
    profiles: list[list[list]] = []
    profile_map: dict[tuple[tuple[str, int, int], ...], int] = {}
    runs: list[list] = []
    total_calls = 0
    latest_date = ""

    for t in tt_raw:
        rw = t.get("odpt:railway")
        if rw not in route_idx_by_odpt:
            continue
        objs = t.get("odpt:trainTimetableObject") or []
        if len(objs) < 2:
            continue
        raw_date = (t.get("dc:date") or "")[:10]
        if raw_date > latest_date:
            latest_date = raw_date

        parsed_calls: list[tuple[str, int, int]] = []
        prev_t: int | None = None
        for obj in objs:
            st_raw = obj.get("odpt:departureStation") or obj.get("odpt:arrivalStation")
            if not st_raw:
                continue
            sid = short_stop(st_raw)
            if sid not in stops:
                continue
            arr = parse_hhmm(obj.get("odpt:arrivalTime"))
            dep = parse_hhmm(obj.get("odpt:departureTime"))
            if arr is None and dep is None:
                continue
            if arr is None:
                arr = dep
            if dep is None:
                dep = arr
            assert arr is not None and dep is not None
            # Handle midnight wrap-around (service day starts at 04:00)
            if prev_t is None:
                if arr < 240:
                    arr += 1440
                if dep < 240:
                    dep += 1440
            else:
                while arr < prev_t - 60:
                    arr += 1440
                while dep < arr:
                    dep += 1440
            if dep < arr:
                dep = arr
            prev_t = dep
            parsed_calls.append((sid, arr, dep))

        if len(parsed_calls) < 2:
            continue

        start_min = parsed_calls[0][2]
        sig = tuple((sid, arr - start_min, dep - start_min) for sid, arr, dep in parsed_calls)
        pidx = profile_map.get(sig)
        if pidx is None:
            pidx = len(profiles)
            profile_map[sig] = pidx
            profiles.append([[sid, a, d] for sid, a, d in sig])

        tt_raw_key = (t.get("odpt:trainType") or "odpt.TrainType:Toei.Local").split(".")[-1]
        if tt_raw_key not in train_types:
            train_types[tt_raw_key] = {"name": tt_raw_key, "local": tt_raw_key}

        dests = t.get("odpt:destinationStation") or []
        dest = dest_key(dests[0]) if dests else parsed_calls[-1][0]
        if dest not in stops and dest not in external_dests:
            # Fallback label for any unexpected external station
            tail = dest.split(".")[-1]
            external_dests[dest] = {"name": tail, "local": tail}

        train_no = t.get("odpt:trainNumber") or ""
        run = [
            route_idx_by_odpt[rw],
            cal_idx[t.get("odpt:calendar", "odpt.Calendar:Weekday")],
            pidx,
            start_min,
            tt_raw_key,
            dest,
        ]
        if train_no and not train_no.startswith("ODPT"):
            run.append(train_no)
        runs.append(run)
        total_calls += len(parsed_calls)

    # Sort runs cleanly for deterministic output
    runs.sort(key=lambda r: (r[0], r[1], r[3], r[2]))

    # Fares
    fare_keys = sorted(stops.keys())
    key_idx = {k: i for i, k in enumerate(fare_keys)}
    pairs_by_from: dict[int, list[list[int]]] = defaultdict(list)
    fare_issued = ""
    fare_count = 0
    seen_pairs: set[tuple[int, int]] = set()
    for f in fares_raw:
        fs = short_stop(f["odpt:fromStation"])
        ts = short_stop(f["odpt:toStation"])
        if fs not in key_idx or ts not in key_idx:
            continue
        fi, ti = key_idx[fs], key_idx[ts]
        if (fi, ti) in seen_pairs:
            continue
        seen_pairs.add((fi, ti))
        ticket = int(f["odpt:ticketFare"])
        ic = int(f["odpt:icCardFare"]) if f.get("odpt:icCardFare") is not None else ticket
        c_ticket = int(f["odpt:childTicketFare"]) if f.get("odpt:childTicketFare") is not None else None
        c_ic = int(f["odpt:childIcCardFare"]) if f.get("odpt:childIcCardFare") is not None else None
        row = [ti, ticket, ic]
        if c_ticket is not None:
            row.append(c_ticket)
            if c_ic is not None:
                row.append(c_ic)
        pairs_by_from[fi].append(row)
        fare_count += 1
        iss = (f.get("dct:issued") or "")[:10]
        if iss > fare_issued:
            fare_issued = iss

    for fi in pairs_by_from:
        pairs_by_from[fi].sort(key=lambda x: x[0])

    feed = {
        "id": "toei",
        "operator": "toei",
        "source": "odpt",
        "license": "CC BY 4.0",
        "version": latest_date or "2027-01-02",
        "sha256": sha256,
        "calendars": calendars,
        "trainTypes": train_types,
        "stops": stops,
        "externalDestinations": external_dests,
        "routes": routes,
        "profiles": profiles,
        "runs": runs,
    }
    fare_table = {
        "feed": "toei",
        "operator": "toei",
        "currency": "JPY",
        "license": "CC BY 4.0",
        "issued": fare_issued or latest_date or "2027-01-02",
        "keys": fare_keys,
        "pairs": {str(k): v for k, v in sorted(pairs_by_from.items())},
    }
    matched_stations = len({s["station"] for s in stops.values() if s.get("station")})
    meta = {
        "id": "toei",
        "operator": "toei",
        "name": "Toei Transportation (Subway, Sakura Tram & Nippori-Toneri)",
        "local": "東京都交通局（都営地下鉄・都電荒川線・日暮里・舎人ライナー）",
        "source": "odpt",
        "license": "CC BY 4.0",
        "url": ODPT_API + "odpt:Railway?odpt:operator=odpt.Operator:Toei",
        "version": feed["version"],
        "sha256": sha256,
        "file": "toei.json",
        "fareFile": "toei.json",
        "routes": len(routes),
        "stops": len(stops),
        "matchedStations": matched_stations,
        "trips": len(runs),
        "calls": total_calls,
        "fares": fare_count,
    }
    return meta, feed, fare_table


def read_gtfs_csv(zf: zipfile.ZipFile, name: str) -> list[dict[str, str]]:
    if name not in zf.namelist():
        return []
    with zf.open(name) as fp:
        return list(csv.DictReader(io.TextIOWrapper(fp, encoding="utf-8-sig")))


def build_gtfs(
    spec: dict[str, str],
    zip_path: Path,
    matcher: StationMatcher,
    services: list[dict],
    lines: list[dict],
) -> tuple[dict, dict, dict | None]:
    raw_bytes = zip_path.read_bytes()
    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    op = spec["operator"]

    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        feed_info = read_gtfs_csv(zf, "feed_info.txt")
        routes_csv = read_gtfs_csv(zf, "routes.txt")
        stops_csv = read_gtfs_csv(zf, "stops.txt")
        cal_csv = read_gtfs_csv(zf, "calendar.txt")
        cal_dates_csv = read_gtfs_csv(zf, "calendar_dates.txt")
        trips_csv = read_gtfs_csv(zf, "trips.txt")
        stop_times_csv = read_gtfs_csv(zf, "stop_times.txt")
        fare_attr_csv = read_gtfs_csv(zf, "fare_attributes.txt")
        fare_rules_csv = read_gtfs_csv(zf, "fare_rules.txt")
        trans_csv = read_gtfs_csv(zf, "translations.txt")

    # English translations from translations.txt (both GTFS-JP trans_id and GTFS v2 field_value)
    en_by_ja: dict[str, str] = {}
    for row in trans_csv:
        lang = (row.get("language") or row.get("lang") or "").lower()
        if not lang.startswith("en"):
            continue
        src = (row.get("trans_id") or row.get("field_value") or "").strip()
        dst = (row.get("translation") or "").strip()
        if src and dst:
            en_by_ja.setdefault(src, dst)

    fi = feed_info[0] if feed_info else {}
    start_date = iso_date(fi.get("feed_start_date"))
    end_date = iso_date(fi.get("feed_end_date"))
    version = (fi.get("feed_version") or "").strip() or start_date or "2026"

    # Match routes
    op_services = [s for s in services if s["operator"] == op]
    op_lines = [ln for ln in lines if ln["operator"] == op]

    routes: list[dict] = []
    route_idx_by_id: dict[str, int] = {}
    for r in routes_csv:
        rid = r["route_id"].strip()
        local = (r.get("route_long_name") or r.get("route_short_name") or rid).strip()
        en = en_by_ja.get(local) or (r.get("route_short_name") or local).strip()
        color = (r.get("route_color") or "").strip()
        if color and re.fullmatch(r"[0-9a-fA-F]{6}", color):
            color = "#" + color.lower()
        else:
            color = ""
        entry: dict = {"id": rid, "name": en, "local": local}
        short_code = (r.get("route_short_name") or "").strip()
        if short_code and short_code != local and len(short_code) <= 8:
            entry["code"] = short_code
        if color:
            entry["color"] = color
        if len(op_services) == 1:
            entry["service"] = op_services[0]["id"]
        else:
            for svc in op_services:
                if norm_name(svc["local"]) in norm_name(local) or norm_name(local) in norm_name(svc["local"]):
                    entry["service"] = svc["id"]
                    break
        if len(op_lines) == 1:
            entry["statutoryLine"] = op_lines[0]["id"]
        route_idx_by_id[rid] = len(routes)
        routes.append(entry)

    # Stops
    stops: dict[str, dict] = {}
    stop_zone_raw: dict[str, str] = {}
    max_dist = 350.0 if op == "asa-coast" else 650.0
    for s in stops_csv:
        sid = s["stop_id"].strip()
        ja = (s.get("stop_name") or sid).strip()
        en = en_by_ja.get(ja) or ja
        lat_s, lon_s = (s.get("stop_lat") or "").strip(), (s.get("stop_lon") or "").strip()
        pos = (round(float(lon_s), 6), round(float(lat_s), 6)) if lat_s and lon_s else None
        matched = matcher.match(op, ja, pos, max_dist=max_dist)
        entry = {"name": en, "local": ja}
        code = (s.get("stop_code") or "").strip()
        if code:
            entry["code"] = code
        if matched:
            entry["station"] = matched
        elif op == "asa-coast":
            entry["road"] = True
        if pos:
            entry["position"] = [pos[0], pos[1]]
        stops[sid] = entry
        zid = (s.get("zone_id") or "").strip()
        if zid:
            stop_zone_raw[sid] = zid

    # Calendars + calendar_dates exceptions
    exc_by_cal: dict[str, dict[str, int]] = defaultdict(dict)
    for row in cal_dates_csv:
        cid = row["service_id"].strip()
        dt = iso_date(row.get("date"))
        et = int(row.get("exception_type") or "0")
        if cid and dt and et in (1, 2):
            exc_by_cal[cid][dt] = et

    calendars: list[dict] = []
    cal_idx: dict[str, int] = {}
    day_cols = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
    for row in cal_csv:
        cid = row["service_id"].strip()
        days = [1 if (row.get(c) or "0").strip() == "1" else 0 for c in day_cols]
        label = (
            "Weekday"
            if days == [1, 1, 1, 1, 1, 0, 0]
            else "Saturday & Holiday"
            if days == [0, 0, 0, 0, 0, 1, 1]
            else "Saturday"
            if days == [0, 0, 0, 0, 0, 1, 0]
            else "Sunday & Holiday"
            if days == [0, 0, 0, 0, 0, 0, 1]
            else "Daily"
            if days == [1, 1, 1, 1, 1, 1, 1]
            else cid
        )
        local_label = (
            "平日"
            if label == "Weekday"
            else "土休日"
            if label == "Saturday & Holiday"
            else "土曜"
            if label == "Saturday"
            else "休日"
            if label == "Sunday & Holiday"
            else "毎日"
            if label == "Daily"
            else cid
        )
        cal: dict = {"id": cid, "label": label, "local": local_label, "days": days}
        sd = iso_date(row.get("start_date"))
        ed = iso_date(row.get("end_date"))
        if sd:
            cal["start"] = sd
        if ed:
            cal["end"] = ed
        if cid in exc_by_cal:
            cal["exceptions"] = dict(sorted(exc_by_cal[cid].items()))
        cal_idx[cid] = len(calendars)
        calendars.append(cal)

    # Include service_ids that appear only in calendar_dates.txt
    for cid, excs in sorted(exc_by_cal.items()):
        if cid not in cal_idx:
            cal_idx[cid] = len(calendars)
            calendars.append({"id": cid, "label": cid, "local": cid, "days": [0, 0, 0, 0, 0, 0, 0], "exceptions": dict(sorted(excs.items()))})

    # Group stop_times by trip_id
    calls_by_trip: dict[str, list[tuple[int, str, int, int]]] = defaultdict(list)
    for row in stop_times_csv:
        tid = row["trip_id"].strip()
        sid = row["stop_id"].strip()
        if sid not in stops:
            continue
        try:
            seq = int(row["stop_sequence"])
        except (ValueError, KeyError):
            continue
        arr = parse_hhmm(row.get("arrival_time"))
        dep = parse_hhmm(row.get("departure_time"))
        if arr is None and dep is None:
            continue
        if arr is None:
            arr = dep
        if dep is None:
            dep = arr
        assert arr is not None and dep is not None
        calls_by_trip[tid].append((seq, sid, arr, dep))

    profiles: list[list[list]] = []
    profile_map: dict[tuple[tuple[str, int, int], ...], int] = {}
    runs: list[list] = []
    total_calls = 0
    used_stops: set[str] = set()

    for trip in trips_csv:
        tid = trip["trip_id"].strip()
        rid = trip["route_id"].strip()
        cid = trip["service_id"].strip()
        if rid not in route_idx_by_id or cid not in cal_idx:
            continue
        calls = calls_by_trip.get(tid)
        if not calls or len(calls) < 2:
            continue
        calls.sort(key=lambda c: c[0])
        # Ensure non-decreasing times across midnight
        fixed: list[tuple[str, int, int]] = []
        prev_t: int | None = None
        for _, sid, arr, dep in calls:
            if prev_t is not None:
                while arr < prev_t - 60:
                    arr += 1440
                while dep < arr:
                    dep += 1440
            if dep < arr:
                dep = arr
            prev_t = dep
            fixed.append((sid, arr, dep))
            used_stops.add(sid)

        start_min = fixed[0][2]
        sig = tuple((sid, arr - start_min, dep - start_min) for sid, arr, dep in fixed)
        pidx = profile_map.get(sig)
        if pidx is None:
            pidx = len(profiles)
            profile_map[sig] = pidx
            profiles.append([[sid, a, d] for sid, a, d in sig])

        dest = fixed[-1][0]
        train_no = (trip.get("trip_short_name") or "").strip()
        run = [route_idx_by_id[rid], cal_idx[cid], pidx, start_min, "Local", dest]
        if train_no and len(train_no) <= 16:
            run.append(train_no)
        runs.append(run)
        total_calls += len(fixed)

    # Keep only stops referenced by trips or fares (clean parent/unused rows)
    kept_stops = {sid: st for sid, st in stops.items() if sid in used_stops or sid in stop_zone_raw}
    if not kept_stops:
        kept_stops = stops

    runs.sort(key=lambda r: (r[0], r[1], r[3], r[2]))

    # Fares (flat or zone-pair)
    fare_table: dict | None = None
    fare_count = 0
    if fare_attr_csv:
        price_by_fid: dict[str, int] = {}
        for fa in fare_attr_csv:
            fid = (fa.get("fare_id") or "").strip()
            raw_p = (fa.get("price") or "").strip()
            if fid and raw_p:
                try:
                    price_by_fid[fid] = int(round(float(raw_p)))
                except ValueError:
                    pass

        # Flat fare (single price with no origin/destination zones)
        if (
            len(price_by_fid) == 1
            and (not fare_rules_csv or all(not (r.get("origin_id") or "").strip() for r in fare_rules_csv))
        ):
            p = next(iter(price_by_fid.values()))
            fare_table = {
                "feed": spec["id"],
                "operator": op,
                "currency": "JPY",
                "license": spec["license"],
                "issued": start_date or version,
                "flat": [p],
                "keys": [],
                "pairs": {},
            }
            fare_count = 1
        elif fare_rules_csv and stop_zone_raw:
            zones = sorted(set(stop_zone_raw.values()))
            z_idx = {z: i for i, z in enumerate(zones)}
            stop_zones = {sid: z_idx[z] for sid, z in sorted(stop_zone_raw.items()) if sid in kept_stops}
            pair_map: dict[tuple[int, int], int] = {}
            for fr in fare_rules_csv:
                fid = (fr.get("fare_id") or "").strip()
                oz = (fr.get("origin_id") or "").strip()
                dz = (fr.get("destination_id") or "").strip()
                if fid in price_by_fid and oz in z_idx and dz in z_idx:
                    key = (z_idx[oz], z_idx[dz])
                    p = price_by_fid[fid]
                    if key not in pair_map or p < pair_map[key]:
                        pair_map[key] = p
            if pair_map:
                pairs_by_from: dict[int, list[list[int]]] = defaultdict(list)
                for (oi, di), p in sorted(pair_map.items()):
                    pairs_by_from[oi].append([di, p])
                fare_count = len(pair_map)
                fare_table = {
                    "feed": spec["id"],
                    "operator": op,
                    "currency": "JPY",
                    "license": spec["license"],
                    "issued": start_date or version,
                    "keys": zones,
                    "stopZones": stop_zones,
                    "pairs": {str(k): v for k, v in sorted(pairs_by_from.items())},
                }

    feed = {
        "id": spec["id"],
        "operator": op,
        "source": "gtfs-jp",
        "license": spec["license"],
        "version": version,
        "sha256": sha256,
        "calendars": calendars,
        "trainTypes": {"Local": {"name": "Local", "local": "普通"}},
        "stops": kept_stops,
        "routes": routes,
        "profiles": profiles,
        "runs": runs,
    }
    if start_date:
        feed["start"] = start_date
    if end_date:
        feed["end"] = end_date

    matched_stations = len({s["station"] for s in kept_stops.values() if s.get("station")})
    meta: dict = {
        "id": spec["id"],
        "operator": op,
        "name": spec["name"],
        "local": spec["local"],
        "source": "gtfs-jp",
        "license": spec["license"],
        "url": GTFS_API + spec["org_path"],
        "version": version,
        "sha256": sha256,
        "file": spec["id"] + ".json",
        "routes": len(routes),
        "stops": len(kept_stops),
        "matchedStations": matched_stations,
        "trips": len(runs),
        "calls": total_calls,
        "fares": fare_count,
    }
    if start_date:
        meta["start"] = start_date
    if end_date:
        meta["end"] = end_date
    if fare_table is not None:
        meta["fareFile"] = spec["id"] + ".json"

    return meta, feed, fare_table


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="folder with odpt/ and gtfs/")
    parser.add_argument("version", help="day of the download")
    parser.add_argument("--folder", type=Path, default=Path(__file__).resolve().parents[3] / ".cache/transport/jp-rail")
    args = parser.parse_args()
    scratch: Path = args.source
    version_date: str = args.version
    out_sched: Path = args.folder / "schedules"
    out_fares: Path = args.folder / "fares"

    directory = json.loads(gzip.decompress((args.folder / "directory.json.gz").read_bytes()))
    services = json.loads(gzip.decompress((args.folder / "network/services.json.gz").read_bytes()))
    matcher = StationMatcher(directory)

    # Clean stale generated files before writing
    for out_dir in (out_sched, out_fares):
        if out_dir.exists():
            for p in out_dir.glob("*.json.gz"):
                p.unlink()

    metas: list[dict] = []
    by_station: dict[str, list[str]] = defaultdict(list)
    by_operator: dict[str, list[str]] = defaultdict(list)

    # 1. Toei ODPT CC BY 4.0
    t_meta, t_feed, t_fares = build_toei(scratch / "odpt", matcher, services, directory["lines"])
    t_bytes = write_gz(out_sched / "toei.json.gz", t_feed)
    tf_bytes = write_gz(out_fares / "toei.json.gz", t_fares)
    metas.append(t_meta)
    by_operator[t_meta["operator"]].append(t_meta["id"])
    for st in t_feed["stops"].values():
        sid = st.get("station")
        if sid and t_meta["id"] not in by_station[sid]:
            by_station[sid].append(t_meta["id"])
    print(
        f"  {t_meta['id']}: routes={t_meta['routes']} stops={t_meta['stops']} "
        f"matched={t_meta['matchedStations']} trips={t_meta['trips']} calls={t_meta['calls']} "
        f"fares={t_meta['fares']} ({t_bytes / 1024:.1f} KiB + {tf_bytes / 1024:.1f} KiB raw)"
    )

    # 2. Nine verified open GTFS-JP rail/tram/DMV feeds
    for spec in GTFS_FEEDS:
        zip_path = scratch / "gtfs" / spec["file"]
        if not zip_path.exists():
            sys.exit(f"Missing GTFS archive: {zip_path}")
        meta, feed, fare_table = build_gtfs(spec, zip_path, matcher, services, directory["lines"])
        s_bytes = write_gz(out_sched / f"{spec['id']}.json.gz", feed)
        f_bytes = 0
        if fare_table is not None:
            f_bytes = write_gz(out_fares / f"{spec['id']}.json.gz", fare_table)
        metas.append(meta)
        if meta["id"] not in by_operator[meta["operator"]]:
            by_operator[meta["operator"]].append(meta["id"])
        for st in feed["stops"].values():
            sid = st.get("station")
            if sid and meta["id"] not in by_station[sid]:
                by_station[sid].append(meta["id"])
        print(
            f"  {meta['id']}: routes={meta['routes']} stops={meta['stops']} "
            f"matched={meta['matchedStations']} trips={meta['trips']} calls={meta['calls']} "
            f"fares={meta['fares']} ({s_bytes / 1024:.1f} KiB + {f_bytes / 1024:.1f} KiB raw)"
        )

    index = {
        "version": version_date,
        "timezone": "Asia/Tokyo",
        "feeds": metas,
        "byStation": {k: sorted(v) for k, v in sorted(by_station.items())},
        "byOperator": {k: sorted(v) for k, v in sorted(by_operator.items())},
    }
    write_gz(out_sched / "index.json.gz", index)
    print(
        f"Built {len(metas)} Japan schedule feeds covering {len(by_station)} stations "
        f"({sum(m['trips'] for m in metas)} trips, {sum(m['fares'] for m in metas)} fares)."
    )


if __name__ == "__main__":
    main()
