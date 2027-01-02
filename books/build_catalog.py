"""Rebuild catalog.js from Project Gutenberg's official catalog. Run: python3 build_catalog.py"""
import csv, gzip, io, json, re, urllib.request
from pathlib import Path

BASE = "https://www.gutenberg.org"

def get(path):
    with urllib.request.urlopen(BASE + path, timeout=60) as r:
        return r.read()

csv.field_size_limit(10**7)
text = gzip.decompress(get("/cache/epub/feeds/pg_catalog.csv.gz")).decode("utf-8")
top = [int(i) for i in dict.fromkeys(re.findall(r'href="/ebooks/(\d+)"', get("/browse/scores/top").decode("utf-8")))]
books = []
for r in csv.DictReader(io.StringIO(text)):
    if r["Type"] != "Text" or not r["Title"].strip():
        continue
    # "Shelley, Mary Wollstonecraft, 1797-1851; X [Editor]" -> main authors, no dates
    names = [a.strip() for a in r["Authors"].split(";") if a.strip()]
    names = [a for a in names if "[" not in a] or names
    author = "; ".join(re.sub(r",\s*(?:\d|active|-).*$", "", a) for a in names[:2])
    books.append([int(r["Text#"]), " ".join(r["Title"].split()), author, "" if r["Language"] == "en" else r["Language"]])
known = {b[0] for b in books}
top = [i for i in top if i in known]
assert len(books) > 50000 and len(top) > 50, (len(books), len(top))
data = json.dumps({"top": top, "books": books}, ensure_ascii=False, separators=(",", ":"))
Path(__file__).with_name("catalog.js").write_text("window.GUTENBERG=" + data.replace("</", "<\\/") + ";\n", encoding="utf-8")
print(len(books), "books,", len(top), "popular")
