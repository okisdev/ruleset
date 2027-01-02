# /// script
# requires-python = ">=3.11"
# dependencies = ["shapely==2.2.0", "opencc==1.4.2"]
# ///
"""Build Japan's nationwide rail directory (operators, statutory lines, stations, hubs, ridership)
from MLIT N02-25 & S12-25 GeoJSON archives and Atlas's station/city/area directories."""

from __future__ import annotations

import argparse
import collections
import gzip
import hashlib
import json
import math
import re
import zipfile
from pathlib import Path

from opencc import OpenCC
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parents[3]
S2HK = OpenCC("s2hk")
T2S = OpenCC("t2s")

OPERATORS: dict[str, dict] = json.loads((ROOT / "data/travel/jp-operators.json").read_text("utf-8"))

# Curated cross-name mega-hub complexes across Japan
# (hub_id, en, zh, zhHant, local, center_lng, center_lat, radius_m, station_names, excluded_operators, note)
CURATED_HUBS = [
    (
        "jp-hub-tokyo",
        "Tokyo – Otemachi – Yurakucho",
        "东京－大手町－有乐町枢纽",
        "東京－大手町－有樂町樞紐",
        "東京・大手町・有楽町",
        139.7660,
        35.6812,
        1050,
        {"東京", "大手町", "二重橋前", "有楽町", "日比谷", "京橋"},
        set(),
        "JR East Keiyo platforms lie ~450 m south of main Tokyo concourses; underground passages link Tokyo, Otemachi, Nijubashimae, Hibiya and Yurakucho.",
    ),
    (
        "jp-hub-shinjuku",
        "Shinjuku Complex",
        "新宿综合枢纽",
        "新宿綜合樞紐",
        "新宿・新宿西口・西武新宿・新宿三丁目",
        139.7005,
        35.6909,
        900,
        {"新宿", "新宿西口", "西武新宿", "新宿三丁目", "新線新宿"},
        set(),
        "JR East, Odakyu, Keio, Tokyo Metro and Toei operate separate fare gates; Seibu-Shinjuku lies ~400 m north of JR Shinjuku.",
    ),
    (
        "jp-hub-shibuya",
        "Shibuya Complex",
        "涩谷综合枢纽",
        "澀谷綜合樞紐",
        "渋谷",
        139.7016,
        35.6580,
        550,
        {"渋谷"},
        set(),
        "JR East, Tokyu, Tokyo Metro and Keio Inokashira platforms span elevated and deep underground levels with separate fare gates.",
    ),
    (
        "jp-hub-ikebukuro",
        "Ikebukuro Complex",
        "池袋综合枢纽",
        "池袋綜合樞紐",
        "池袋",
        139.7109,
        35.7295,
        550,
        {"池袋"},
        set(),
        "JR East, Tobu, Seibu and three Tokyo Metro lines connect across west and east concourses.",
    ),
    (
        "jp-hub-shinagawa",
        "Shinagawa",
        "品川枢纽",
        "品川樞紐",
        "品川",
        139.7388,
        35.6285,
        550,
        {"品川"},
        set(),
        "Tokaido Shinkansen (JR Central), JR East conventional lines and Keikyu share direct transfer gates.",
    ),
    (
        "jp-hub-ueno",
        "Ueno – Keisei-Ueno – Okachimachi",
        "上野－京成上野枢纽",
        "上野－京成上野樞紐",
        "上野・京成上野・上野御徒町・仲御徒町・上野広小路",
        139.7755,
        35.7120,
        750,
        {"上野", "京成上野", "上野御徒町", "仲御徒町", "上野広小路", "御徒町"},
        set(),
        "Skyliner departs Keisei-Ueno (~250 m southwest of JR Ueno via underground walkway).",
    ),
    (
        "jp-hub-shimbashi",
        "Shimbashi – Shiodome",
        "新桥－汐留枢纽",
        "新橋－汐留樞紐",
        "新橋・汐留",
        139.7590,
        35.6655,
        650,
        {"新橋", "汐留"},
        set(),
        "JR East, Tokyo Metro Ginza, Toei Asakusa, Yurikamome and Toei Oedo (Shiodome) link via pedestrian decks and underground passages.",
    ),
    (
        "jp-hub-akihabara",
        "Akihabara – Iwamotocho",
        "秋叶原－岩本町枢纽",
        "秋葉原－岩本町樞紐",
        "秋葉原・岩本町",
        139.7745,
        35.6975,
        600,
        {"秋葉原", "岩本町"},
        set(),
        "JR East, Tokyo Metro Hibiya, Tsukuba Express and Toei Shinjuku (Iwamotocho, ~350 m south).",
    ),
    (
        "jp-hub-asakusa",
        "Asakusa (Tobu / Metro / Toei)",
        "浅草枢纽（东武／地铁／都营）",
        "淺草樞紐（東武／地鐵／都營）",
        "浅草",
        139.7980,
        35.7110,
        400,
        {"浅草"},
        {"首都圏新都市鉄道"},
        "Tsukuba Express Asakusa Station sits ~600 m west and is intentionally kept separate from Tobu, Ginza and Asakusa line Asakusa.",
    ),
    (
        "jp-hub-yokohama",
        "Yokohama Complex",
        "横滨综合枢纽",
        "橫濱綜合樞紐",
        "横浜",
        139.6223,
        35.4658,
        550,
        {"横浜"},
        set(),
        "Six operators (JR East, Tokyu, Minatomirai, Keikyu, Sotetsu, Yokohama Municipal Subway) converge at Yokohama Station.",
    ),
    (
        "jp-hub-omiya",
        "Omiya Complex",
        "大宫枢纽",
        "大宮樞紐",
        "大宮",
        139.6239,
        35.9064,
        550,
        {"大宮"},
        set(),
        "Tohoku/Joetsu/Hokuriku Shinkansen, JR East trunk lines, Tobu Urban Park Line and New Shuttle.",
    ),
    (
        "jp-hub-osaka-umeda",
        "Osaka – Umeda Complex",
        "大阪－梅田综合枢纽",
        "大阪－梅田綜合樞紐",
        "大阪・大阪梅田・梅田・東梅田・西梅田・北新地",
        135.4968,
        34.7024,
        950,
        {"大阪", "大阪梅田", "梅田", "東梅田", "西梅田", "北新地"},
        set(),
        "Seven operator stations under five names (JR Osaka, JR Kitashinchi, Hankyu Osaka-Umeda, Hanshin Osaka-Umeda, Osaka Metro Umeda / Higashi-Umeda / Nishi-Umeda) linked by underground concourses.",
    ),
    (
        "jp-hub-namba",
        "Namba Complex",
        "难波综合枢纽",
        "難波綜合樞紐",
        "難波・大阪難波・JR難波・なんば",
        135.5005,
        34.6660,
        850,
        {"難波", "大阪難波", "ＪＲ難波", "JR難波", "なんば"},
        set(),
        "Nankai Namba, Osaka Metro (3 lines), Kintetsu/Hanshin Osaka-Namba and JR Namba (~500 m west) require separate fare gates.",
    ),
    (
        "jp-hub-tennoji",
        "Tennoji – Osaka-Abenobashi",
        "天王寺－大阪阿部野桥枢纽",
        "天王寺－大阪阿部野橋樞紐",
        "天王寺・大阪阿部野橋・天王寺駅前",
        135.5135,
        34.6470,
        550,
        {"天王寺", "大阪阿部野橋", "天王寺駅前"},
        set(),
        "JR West, Osaka Metro Midosuji/Tanimachi, Kintetsu Minami-Osaka (Osaka-Abenobashi) and Hankai Tramway.",
    ),
    (
        "jp-hub-shin-osaka",
        "Shin-Osaka",
        "新大阪枢纽",
        "新大阪樞紐",
        "新大阪",
        135.5000,
        34.7336,
        500,
        {"新大阪"},
        set(),
        "Tokaido Shinkansen (JR Central) meets Sanyo Shinkansen and conventional lines (JR West) plus Osaka Metro Midosuji Line.",
    ),
    (
        "jp-hub-kyoto",
        "Kyoto Complex",
        "京都综合枢纽",
        "京都綜合樞紐",
        "京都",
        135.7586,
        34.9856,
        550,
        {"京都"},
        set(),
        "JR Central Tokaido Shinkansen, JR West conventional lines, Kintetsu Kyoto Line and Kyoto Municipal Karasuma Line.",
    ),
    (
        "jp-hub-sannomiya",
        "Sannomiya – Kobe-Sannomiya",
        "三宫综合枢纽",
        "三宮綜合樞紐",
        "三ノ宮・神戸三宮・三宮・三宮・花時計前",
        135.1945,
        34.6938,
        650,
        {"三ノ宮", "神戸三宮", "三宮", "三宮・花時計前"},
        set(),
        "JR Sannomiya, Hankyu/Hanshin Kobe-Sannomiya, Kobe Subway Seishin-Yamate/Kaigan and Port Liner.",
    ),
    (
        "jp-hub-nagoya",
        "Nagoya Complex",
        "名古屋综合枢纽",
        "名古屋綜合樞紐",
        "名古屋・名鉄名古屋・近鉄名古屋",
        136.8816,
        35.1708,
        650,
        {"名古屋", "名鉄名古屋", "近鉄名古屋"},
        set(),
        "JR Central Shinkansen/conventional, Meitetsu Nagoya, Kintetsu Nagoya, Nagoya Subway and Aonami Line.",
    ),
    (
        "jp-hub-sakae",
        "Sakae – Sakaemachi",
        "荣－荣町枢纽",
        "榮－榮町樞紐",
        "栄・栄町",
        136.9086,
        35.1700,
        450,
        {"栄", "栄町"},
        set(),
        "Nagoya Municipal Higashiyama/Meijo lines and Meitetsu Seto Line (Sakaemachi).",
    ),
    (
        "jp-hub-kanayama",
        "Kanayama",
        "金山综合枢纽",
        "金山綜合樞紐",
        "金山",
        136.9010,
        35.1430,
        450,
        {"金山"},
        set(),
        "JR Central, Meitetsu and Nagoya Municipal Subway interchange.",
    ),
    (
        "jp-hub-hakata",
        "Hakata",
        "博多综合枢纽",
        "博多綜合樞紐",
        "博多",
        130.4207,
        33.5898,
        550,
        {"博多"},
        set(),
        "Sanyo Shinkansen (JR West), Kyushu Shinkansen/conventional (JR Kyushu) and Fukuoka City Subway Airport/Nanakuma lines.",
    ),
    (
        "jp-hub-tenjin",
        "Tenjin – Nishitetsu-Fukuoka – Tenjin-Minami",
        "天神综合枢纽",
        "天神綜合樞紐",
        "天神・西鉄福岡（天神）・天神南",
        130.3990,
        33.5900,
        750,
        {"天神", "西鉄福岡（天神）", "西鉄福岡(天神)", "天神南"},
        set(),
        "Fukuoka Subway Airport Line (Tenjin), Nanakuma Line (Tenjin-Minami) and Nishitetsu Tenjin-Omuta Line linked via Tenjin Underground Shopping Street.",
    ),
    (
        "jp-hub-sapporo",
        "Sapporo Complex",
        "札幌综合枢纽",
        "札幌綜合樞紐",
        "札幌・さっぽろ",
        141.3508,
        43.0686,
        550,
        {"札幌", "さっぽろ"},
        set(),
        "JR Hokkaido Sapporo Station connects via underground passages to Sapporo Municipal Subway Namboku and Toho lines (さっぽろ).",
    ),
    (
        "jp-hub-sendai",
        "Sendai – Aoba-dori",
        "仙台－青叶通枢纽",
        "仙台－青葉通樞紐",
        "仙台・あおば通",
        140.8819,
        38.2603,
        650,
        {"仙台", "あおば通"},
        set(),
        "JR East Tohoku/Akita Shinkansen and conventional lines, Senseki Line (Aoba-dori) and Sendai Subway Namboku/Tozai lines.",
    ),
    (
        "jp-hub-hiroshima",
        "Hiroshima",
        "广岛综合枢纽",
        "廣島綜合樞紐",
        "広島・広島駅",
        132.4758,
        34.3983,
        550,
        {"広島", "広島駅"},
        set(),
        "JR West Sanyo Shinkansen/conventional lines and Hiroshima Electric Railway tram terminal.",
    ),
    (
        "jp-hub-okayama",
        "Okayama",
        "冈山枢纽",
        "岡山樞紐",
        "岡山・岡山駅前",
        133.9186,
        34.6664,
        500,
        {"岡山", "岡山駅前"},
        set(),
        "JR West Sanyo Shinkansen, Seto-Ohashi corridor and Okayama Electric Tramway.",
    ),
    (
        "jp-hub-toyama",
        "Toyama Complex",
        "富山综合枢纽",
        "富山綜合樞紐",
        "富山・電鉄富山・富山駅・電鉄富山駅・エスタ前",
        137.2130,
        36.7012,
        550,
        {"富山", "電鉄富山", "富山駅", "電鉄富山駅・エスタ前"},
        set(),
        "Hokuriku Shinkansen (JR West), Ainokaze Toyama Railway, Toyama Chiho Railway and integrated north-south streetcar concourse.",
    ),
    (
        "jp-hub-kanazawa",
        "Kanazawa – Hokutetsu-Kanazawa",
        "金泽枢纽",
        "金澤樞紐",
        "金沢・北鉄金沢",
        136.6478,
        36.5783,
        500,
        {"金沢", "北鉄金沢"},
        set(),
        "Hokuriku Shinkansen, IR Ishikawa Railway and Hokuriku Railroad Asanogawa Line.",
    ),
    (
        "jp-hub-takamatsu",
        "Takamatsu – Takamatsu-Chikko",
        "高松－高松筑港枢纽",
        "高松－高松築港樞紐",
        "高松・高松築港",
        134.0470,
        34.3510,
        550,
        {"高松", "高松築港"},
        set(),
        "JR Shikoku Takamatsu Station and Kotoden Takamatsu-Chikko (~300 m east).",
    ),
    (
        "jp-hub-kagoshima-chuo",
        "Kagoshima-Chuo",
        "鹿儿岛中央枢纽",
        "鹿兒島中央樞紐",
        "鹿児島中央・鹿児島中央駅前",
        130.5417,
        31.5837,
        450,
        {"鹿児島中央", "鹿児島中央駅前"},
        set(),
        "Kyushu Shinkansen, JR Kyushu conventional lines and Kagoshima City Tram.",
    ),
]

