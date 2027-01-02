"""Rebuild catalog.js: Project Gutenberg's catalog plus Open Library reader ratings.
Run: python3 build_catalog.py"""
import csv, gzip, io, json, re, time, unicodedata, urllib.parse, urllib.request
from pathlib import Path

PG = "https://www.gutenberg.org"
# Order matters: a book's category number is its bit in the mask, matching CATEGORIES in index.html.
# Each pattern is tested against the book's Gutenberg shelves and subjects.
CATEGORIES = [
    ("mystery", r"Category: Crime, Thrillers"),
    ("scifi", r"Category: Science-Fiction"),
    ("romance", r"Category: Romance"),
    ("adventure", r"Category: Adventure"),
    ("horror", r"Horror|Ghost stories|Gothic fiction"),
    ("historical", r"Category: Historical Novels"),
    ("children", r"Category: Children"),
    ("humor", r"Category: Humour"),
    ("stories", r"Category: Short Stories"),
    ("poetry", r"Category: Poetry"),
    ("plays", r"Category: Plays"),
    ("biography", r"Category: Biographies"),
    ("history", r"Category: History - "),
    ("philosophy", r"Category: Philosophy"),
    ("religion", r"Category: Religion|Category: Mythology"),
    ("business", r"Category: (?:Business|Economics)"),
    ("mind", r"Category: Psychiatry|Self-help|Conduct of life|Success"),
    ("science", r"Category: (?:Science - |Nature|Mathematics|Engineering)"),
    ("travel", r"Category: Travel"),
    ("food", r"Category: (?:Cooking|Nutrition|Health)"),
    ("spirit", r"Meditation|Spiritual life|Spirituality(?!;)|Mysticism|Buddhis|Buddha|Taois|Hinduism|Upanishads|Yoga|Sufi|Zen |Stoics|Contemplation"),
    ("energy", r"New Thought|Theosoph|Occult|Mental healing|Yoga|Breathing|Magnetism, Animal|Mental suggestion|Hermetic|Spiritualism|Reincarnation|Astral|Chakra|Aura|Anthroposophy|Rosicruc|Force and energy|Astrology|Clairvoy|Telepathy"),
    ("within", r"Gnostic|Mysticism|Inner Light|Apocryphal|Society of Friends -- Doctrin|God \(Christianity\) -- Love"),
]
MIN_VOTES = 3

def get(url):
    for wait in (2, 6, 0):
        try:
            with urllib.request.urlopen(url, timeout=60) as r:
                return r.read()
        except OSError:  # dropped connection, timeout or server error
            if not wait:
                raise
            time.sleep(wait)

def fold(s):
    return "".join(c for c in unicodedata.normalize("NFD", s) if not unicodedata.combining(c)).lower()

def open_library(q, sort, limit, page=1):
    p = urllib.parse.urlencode({"q": q, "sort": sort, "limit": limit, "page": page, "fields":
        "title,alternative_title,author_name,author_alternative_name,id_project_gutenberg,ratings_average,ratings_count"})
    return json.loads(get("https://openlibrary.org/search.json?" + p))["docs"]

csv.field_size_limit(10**7)
text = gzip.decompress(get(PG + "/cache/epub/feeds/pg_catalog.csv.gz")).decode("utf-8")
top = [int(i) for i in dict.fromkeys(re.findall(r'href="/ebooks/(\d+)"', get(PG + "/browse/scores/top").decode("utf-8")))]
books = {}
for r in csv.DictReader(io.StringIO(text)):
    if r["Type"] != "Text" or not r["Title"].strip():
        continue
    # "Shelley, Mary Wollstonecraft, 1797-1851; X [Editor]" -> main authors, no dates
    names = [a.strip() for a in r["Authors"].split(";") if a.strip()]
    names = [a for a in names if "[" not in a] or names
    author = "; ".join(re.sub(r",\s*(?:\d|active|-).*$", "", a) for a in names[:2])
    about = r["Bookshelves"] + "; " + r["Subjects"]
    mask = sum(1 << i for i, (_, rx) in enumerate(CATEGORIES) if re.search(rx, about))
    n = int(r["Text#"])
    books[n] = [n, " ".join(r["Title"].split()), author, "" if r["Language"] == "en" else r["Language"], mask]

surname = lambda b: fold(b[2].split(",")[0].split(";")[0]).strip()
short = lambda t: re.split(r"[;:,(]", re.sub(r"^(the|a|an) ", "", fold(t)))[0].strip()
by_surname = {}
for b in books.values():
    by_surname.setdefault(surname(b), []).append(b)

def titles(doc):
    return {short(t) for t in [doc["title"], *doc.get("alternative_title", [])]} - {""}

def editions(doc):
    """Gutenberg numbers for an Open Library work, dropping those whose author does not match."""
    people = fold(" ".join(doc.get("author_name", []) + doc.get("author_alternative_name", [])))
    out = []
    for i in dict.fromkeys(doc.get("id_project_gutenberg", [])):
        b = books.get(int(i)) if i.isdigit() else None
        if b and surname(b) and re.search(r"\b" + re.escape(surname(b)) + r"\b", people):
            out.append(b)
    # Add other Gutenberg editions by the same author under any title the work is known by.
    names = titles(doc)
    for s in {surname(b) for b in out}:
        out += [b for b in by_surname[s] if short(b[1]) in names and b not in out]
    return out

rated = {}
def rate(doc, found):
    votes = doc.get("ratings_count") or 0
    for b in found:
        if votes >= MIN_VOTES and votes > rated.get(b[0], (0, 0))[1]:
            rated[b[0]] = (round(doc["ratings_average"], 1), votes)

for doc in open_library(f"id_project_gutenberg:* AND ratings_count:[{MIN_VOTES} TO *]", "rating", 1000):
    rate(doc, editions(doc))
popular = [i for i in top if i in books]
for page in (1, 2, 3):
    for doc in open_library("id_project_gutenberg:*", "readinglog", 1000, page):
        found = editions(doc)
        if found and not any(b[0] in popular for b in found):
            popular.append(min(found, key=lambda b: (b[3] != "", b[0]))[0])
# Some well-known books are not linked to their Gutenberg number: look those up by name.
missing = [books[i] for i in popular[:len(top)] if i not in rated and surname(books[i])]
for n in range(0, len(missing), 12):
    batch = missing[n:n + 12]
    q = " OR ".join(f'((title:"{short(b[1])}" OR alternative_title:"{short(b[1])}") AND author:"{surname(b)}")' for b in batch).replace("\\", "")
    for doc in open_library(f"({q}) AND ratings_count:[{MIN_VOTES} TO *]", "rating", 100):
        people = fold(" ".join(doc.get("author_name", []) + doc.get("author_alternative_name", [])))
        rate(doc, [b for b in batch if short(b[1]) in titles(doc) and surname(b) in people])

for i, (score, votes) in rated.items():
    books[i] += [score, votes]
assert len(books) > 50000 and len(popular) > 500 and len(rated) > 200, (len(books), len(popular), len(rated))
data = json.dumps({"top": popular, "books": list(books.values())}, ensure_ascii=False, separators=(",", ":"))
Path(__file__).with_name("catalog.js").write_text("window.GUTENBERG=" + data.replace("</", "<\\/") + ";\n", encoding="utf-8")
print(len(books), "books,", len(popular), "ranked,", len(rated), "rated")
print({k: sum(1 for b in books.values() if b[4] >> i & 1) for i, (k, _) in enumerate(CATEGORIES)})
print("popular without rating:", [books[i][1][:30] for i in popular[:100] if i not in rated])
