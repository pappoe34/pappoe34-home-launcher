# WJP E Books and Audiobooks

Static web app for free audiobooks and ebooks. No account, tracking or server code.

- **Audiobooks:** LibriVox recordings, streamed or downloaded from the Internet Archive.
- **Free ebooks:** Project Gutenberg classics as EPUB, readable in the app and offline
  once opened. `_redirects` fetches the text through Netlify. The catalog is bundled in
  `catalog.js`; run `python3 build_catalog.py` to refresh it. Use Send to Kindle to read them on a Kindle.
- **Loans:** Open Library search, with links to read, borrow, or look in Libby.
- **Categories and Top rated** use Gutenberg shelves, Open Library reader ratings and Internet Archive
  listener reviews. Your own star ratings are private.
- **My shelf**, ratings and listening position are stored only in your browser. Use Back up shelf and
  Restore shelf to keep a copy or move to another device.

Host this folder on Netlify. Opening `index.html` directly also works, but without the built-in reader.
Borrowing modern books needs a free Internet Archive account or a library card (Libby).

## Read along

`sync.js` lines up a LibriVox narrator's pauses with the punctuation of the Gutenberg text, so the
sentence being read can be highlighted. It runs on the device and keeps its results there. Ebooks
without a recording can use the device's own voice.

Recordings with no matching ebook get a transcript instead. `hear.js` runs the Moonshine tiny speech
model (MIT, 28 MB, fetched once from Hugging Face at a fixed revision and checked by hash) with ONNX
Runtime Web (the `ort*` files, MIT). Nothing is sent anywhere, and finished transcripts stay on the
device. English only.