SUBWAY_OPERATORS = {
    "東京地下鉄",
    "大阪市高速電気軌道",
    "横浜市",
    "名古屋市",
    "京都市",
    "神戸市",
    "福岡市",
    "札幌市",
    "仙台市",
}

LINE_EN: dict[str, tuple[str, str, str]] = {
    "東海道新幹線": ("Tokaido Shinkansen", "东海道新干线", "東海道新幹線"),
    "山陽新幹線": ("Sanyo Shinkansen", "山阳新干线", "山陽新幹線"),
    "東北新幹線": ("Tohoku Shinkansen", "东北新干线", "東北新幹線"),
    "上越新幹線": ("Joetsu Shinkansen", "上越新干线", "上越新幹線"),
    "北陸新幹線": ("Hokuriku Shinkansen", "北陆新干线", "北陸新幹線"),
    "九州新幹線": ("Kyushu Shinkansen", "九州新干线", "九州新幹線"),
    "西九州新幹線": ("Nishi-Kyushu Shinkansen", "西九州新干线", "西九州新幹線"),
    "北海道新幹線": ("Hokkaido Shinkansen", "北海道新干线", "北海道新幹線"),
    "山手線": ("Yamanote Line", "山手线", "山手線"),
    "東海道線": ("Tokaido Main Line", "东海道本线", "東海道本線"),
    "東北線": ("Tohoku Main Line", "东北本线", "東北本線"),
    "中央線": ("Chuo Main Line", "中央本线", "中央本線"),
    "総武線": ("Sobu Main Line", "总武本线", "總武本線"),
    "常磐線": ("Joban Line", "常磐线", "常磐線"),
    "京葉線": ("Keiyo Line", "京叶线", "京葉線"),
    "横浜線": ("Yokohama Line", "横滨线", "橫濱線"),
    "南武線": ("Nambu Line", "南武线", "南武線"),
    "横須賀線": ("Yokosuka Line", "横须贺线", "橫須賀線"),
    "根岸線": ("Negishi Line", "根岸线", "根岸線"),
    "武蔵野線": ("Musashino Line", "武藏野线", "武藏野線"),
    "高崎線": ("Takasaki Line", "高崎线", "高崎線"),
    "大阪環状線": ("Osaka Loop Line", "大阪环状线", "大阪環狀線"),
    "関西空港線": ("Kansai Airport Line", "关西机场线", "關西機場線"),
    "山陽線": ("Sanyo Main Line", "山阳本线", "山陽本線"),
    "鹿児島線": ("Kagoshima Main Line", "鹿儿岛本线", "鹿兒島本線"),
    "函館線": ("Hakodate Main Line", "函馆本线", "函館本線"),
    "千歳線": ("Chitose Line", "千岁线", "千歲線"),
    "1号線浅草線": ("Toei Asakusa Line", "都营浅草线", "都營淺草線"),
    "6号線三田線": ("Toei Mita Line", "都营三田线", "都營三田線"),
    "10号線新宿線": ("Toei Shinjuku Line", "都营新宿线", "都營新宿線"),
    "12号線大江戸線": ("Toei Oedo Line", "都营大江户线", "都營大江戶線"),
    "荒川線": ("Tokyo Sakura Tram (Arakawa Line)", "东京樱电（都电荒川线）", "東京櫻電（都電荒川線）"),
    "日暮里・舎人線": ("Nippori-Toneri Liner", "日暮里-舍人线", "日暮里-舍人線"),
    "3号線銀座線": ("Tokyo Metro Ginza Line", "东京地铁银座线", "東京地鐵銀座線"),
    "4号線丸ノ内線": ("Tokyo Metro Marunouchi Line", "东京地铁丸之内线", "東京地鐵丸之內線"),
    "4号線丸ノ内線分岐線": ("Tokyo Metro Marunouchi Branch Line", "东京地铁丸之内支线", "東京地鐵丸之內支線"),
    "2号線日比谷線": ("Tokyo Metro Hibiya Line", "东京地铁日比谷线", "東京地鐵日比谷線"),
    "5号線東西線": ("Tokyo Metro Tozai Line", "东京地铁东西线", "東京地鐵東西線"),
    "9号線千代田線": ("Tokyo Metro Chiyoda Line", "东京地铁千代田线", "東京地鐵千代田線"),
    "8号線有楽町線": ("Tokyo Metro Yurakucho Line", "东京地铁有乐町线", "東京地鐵有樂町線"),
    "11号線半蔵門線": ("Tokyo Metro Hanzomon Line", "东京地铁半藏门线", "東京地鐵半藏門線"),
    "7号線南北線": ("Tokyo Metro Namboku Line", "东京地铁南北线", "東京地鐵南北線"),
    "13号線副都心線": ("Tokyo Metro Fukutoshin Line", "东京地铁副都心线", "東京地鐵副都心線"),
    "1号線(御堂筋線)": ("Osaka Metro Midosuji Line", "大阪地铁御堂筋线", "大阪地鐵御堂筋線"),
    "2号線(谷町線)": ("Osaka Metro Tanimachi Line", "大阪地铁谷町线", "大阪地鐵谷町線"),
    "3号線(四つ橋線)": ("Osaka Metro Yotsubashi Line", "大阪地铁四桥线", "大阪地鐵四橋線"),
    "4号線(中央線)": ("Osaka Metro Chuo Line", "大阪地铁中央线", "大阪地鐵中央線"),
    "5号線(千日前線)": ("Osaka Metro Sennichimae Line", "大阪地铁千日前线", "大阪地鐵千日前線"),
    "6号線(堺筋線)": ("Osaka Metro Sakaisuji Line", "大阪地铁堺筋线", "大阪地鐵堺筋線"),
    "7号線(長堀鶴見緑地線)": ("Osaka Metro Nagahori Tsurumi-ryokuchi Line", "大阪地铁长堀鹤见绿地线", "大阪地鐵長堀鶴見綠地線"),
    "8号線(今里筋線)": ("Osaka Metro Imazatosuji Line", "大阪地铁今里筋线", "大阪地鐵今里筋線"),
    "南港ポートタウン線": ("Osaka Metro Nanko Port Town Line", "大阪地铁南港港城线", "大阪地鐵南港港城線"),
    "松戸線": ("Keisei Matsudo Line", "京成松户线", "京成松戶線"),
    "成田空港線": ("Narita Sky Access Line", "成田机场线", "成田機場線"),
    "宇都宮芳賀ライトレール線": ("Utsunomiya Lightline", "宇都宫芳贺轻轨线", "宇都宮芳賀輕軌線"),
    "沖縄都市モノレール線": ("Okinawa Urban Monorail (Yui Rail)", "冲绳都市单轨电车线", "沖繩都市單軌電車線"),
    "東部丘陵線": ("Linimo (Tobu Kyuryo Line)", "东部丘陵线（Linimo）", "東部丘陵線（Linimo）"),
}

