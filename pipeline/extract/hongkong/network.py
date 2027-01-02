# /// script
# requires-python = ">=3.11"
# ///
"""Compile MTR stop identities against the public station directory."""

import argparse
import csv
import gzip
import json
from datetime import date
from itertools import groupby
from collections import defaultdict
from pathlib import Path

root = Path(__file__).resolve().parents[3]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source", type=Path, help="folder with the MTR tables")
parser.add_argument("edition", type=date.fromisoformat)
parser.add_argument("--folder", type=Path, default=root / ".cache/transport/hk-transit")
args = parser.parse_args()
source = args.source
out = args.folder
out.mkdir(exist_ok=True, parents=True)


def rows(file):
    with (source / (file + ".csv")).open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream)
        next(reader)
        for row in reader:
            if row and row[0].strip():
                yield [v.strip() for v in row]


def write(name, value):
    raw = json.dumps(
        value, ensure_ascii=False, separators=(",", ":"), allow_nan=False
    ).encode()
    (out / (name + ".json.gz")).write_bytes(gzip.compress(raw, mtime=0))


directory = json.loads((root / "data/stations/hk.json").read_text())
points = {}
metro = list(rows("mtr_lines_and_stations"))
light = list(rows("light_rail_routes_and_stops"))


def station(code, number, lr):
    return "hk-" + (number.zfill(3) if lr else {"EXC": "EXH"}.get(code, code).lower())


for lr, table in enumerate((metro, light)):
    for line, _, code, num, zh, name, _ in table:
        key = station(code, num, lr)
        local = directory[key[3:]]
        codes = list(dict.fromkeys([local["code"], code]))
        aliases = [zh, name]
        if code == "SUW":
            aliases.append("SWT")
        if key == "hk-250":
            aliases += ["屯門泳池", "屯门泳池", "Tuen Mun Swimming Pool"]
        if local["type"] != ("light-rail" if lr else "metro"):
            raise ValueError(key)
        record = points.setdefault(
            key,
            dict(
                name=name,
                zh=local["names"]["zh-Hans"].removesuffix("站"),
                zhHant=zh,
                codes=codes,
                station=key,
                arrivalCode=num if lr else code,
                position=local["position"],
                fareIds={},
                aliases=aliases,
            ),
        )
        if (
            record["codes"] != codes
            or record["name"] != name
            or record["fareIds"].setdefault(line, num) != num
        ):
            raise ValueError((key, line))
race = directory["rac"]
points["hk-rac"] = dict(
    station="hk-rac",
    name="Racecourse",
    zh="马场",
    zhHant="馬場",
    codes=["RAC"],
    position=race["position"],
    fareIds={"EAL": "70"},
    special=True,
    arrivalCode="RAC",
)
if len(points) != 166:
    raise ValueError("Review changed MTR station coverage")
write("points", points)


lines = {
    "AEL": ("Airport Express", "機場快綫", "机场快线", "#008387"),
    "TCL": ("Tung Chung Line", "東涌綫", "东涌线", "#bf5c00"),
    "DRL": ("Disneyland Resort Line", "迪士尼綫", "迪士尼线", "#c42387"),
    "TWL": ("Tsuen Wan Line", "荃灣綫", "荃湾线", "#df1a2e"),
    "ISL": ("Island Line", "港島綫", "港岛线", "#0069ac"),
    "KTL": ("Kwun Tong Line", "觀塘綫", "观塘线", "#168545"),
    "EAL": ("East Rail Line", "東鐵綫", "东铁线", "#167cb5"),
    "TKL": ("Tseung Kwan O Line", "將軍澳綫", "将军澳线", "#81459a"),
    "SIL": ("South Island Line", "南港島綫", "南港岛线", "#708916"),
    "TML": ("Tuen Ma Line", "屯馬綫", "屯马线", "#984e26"),
}
groups = defaultdict(list)
for lr, table in enumerate((metro, light)):
    for line, direction, code, num, _, _, order in table:
        groups[line, direction].append((float(order), station(code, num, lr)))
for k, group in groups.items():
    group.sort()
    if [x[0] for x in group] != list(range(1, len(group) + 1)):
        raise ValueError(k)
paths = {k: [s for s, _ in groupby(x[1] for x in g)] for k, g in groups.items()}
for code in ("705", "706"):
    a, b = paths.pop((code, "1")), paths.pop((code, "2"))
    if a[-1] != b[0] or b[-1] != a[0]:
        raise ValueError(code)
    paths[code, "loop"] = a + b[1:]
patterns = []
for (line, direction), stops in paths.items():
    light_rail = line[0].isdigit()
    name, hant, zh, color = lines.get(
        line, ("Light Rail " + line, "輕鐵 " + line, "轻铁 " + line, "#906712")
    )
    patterns.append(
        dict(
            id=line + "." + direction,
            line=line,
            name=name,
            zh=zh,
            zhHant=hant,
            mode="light-rail" if light_rail else "metro",
            operator="MTR",
            color=color,
            stops=stops,
            direction=points[stops[-1]]["name"],
        )
    )
write("patterns", patterns)
print(len(points), "boarding points", len(patterns), "patterns")
write("release", dict(version=args.edition.isoformat()))


def matrix(file, a, b, order):
    pairs = {}
    rates = []
    for row in rows(file):
        amounts = [round(100 * float(row[i])) if i is not None else None for i in order]
        if amounts[0] == 0:
            continue
        if amounts not in rates:
            rates.append(amounts)
        key = row[a] + ":" + row[b]
        if key in pairs:
            raise ValueError(file + " " + key)
        pairs[key] = rates.index(amounts)
    return dict(pairs=pairs, rates=rates)


write(
    "fares",
    dict(
        rail=matrix("mtr_lines_fares", 1, 3, [4, 7, 8, 11, 5, 9, 12, 10, 6]),
        airport=matrix(
            "airport_express_fares", 1, 3, [4, 6, 5, 7, None, None, None, None, None]
        ),
        light=matrix("light_rail_fares", 0, 1, [2, 8, 3, 9, 6, 4, 10, 5, 7]),
    ),
)
