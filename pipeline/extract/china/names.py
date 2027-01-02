"""English names for railway lines that OpenStreetMap names in Chinese only."""

import re
import unicodedata

from pypinyin import lazy_pinyin
from unidecode import unidecode

HAN = re.compile(r"[\u3400-\u9fff\U00020000-\U0003ffff]")
ENDINGS = [
    ("高速铁路", "High-Speed Railway"),
    ("高速线", "High-Speed Railway"),
    ("高铁", "High-Speed Railway"),
    ("客运专线", "High-Speed Railway"),
    ("客专线", "High-Speed Railway"),
    ("城际铁路", "Intercity Railway"),
    ("城际线", "Intercity Railway"),
    ("市域铁路", "Suburban Railway"),
    ("铁路专用线", "Industrial Railway"),
    ("专用铁路", "Industrial Railway"),
    ("专用线", "Industrial Railway"),
    ("联络线", "Link"),
    ("疏解线", "Flyover Link"),
    ("走行线", "Depot Line"),
    ("直通线", "Through Line"),
    ("绕行线", "Bypass"),
    ("引入线", "Approach Line"),
    ("附属线", "Ancillary Line"),
    ("发车线", "Departure Line"),
    ("到达线", "Arrival Line"),
    ("环发线", "Loop Departure Line"),
    ("环到线", "Loop Arrival Line"),
    ("牵出线", "Shunting Line"),
    ("货运线", "Freight Line"),
    ("支线", "Branch"),
    ("环线", "Loop Line"),
    ("快线", "Express Line"),
    ("货线", "Freight Line"),
    ("旧线", "Former Line"),
    ("老线", "Former Line"),
    ("正线", "Main Line"),
    ("便线", "Temporary Line"),
    ("上联线", "Up Link"),
    ("下联线", "Down Link"),
    ("线路所", "Junction"),
    ("铁路线", "Railway"),
    ("铁路", "Railway"),
    ("线", "Line"),
]
WORDS = [("上行", "Up"), ("下行", "Down"), ("动车", "EMU"), ("客车", "Passenger"), ("货车", "Freight"), ("联络", "Link")]


def spell(text):
    """One word as China Railway signs write it, 西安北 as Xi'anbei."""
    word = ""
    for part in lazy_pinyin(text):
        word += ("'" if word and part[0] in "aeo" else "") + part
    return word[:1].upper() + word[1:]


def one(text):
    ending = next(((zh, en) for zh, en in ENDINGS if text.endswith(zh)), ("", ""))
    text = text[: len(text) - len(ending[0])]
    numbered = re.search(r"(?:联络|走行|疏解)([0-9A-ZⅠ-Ⅻ]+)$", text)
    if numbered and ending[1] == "Line":
        kind = {"联络": "Link", "走行": "Depot Line", "疏解": "Flyover Link"}[numbered[0][:2]]
        return " ".join(filter(None, [one(text[: numbered.start()]), kind, numbered[1]]))
    parts = re.split("(" + "|".join(zh for zh, _ in WORDS) + "|[0-9A-Za-zⅠ-Ⅻ]+|[^\u3400-\u9fff]+)", text)
    known = dict(WORDS)
    words = [known.get(part) or (spell(part) if HAN.search(part) else part.strip()) for part in parts if part.strip()]
    return " ".join([*words, *([ending[1]] if ending[1] else [])])


def latin(text):
    return all("LATIN" in unicodedata.name(letter, "") for letter in text if letter.isalpha())


def chinese(zh, name):
    """The Chinese part of a label, or the English name where a line across the border has none."""
    return re.sub(r"[\uac00-\ud7af]+", "", zh).strip() if HAN.search(zh) else name


def english(zh, name=None):
    if name and latin(name):
        return name
    if not HAN.search(zh):
        return unidecode(name or zh).strip()
    text = unicodedata.normalize("NFKC", chinese(zh, name))
    text = " / ".join(one(part.strip()) for part in text.split(";") if part.strip())
    return re.sub(r"\s+", " ", text).replace("( ", "(").replace(" )", ")").strip()