LINE_COLORS: dict[tuple[str, str], str] = {
    ("jr-central", "東海道新幹線"): "#0072BC",
    ("jr-west", "山陽新幹線"): "#0072BC",
    ("jr-east", "東北新幹線"): "#008803",
    ("jr-east", "上越新幹線"): "#E8687F",
    ("jr-east", "北陸新幹線"): "#8A4F9E",
    ("jr-west", "北陸新幹線"): "#0072BC",
    ("jr-kyushu", "九州新幹線"): "#EE2A24",
    ("jr-kyushu", "西九州新幹線"): "#EE2A24",
    ("jr-hokkaido", "北海道新幹線"): "#03C13D",
    ("jr-east", "山手線"): "#9ACD32",
    ("tokyo-metro", "3号線銀座線"): "#FF9500",
    ("tokyo-metro", "4号線丸ノ内線"): "#F62E36",
    ("tokyo-metro", "4号線丸ノ内線分岐線"): "#F62E36",
    ("tokyo-metro", "2号線日比谷線"): "#B5B5AC",
    ("tokyo-metro", "5号線東西線"): "#009BBF",
    ("tokyo-metro", "9号線千代田線"): "#00BB85",
    ("tokyo-metro", "8号線有楽町線"): "#C1A470",
    ("tokyo-metro", "11号線半蔵門線"): "#8F76D6",
    ("tokyo-metro", "7号線南北線"): "#00AC9B",
    ("tokyo-metro", "13号線副都心線"): "#9C5E31",
    ("toei", "1号線浅草線"): "#E85298",
    ("toei", "6号線三田線"): "#0079C2",
    ("toei", "10号線新宿線"): "#6CBB5A",
    ("toei", "12号線大江戸線"): "#B6007A",
    ("toei", "荒川線"): "#EA609E",
    ("toei", "日暮里・舎人線"): "#FF69B4",
    ("osaka-metro", "1号線(御堂筋線)"): "#E5171F",
    ("osaka-metro", "2号線(谷町線)"): "#522886",
    ("osaka-metro", "3号線(四つ橋線)"): "#0078BA",
    ("osaka-metro", "4号線(中央線)"): "#019A66",
    ("osaka-metro", "5号線(千日前線)"): "#E44D93",
    ("osaka-metro", "6号線(堺筋線)"): "#814721",
    ("osaka-metro", "7号線(長堀鶴見緑地線)"): "#A9CC51",
    ("osaka-metro", "8号線(今里筋線)"): "#EE7B1A",
    ("osaka-metro", "南港ポートタウン線"): "#00A0DE",
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while chunk := f.read(1 << 20):
            h.update(chunk)
    return h.hexdigest()


def clean_op(op: str, line: str) -> tuple[str, str]:
    op = re.sub(r"[\s\u3000]+", " ", op).strip()
    line = re.sub(r"[\s\u3000]+", " ", line).strip()
    # MLIT N02-25 swapped N02_003 and N02_004 on one Echizen Railway Mikuni-Awara Line segment.
    if op == "三国芦原線" and line == "えちぜん鉄道":
        return "えちぜん鉄道", "三国芦原線"
    return op, line


def slugify(text: str) -> str:
    out = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    if out:
        return out
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:8]


