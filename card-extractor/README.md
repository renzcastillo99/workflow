# Business Card Extractor

Internal tool: upload a scanned PDF of business cards, get a table, export a CSV. Shared-password
login, no database, nothing stored. Python serverless functions + one static HTML page, built for Vercel.

## How it works

```
Browser                                   Vercel Python function (api/extract.py), one call per page
-------                                   ----------------------------------------------------------
split PDF into 1-page PDFs (pdf-lib)  ->  1. render page at 300 DPI           (PyMuPDF)
send one page per request                 2. find + crop each card, deskew     (OpenCV)
show "Processing page 2 of 5..."          3. per card, in parallel:
                                             - decode QR codes                 (zxing-cpp)
table <- rows <---------------------------   - ONE Claude vision call per card (anthropic SDK)
Export CSV (built in the browser)         4. retry x3, never drop a card; validate; return JSON
```

* **One cropped card = one API call.** A whole page is never sent to the model.
* The model transcribes exactly as printed (no translation, no cleanup), leaves absent fields empty,
  and flags uncertain readings in **Notes**. Output is constrained to a fixed JSON schema.
* QR codes are decoded by a dedicated library, never by the vision model, and never fetched.
* A card that fails after 3 retries still gets a row: `EXTRACTION FAILED: <reason>`.
  A page with no detectable cards gets a row: `NO CARDS DETECTED`. A page that fails to upload or
  process gets `PAGE FAILED: <reason>`.
* Validation adds `CHECK: ...` notes: email without `@`, phone/fax containing letters, too few/many
  digits, unreadable `?` characters, malformed websites, rows with no name/company.
* The page header lists **cards detected per page**, with warnings when content on a page was not
  matched to a card (a card may have been missed or merged). Compare it with your physical stack.

CSV columns: `Source File, Name, Title, Company, Address, Email, Mobile, Phone, Fax, Website, QR Code / Link, Notes`
(UTF-8 with BOM so Excel shows Chinese/Japanese correctly). Page/card numbers and the card image are
shown in the table to help you check rows, but are not in the CSV.

## Deploy to Vercel

1. Import the repository in Vercel and set **Root Directory** to `card-extractor`
   (Framework Preset: *Other*). No build command is needed.
2. Add environment variables (Project Settings -> Environment Variables):

   | Name | Required | Purpose |
   |---|---|---|
   | `APP_PASSWORD` | yes | the shared password |
   | `ANTHROPIC_API_KEY` | yes | Claude API key |
   | `SESSION_SECRET` | no | signing secret for the session cookie (defaults to a key derived from `APP_PASSWORD`; changing either logs everyone out) |
   | `CLAUDE_MODEL` | no | default `claude-opus-5-5` |
   | `CLAUDE_EFFORT` | no | thinking depth, default `high` (`low`/`medium`/`high`/`xhigh`/`max`); `none` to omit |
   | `CLAUDE_CONCURRENCY` | no | parallel card calls per page, default `8` |
   | `FUNCTION_TIME_BUDGET` | no | seconds before remaining cards on a page fail loudly, default `270` (keep below `maxDuration`) |

3. Deploy. `vercel.json` sets `maxDuration` to 300 s for `api/extract.py` and uses Python 3.12
   (`.python-version`).

### Vercel limits this design is built around

* **4.5 MB request body**: the browser sends one page per request. A single scanned page larger
  than ~4.4 MB is rejected with a clear `PAGE FAILED` row (rescan at 300 DPI / compress the PDF).
  Oversized photos are shrunk in the browser automatically.
* **Function duration**: each request handles one page (about 10-40 s, mostly model time), so a long
  PDF is many short calls instead of one long one.
* **Bundle size**: Python deps are ~320 MB uncompressed (OpenCV dominates). Vercel documents a 500 MB
  limit for Python functions. `pymupdf` is pinned `<2` on purpose: 2.x pulls in `onnxruntime` and
  would break the limit.
* **Hobby plan** is for non-commercial use under Vercel's terms; check that it fits your usage.
* QR decoding uses `zxing-cpp` rather than `pyzbar`: pyzbar needs the native `libzbar` system
  library, which cannot be installed on Vercel's Python runtime.

## Run locally

```bash
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
printf 'APP_PASSWORD=choose-one\nANTHROPIC_API_KEY=sk-ant-...\n' > .env.local
python dev.py            # http://localhost:3000
```

## Tests

```bash
pytest tests                              # unit + pipeline tests (scripted fake model, synthetic scans)
PYTHON=$(which python) tests/e2e/run.sh   # real server + real browser against a fake Anthropic API
```

The e2e run needs Node and Playwright. The tests use synthetic scans, so they prove the plumbing,
detection logic and failure handling, **not** the model's reading accuracy on your real cards.
Before relying on it, run 10-20 real cards and compare the table with the originals.

## Tuning card detection

Detection is in `cardlib/detect.py` (area, aspect ratio and size thresholds at the top of the file).
It copes with cards on dark/grey/white backgrounds, tilted up to ~8 degrees, and gaps of about 5 mm
or more. Cards touching each other, or a gap under ~3 mm, may merge: the page is then flagged
rather than silently wrong. Leave a small gap between cards when scanning.