def jp_to_zh(text: str) -> tuple[str, str]:
    zh = T2S.convert(text)
    zh = zh.replace("駅", "站").replace("線", "线").replace("鐵道", "铁道").replace("電鉄", "电铁").replace("電鐵", "电铁")
    zht = S2HK.convert(zh)
    # Guard against OpenCC over-converting Japanese place characters
    for src, fix in [("曲", "麴"), ("卷", "捲"), ("松", "鬆"), ("谷", "穀"), ("台", "檯")]:
        if src in text and fix in zht:
            zht = zht.replace(fix, src)
    return zh, zht


def classify_mode(op: str, line: str, n02_type: str, n02_class: str) -> str:
    if n02_class == "1":
        return "shinkansen"
    if n02_type == "13":
        return "funicular"
    if n02_type == "25":
        return "maglev"
    if n02_type in ("14", "15", "22", "23"):
        return "monorail"
    if op == "大阪市高速電気軌道":
        return "agt" if "ポートタウン" in line else "subway"
    if op == "札幌市":
        return "subway"
    if op == "東京都":
        if "荒川" in line:
            return "tram"
        if "舎人" in line:
            return "agt"
        return "subway"
    if op in SUBWAY_OPERATORS:
        return "subway"
    if n02_type in ("16", "24"):
        return "agt"
    if n02_type == "21":
        # Kita-Osaka Kyuko has a short Track-Act section but operates heavy metro service.
        if op == "北大阪急行電鉄":
            return "subway"
        return "tram"
    return "rail"


def fallback_operator(op: str, modes: set[str], n02_classes: set[str]) -> tuple[str, str, str, str, str, str, str, str, str]:
    zh, zht = jp_to_zh(op)
    oid = "jp-op-" + hashlib.sha1(op.encode("utf-8")).hexdigest()[:8]
    if modes == {"funicular"}:
        cls, color = "funicular", "#7A4B2A"
    elif modes <= {"monorail", "agt", "maglev"}:
        cls, color = "monorail", "#0072BC"
    elif modes == {"tram"}:
        cls, color = "tram", "#D97706"
    elif "3" in n02_classes:
        cls, color = "subway", "#00854A"
    elif "5" in n02_classes:
        cls, color = "third-sector", "#007799"
    else:
        cls, color = "regional-private", "#5C6B73"
    return oid, op, zh, zht, cls, color, "", "", "topology"


def centroid(geom: dict) -> tuple[float, float]:
    gtype = geom["type"]
    coords = geom["coordinates"]
    if gtype == "Point":
        return float(coords[0]), float(coords[1])
    if gtype == "LineString":
        return sum(c[0] for c in coords) / len(coords), sum(c[1] for c in coords) / len(coords)
    if gtype == "MultiLineString":
        pts = [c for line in coords for c in line]
        return sum(c[0] for c in pts) / len(pts), sum(c[1] for c in pts) / len(pts)
    raise ValueError(f"Unexpected geometry type: {gtype}")


def dist_m(a: tuple[float, float], b: tuple[float, float]) -> float:
    return 111195.0 * math.hypot((a[0] - b[0]) * math.cos(math.radians((a[1] + b[1]) / 2.0)), a[1] - b[1])


def poly_length_km(geom: dict) -> float:
    lines = [geom["coordinates"]] if geom["type"] == "LineString" else geom["coordinates"]
    total = 0.0
    for pts in lines:
        for i in range(1, len(pts)):
            total += dist_m((pts[i - 1][0], pts[i - 1][1]), (pts[i][0], pts[i][1]))
    return total / 1000.0


def norm_ja(text: str | None) -> str:
    if not text:
        return ""
    s = text.strip()
    for suf in ("駅", "停留場", "停留所", "電停"):
        if s.endswith(suf) and len(s) > len(suf):
            s = s[: -len(suf)]
    s = re.sub(r"[\s\u3000・]", "", s)
    s = s.replace("ヶ", "ケ").replace("ヵ", "カ").replace("ノ", "の").replace("（", "(").replace("）", ")")
    return s


def order_stations_on_sections(
    station_positions: list[tuple[str, tuple[float, float]]],
    section_geoms: list[dict],
) -> list[str]:
    if len(station_positions) <= 2:
        return [s[0] for s in station_positions]
    # Build rounded-vertex graph from N02 RailroadSection polylines (1e-4 deg ~ 10m tolerance)
    def key(pt: tuple[float, float]) -> tuple[int, int]:
        return (round(pt[0] * 10000), round(pt[1] * 10000))

    adj: dict[tuple[int, int], list[tuple[tuple[int, int], float]]] = collections.defaultdict(list)
    all_nodes: dict[tuple[int, int], tuple[float, float]] = {}
    for geom in section_geoms:
        lines = [geom["coordinates"]] if geom["type"] == "LineString" else geom["coordinates"]
        for pts in lines:
            for i in range(len(pts)):
                p = (float(pts[i][0]), float(pts[i][1]))
                k = key(p)
                all_nodes[k] = p
                if i > 0:
                    prev = (float(pts[i - 1][0]), float(pts[i - 1][1]))
                    pk = key(prev)
                    if pk != k:
                        d = dist_m(prev, p)
                        adj[pk].append((k, d))
                        adj[k].append((pk, d))

    # Snap each station to nearest graph node
    node_list = list(all_nodes.items())
    snapped: dict[str, tuple[int, int]] = {}
    for sid, pos in station_positions:
        best_k = min(node_list, key=lambda item: dist_m(pos, item[1]))[0]
        snapped[sid] = best_k

    # Pick deterministic start: lowest degree endpoint nearest north/east terminus, else northernmost station
    endpoints = [k for k, nbrs in adj.items() if len(nbrs) == 1]
    if endpoints:
        start_node = max(endpoints, key=lambda k: (all_nodes[k][1], all_nodes[k][0]))
    else:
        start_sid = max(station_positions, key=lambda s: (s[1][1], s[1][0]))[0]
        start_node = snapped[start_sid]

    # Dijkstra from start_node over the polyline graph
    import heapq

    dist_map: dict[tuple[int, int], float] = {start_node: 0.0}
    pq: list[tuple[float, tuple[int, int]]] = [(0.0, start_node)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist_map.get(u, float("inf")):
            continue
        for v, w in adj[u]:
            nd = d + w
            if nd < dist_map.get(v, float("inf")):
                dist_map[v] = nd
                heapq.heappush(pq, (nd, v))

    # Order reachable stations by graph distance, append any disconnected component ordered by latitude/longitude
    reachable = []
    unreachable = []
    for sid, pos in station_positions:
        d = dist_map.get(snapped[sid])
        if d is not None:
            reachable.append((d, sid))
        else:
            unreachable.append((-pos[1], -pos[0], sid))
    reachable.sort()
    unreachable.sort()
    return [sid for _, sid in reachable] + [sid for _, _, sid in unreachable]


def load_prefectures():
    areas = json.loads((ROOT / "web/public/areas/jp.json").read_text("utf-8"))
    polys = []
    ids = []
    for f in areas["features"]:
        if f["properties"].get("level") == "region":
            polys.append(shape(f["geometry"]))
            ids.append(f["properties"]["id"])
    return polys, ids, STRtree(polys)


def load_cities():
    raw = json.loads((ROOT / "data/cities/jp.json").read_text("utf-8"))
    out = []
    for key, v in raw.items():
        pop = v.get("population", 0) or 0
        reach_km = min(25.0, max(5.0, 8.0 * math.sqrt(pop / 1e6)))
        out.append(("jp-" + key, (v["position"][0], v["position"][1]), reach_km))
    return out


def nearest_city(cities: list, pos: tuple[float, float]) -> str | None:
    best = None
    for cid, cpos, reach_km in cities:
        if abs(cpos[1] - pos[1]) > 0.3:
            continue
        km = dist_m(cpos, pos) / 1000.0
        if km <= reach_km and (best is None or km < best[0]):
            best = (km, cid)
    return best[1] if best else None


def load_atlas_jp_stations():
    manual = json.loads((ROOT / "data/stations/jp.json").read_text("utf-8"))
    gen = json.loads((ROOT / "data/generated/stations/jp.json").read_text("utf-8"))
    manual_wd = {v["wikidata"]: "jp-" + k for k, v in manual.items() if v.get("wikidata")}
    items = []
    for k, v in manual.items():
        items.append(("jp-" + k, v, True))
    for k, v in gen.items():
        if not v.get("names"):
            continue
        if k.upper() in manual_wd:
            continue
        items.append(("jp-" + k, v, False))
    return items


def build(input_dir: Path, version: str, folder: Path) -> None:
    n02_zip = input_dir / "N02-25_GML.zip"
    s12_zip = input_dir / "S12-25_GML.zip"
    if not n02_zip.exists() or not s12_zip.exists():
        raise SystemExit(f"Missing N02-25_GML.zip or S12-25_GML.zip in {input_dir}")

    n02_sha = sha256_file(n02_zip)
    s12_sha = sha256_file(s12_zip)

    with zipfile.ZipFile(n02_zip) as z1:
        n02_stations_raw = json.loads(z1.read("N02-25_GML/UTF-8/N02-25_Station.geojson"))["features"]
        n02_sections_raw = json.loads(z1.read("N02-25_GML/UTF-8/N02-25_RailroadSection.geojson"))["features"]
    with zipfile.ZipFile(s12_zip) as z2:
        s12_raw = json.loads(z2.read("S12-25_GML/UTF-8/S12-25_NumberOfPassengers.geojson"))["features"]

    # 1. Index S12-25 ridership by N02_005c (only dup=1 primary rows hold operator-station totals; fallback to max>0)
    s12_primary: dict[str, tuple[int, int]] = {}
    s12_fallback: dict[str, tuple[int, int]] = {}
    year_cols = [
        (61, 2024), (57, 2023), (53, 2022), (49, 2021), (45, 2020), (41, 2019),
        (37, 2018), (33, 2017), (29, 2016), (25, 2015), (21, 2014), (17, 2013), (13, 2012), (9, 2011),
    ]
    for f in s12_raw:
        p = f["properties"]
        code = p.get("S12_001c")
        if not code:
            continue
        for idx, yr in year_cols:
            val = p.get(f"S12_{idx:03d}")
            has = p.get(f"S12_{idx - 2:03d}")
            dup = p.get(f"S12_{idx - 3:03d}")
            if val is not None and val > 0 and has in (1, 2):
                if dup == 1:
                    prev = s12_primary.get(code)
                    if prev is None or yr > prev[1] or (yr == prev[1] and val > prev[0]):
                        s12_primary[code] = (int(val), yr)
                else:
                    prev = s12_fallback.get(code)
                    if prev is None or yr > prev[1] or (yr == prev[1] and val > prev[0]):
                        s12_fallback[code] = (int(val), yr)
                break

    # 2. Aggregate N02 sections by (operator, line)
    op_modes: dict[str, set[str]] = collections.defaultdict(set)
    op_classes: dict[str, set[str]] = collections.defaultdict(set)
    line_sections: dict[tuple[str, str], list[dict]] = collections.defaultdict(list)
    line_meta: dict[tuple[str, str], tuple[str, str, str]] = {}

    for f in n02_sections_raw:
        p = f["properties"]
        op, line = clean_op(p["N02_004"], p["N02_003"])
        n02_type, n02_class = p["N02_001"], p["N02_002"]
        mode = classify_mode(op, line, n02_type, n02_class)
        op_modes[op].add(mode)
        op_classes[op].add(n02_class)
        line_sections[(op, line)].append(f["geometry"])
        # Prefer shinkansen / subway / rail over track-act secondary segments on mixed lines
        prev = line_meta.get((op, line))
        priority = {"shinkansen": 0, "subway": 1, "maglev": 2, "monorail": 3, "agt": 4, "funicular": 5, "rail": 6, "tram": 7}
        if prev is None or priority[mode] < priority[prev[0]]:
            line_meta[(op, line)] = (mode, n02_type, n02_class)

    # Also ensure every station's operator/line exists
    for f in n02_stations_raw:
        p = f["properties"]
        op, line = clean_op(p["N02_004"], p["N02_003"])
        n02_type, n02_class = p["N02_001"], p["N02_002"]
        mode = classify_mode(op, line, n02_type, n02_class)
        op_modes[op].add(mode)
        op_classes[op].add(n02_class)
        if (op, line) not in line_meta:
            line_meta[(op, line)] = (mode, n02_type, n02_class)

    # 3. Build Operator objects (176 real Japanese operators)
    op_by_ja: dict[str, dict] = {}
    used_op_ids: set[str] = set()
    for op_ja in sorted(op_modes.keys()):
        if op_ja in OPERATORS:
            meta = OPERATORS[op_ja]
            oid, en, zh, zht, cls, color, url, status_url, ev = (
                meta["id"],
                meta["name"],
                meta["zh"],
                meta["zhHant"],
                meta["class"],
                meta["color"],
                meta.get("url", ""),
                meta.get("statusUrl", ""),
                meta.get("evidence", "topology"),
            )
        else:
            oid, en, zh, zht, cls, color, url, status_url, ev = fallback_operator(op_ja, op_modes[op_ja], op_classes[op_ja])
        assert oid not in used_op_ids, f"Duplicate operator ID {oid}"
        used_op_ids.add(oid)
        entry = {
            "id": oid,
            "name": en,
            "zh": zh,
            "zhHant": zht,
            "local": op_ja,
            "class": cls,
            "modes": sorted(op_modes[op_ja]),
            "color": color,
            "prefectures": [],
            "evidence": ev,
            "lines": 0,
            "stations": 0,
        }
        if url:
            entry["url"] = url
        if status_url:
            entry["statusUrl"] = status_url
        op_by_ja[op_ja] = entry

    # 4. Build Statutory Lines (stable deterministic IDs)
    line_id_of: dict[tuple[str, str], str] = {}
    used_line_ids: set[str] = set()
    for op_ja, line_ja in sorted(line_meta.keys()):
        oid = op_by_ja[op_ja]["id"]
        if line_ja in LINE_EN:
            base_slug = slugify(LINE_EN[line_ja][0])
        else:
            base_slug = hashlib.sha1(line_ja.encode("utf-8")).hexdigest()[:8]
        lid = f"{oid}:{base_slug}"
        if lid in used_line_ids:
            lid = f"{oid}:{base_slug}-{hashlib.sha1(line_ja.encode('utf-8')).hexdigest()[:4]}"
        used_line_ids.add(lid)
        line_id_of[(op_ja, line_ja)] = lid

    # 5. Group N02 station records into operator-stations:
    # Same (operator, station_name) within 650 m merges (e.g. JR East Tokyo main + JR East Tokyo Keiyo),
    # while distinct operators at the same hub remain separate operator-station entities.
    raw_by_op_name: dict[tuple[str, str], list[dict]] = collections.defaultdict(list)
    for f in n02_stations_raw:
        p = f["properties"]
        op_ja, line_ja = clean_op(p["N02_004"], p["N02_003"])
        pos = centroid(f["geometry"])
        raw_by_op_name[(op_ja, p["N02_005"].strip())].append(
            {
                "op": op_ja,
                "line": line_ja,
                "name": p["N02_005"].strip(),
                "code": p["N02_005c"],
                "group": p["N02_005g"],
                "mode": classify_mode(op_ja, line_ja, p["N02_001"], p["N02_002"]),
                "pos": pos,
            }
        )

    op_station_clusters: list[list[dict]] = []
    for (_, _), recs in sorted(raw_by_op_name.items()):
        clusters: list[list[dict]] = []
        for r in recs:
            placed = False
            for c in clusters:
                # Merge if same N02_005g or within 650m for same operator+name
                if any(x["group"] == r["group"] or dist_m(x["pos"], r["pos"]) <= 650.0 for x in c):
                    c.append(r)
                    placed = True
                    break
            if not placed:
                clusters.append([r])
        op_station_clusters.extend(clusters)

    # 6. Prepare prefecture polygon index, cities, and existing Atlas jp stations
    pref_polys, pref_ids, pref_tree = load_prefectures()
    cities = load_cities()
    atlas_items = load_atlas_jp_stations()
    atlas_grid: dict[tuple[int, int], list[tuple[str, dict, bool, str]]] = collections.defaultdict(list)
    for aid, av, is_manual in atlas_items:
        lng, lat = av["position"]
        atlas_grid[(int(lng * 20), int(lat * 20))].append((aid, av, is_manual, norm_ja(av["names"].get("ja"))))

    def find_prefecture(pos: tuple[float, float]) -> str:
        pt = Point(pos[0], pos[1])
        hits = pref_tree.query(pt, predicate="intersects")
        if len(hits) > 0:
            return pref_ids[int(hits[0])]
        idx = pref_tree.nearest(pt)
        return pref_ids[int(idx)]

    # 7. Construct JpRailStation records and match Atlas directory IDs
    stations_out: list[dict] = []
    station_by_id: dict[str, dict] = {}
    line_station_pos: dict[tuple[str, str], dict[str, tuple[float, float]]] = collections.defaultdict(dict)
    group_to_stations: dict[str, list[str]] = collections.defaultdict(list)

    for cluster in op_station_clusters:
        op_ja = cluster[0]["op"]
        oid = op_by_ja[op_ja]["id"]
        st_ja = cluster[0]["name"]
        codes = sorted({r["code"] for r in cluster})
        groups = sorted({r["group"] for r in cluster})
        primary_group = groups[0]
        # Canonical deterministic station ID
        sid = f"jp-s-{oid}-{codes[0]}"
        pos = (
            round(sum(r["pos"][0] for r in cluster) / len(cluster), 5),
            round(sum(r["pos"][1] for r in cluster) / len(cluster), 5),
        )
        modes = sorted({r["mode"] for r in cluster})

        # Deduplicate line refs on this operator-station
        seen_lines: dict[str, dict] = {}
        for r in sorted(cluster, key=lambda x: (x["line"], x["code"])):
            lid = line_id_of[(r["op"], r["line"])]
            if lid not in seen_lines:
                seen_lines[lid] = {"line": lid, "operator": oid, "n02": r["code"]}
            line_station_pos[(r["op"], r["line"])][sid] = pos

        # Match existing Atlas jp directory station(s)
        nname = norm_ja(st_ja)
        gx, gy = int(pos[0] * 20), int(pos[1] * 20)
        cands = []
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for aid, av, is_manual, aname in atlas_grid[(gx + dx, gy + dy)]:
                    d = dist_m(pos, av["position"])
                    if d <= 900.0:
                        exact = aname == nname
                        partial = bool(nname and aname and (nname in aname or aname in nname))
                        if exact or partial or d <= 200.0:
                            # Prefer operator-specific match if present, then manual Shinkansen/Haneda, then exact name, then links
                            op_match = op_ja[:2] in av["names"].get("ja", "") or op_by_ja[op_ja]["name"].split()[0].lower() in av["names"].get("en", "").lower()
                            score = (
                                0 if (exact and op_match) else 1 if exact else 2 if (partial and op_match) else 3 if partial else 4,
                                0 if is_manual else 1,
                                round(d / 50.0),
                                -(av.get("links", 0)),
                            )
                            cands.append((score, d, aid, av, exact or partial))
        cands.sort(key=lambda x: x[0])

        directory_id = None
        directory_links: list[str] = []
        en_name = st_ja
        zh_name, zht_name = jp_to_zh(st_ja + "駅")
        if cands:
            _, _, best_id, best_v, name_ok = cands[0]
            directory_id = best_id
            # Pick clean English/Chinese names from the matched Wikidata/manual station when name matches
            if name_ok:
                names = best_v["names"]
                en_name = names.get("en") or st_ja
                if names.get("zh-Hans"):
                    zh_name, zht_name = names["zh-Hans"], names["zh-Hant"]
            # Collect additional matching Atlas directory IDs (e.g. operator-split Wikidata duplicates)
            for _, d, aid, _, n_ok in cands[1:]:
                if n_ok and d <= 450.0 and aid != directory_id:
                    directory_links.append(aid)

        # Ridership from S12-25 (prefer dup=1 primary across this operator-station's N02 codes)
        ridership = None
        ridership_year = None
        best_r = None
        for c in codes:
            if c in s12_primary:
                cand = s12_primary[c]
                if best_r is None or cand[1] > best_r[1] or (cand[1] == best_r[1] and cand[0] > best_r[0]):
                    best_r = cand
        if best_r is None:
            for c in codes:
                if c in s12_fallback:
                    cand = s12_fallback[c]
                    if best_r is None or cand[1] > best_r[1] or (cand[1] == best_r[1] and cand[0] > best_r[0]):
                        best_r = cand
        if best_r is not None:
            ridership, ridership_year = best_r

        pref = find_prefecture(pos)
        city = nearest_city(cities, pos)

        rec: dict = {
            "id": sid,
            "operator": oid,
            "name": en_name,
            "zh": zh_name,
            "zhHant": zht_name,
            "local": st_ja if st_ja.endswith(("駅", "停留場")) else st_ja + "駅",
            "n02Group": primary_group,
            "n02Codes": codes,
            "prefecture": pref,
            "position": [pos[0], pos[1]],
            "modes": modes,
            "lines": list(seen_lines.values()),
        }
        if city:
            rec["city"] = city
        if ridership is not None:
            rec["ridership"] = ridership
            rec["ridershipYear"] = ridership_year
        if directory_id:
            rec["directoryId"] = directory_id
        if directory_links:
            rec["directoryLinks"] = sorted(set(directory_links))

        stations_out.append(rec)
        station_by_id[sid] = rec
        for g in groups:
            group_to_stations[g].append(sid)

    # 8. Build Transfer Hubs (curated cross-name mega-hubs first, then remaining multi-operator N02_005g groups)
    hubs_out: list[dict] = []
    assigned_hub: dict[str, str] = {}

    for hid, en, zh, zht, loc, cx, cy, rad, names_set, excl_ops, note in CURATED_HUBS:
        members = []
        for s in stations_out:
            if s["id"] in assigned_hub:
                continue
            raw_name = s["local"][:-1] if s["local"].endswith("駅") else s["local"]
            op_ja = next(k for k, v in op_by_ja.items() if v["id"] == s["operator"])
            if op_ja in excl_ops:
                continue
            if raw_name in names_set and dist_m((cx, cy), (s["position"][0], s["position"][1])) <= rad:
                members.append(s)
        if len(members) >= 2:
            members.sort(key=lambda x: (-(x.get("ridership") or 0), x["id"]))
            h_ops = sorted({m["operator"] for m in members})
            h_pos = [
                round(sum(m["position"][0] for m in members) / len(members), 5),
                round(sum(m["position"][1] for m in members) / len(members), 5),
            ]
            h_rid = sum(m.get("ridership") or 0 for m in members) or None
            hub = {
                "id": hid,
                "name": en,
                "zh": zh,
                "zhHant": zht,
                "local": loc,
                "prefecture": members[0]["prefecture"],
                "position": h_pos,
                "stations": [m["id"] for m in members],
                "operators": h_ops,
                "crossName": True,
                "note": note,
            }
            if h_rid:
                hub["ridership"] = h_rid
            hubs_out.append(hub)
            for m in members:
                assigned_hub[m["id"]] = hid
                m["hub"] = hid

    # Remaining multi-operator N02_005g groups
    for gcode, sids in sorted(group_to_stations.items()):
        uniq = sorted({sid for sid in sids if sid not in assigned_hub})
        if len(uniq) < 2:
            continue
        members = [station_by_id[sid] for sid in uniq]
        h_ops = sorted({m["operator"] for m in members})
        if len(h_ops) < 2:
            continue
        members.sort(key=lambda x: (-(x.get("ridership") or 0), x["id"]))
        lead = members[0]
        hid = f"jp-hub-{gcode}"
        h_rid = sum(m.get("ridership") or 0 for m in members) or None
        hub = {
            "id": hid,
            "name": lead["name"],
            "zh": lead["zh"],
            "zhHant": lead["zhHant"],
            "local": lead["local"],
            "prefecture": lead["prefecture"],
            "position": [
                round(sum(m["position"][0] for m in members) / len(members), 5),
                round(sum(m["position"][1] for m in members) / len(members), 5),
            ],
            "stations": [m["id"] for m in members],
            "operators": h_ops,
        }
        if h_rid:
            hub["ridership"] = h_rid
        hubs_out.append(hub)
        for m in members:
            assigned_hub[m["id"]] = hid
            m["hub"] = hid

    hubs_out.sort(key=lambda h: (-(h.get("ridership") or 0), h["id"]))

    # 9. Build Statutory Line objects with ordered stations and accurate lengthKm
    lines_out: list[dict] = []
    for (op_ja, line_ja), (mode, n02_type, n02_class) in sorted(line_meta.items()):
        oid = op_by_ja[op_ja]["id"]
        lid = line_id_of[(op_ja, line_ja)]
        secs = line_sections.get((op_ja, line_ja), [])
        length_km = round(sum(poly_length_km(g) for g in secs), 1)
        st_pos_list = list(line_station_pos.get((op_ja, line_ja), {}).items())
        ordered = order_stations_on_sections(st_pos_list, secs)
        if line_ja in LINE_EN:
            en, zh, zht = LINE_EN[line_ja]
        else:
            zh, zht = jp_to_zh(line_ja)
            en = f"{op_by_ja[op_ja]['name']} {line_ja}"
        color = LINE_COLORS.get((oid, line_ja), op_by_ja[op_ja]["color"])
        lines_out.append(
            {
                "id": lid,
                "operator": oid,
                "name": en,
                "zh": zh,
                "zhHant": zht,
                "local": line_ja,
                "mode": mode,
                "n02Type": n02_type,
                "n02Class": n02_class,
                "color": color,
                "lengthKm": length_km,
                "stations": ordered,
            }
        )

    # 10. Populate operator summary counts and prefectures
    op_prefs: dict[str, set[str]] = collections.defaultdict(set)
    op_st_cnt: dict[str, int] = collections.Counter()
    op_ln_cnt: dict[str, int] = collections.Counter()
    for s in stations_out:
        op_prefs[s["operator"]].add(s["prefecture"])
        op_st_cnt[s["operator"]] += 1
    for ln in lines_out:
        op_ln_cnt[ln["operator"]] += 1

    operators_out = sorted(op_by_ja.values(), key=lambda o: (-op_st_cnt[o["id"]], o["id"]))
    for o in operators_out:
        o["prefectures"] = sorted(op_prefs[o["id"]])
        o["lines"] = op_ln_cnt[o["id"]]
        o["stations"] = op_st_cnt[o["id"]]

    # Sort stations deterministically by ridership desc then id
    stations_out.sort(key=lambda s: (-(s.get("ridership") or 0), s["id"]))

    directory = {
        "version": version,
        "timezone": "Asia/Tokyo",
        "sources": [
            {
                "name": "MLIT National Land Numerical Information Railway Data",
                "edition": "N02-25",
                "sha256": n02_sha,
                "license": "Government of Japan Standard Terms of Use 2.0 (CC BY 4.0 compatible)",
            },
            {
                "name": "MLIT National Land Numerical Information Station Ridership",
                "edition": "S12-25",
                "sha256": s12_sha,
                "license": "Government of Japan Standard Terms of Use 2.0 (CC BY 4.0 compatible)",
            },
        ],
        "operators": operators_out,
        "lines": lines_out,
        "stations": stations_out,
        "hubs": hubs_out,
    }

    folder.mkdir(parents=True, exist_ok=True)
    out_file = folder / "directory.json.gz"
    raw = json.dumps(directory, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    out_file.write_bytes(gzip.compress(raw, compresslevel=9, mtime=0))

    matched = sum(1 for s in stations_out if s.get("directoryId"))
    with_rid = sum(1 for s in stations_out if s.get("ridership"))
    print(
        f"Wrote {out_file} ({out_file.stat().st_size / 1024:.1f} KiB gz, {len(raw) / 1024:.1f} KiB raw): "
        f"{len(operators_out)} operators, {len(lines_out)} statutory lines, {len(stations_out)} operator-stations, "
        f"{len(hubs_out)} hubs, {matched} linked to Atlas directory, {with_rid} with S12 ridership."
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="folder with N02-25_GML.zip and S12-25_GML.zip")
    parser.add_argument("version", nargs="?", default="2026-03-06")
    parser.add_argument("--folder", type=Path, default=ROOT / ".cache/transport/jp-rail")
    args = parser.parse_args()
    build(args.source, args.version, args.folder)
