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
Export .xlsx / CSV (built in the browser)         4. retry x3, never drop a card; validate; return JSON
```

* **One cropped card = one API call.** Text is only ever read from a single cropped card. The one
  exception is the optional card locator below, which sees a reduced page copy but reads no text.
* The model transcribes exactly as printed (no translation, no cleanup), leaves absent fields empty,
  and flags uncertain readings in **Notes**. Output is constrained to a fixed JSON schema.
* QR codes are decoded by a dedicated library, never by the vision model, and never fetched.
* A card that fails after 3 retries still gets a row: `EXTRACTION FAILED: <reason>`.
  A page with no detectable cards gets a row: `NO CARDS DETECTED`. A page that fails to upload or
  process gets `PAGE FAILED: <reason>`.
* Validation adds `CHECK: ...` notes: email without `@`, phone/fax containing letters, too few/many
  digits, unreadable `?` characters, malformed websites, rows with no name/company.
* After reading, values are tidied deterministically (nothing is invented or dropped): a company or title
  that wrapped over two lines is joined, an `Add:` / `Address:` label is removed from the address, and a
  Philippine or Taiwanese mobile number (`+63 9xx`, `09xx`, `+886 9xx`) that was printed as a phone is
  filed under Mobile.
* The page header lists **cards detected per page**, with warnings when content on a page was not
  matched to a card (a card may have been missed or merged). Compare it with your physical stack.

## Credit, cost and re-running pages

* **No credit / bad key / unknown model stops the run at once.** The page says so (with where to fix it),
  no further pages are sent, and your results so far stay in the table. A page that merely fails
  (timeout, server error) is shown as `PAGE FAILED` and the run carries on.
* **Failed pages are not re-sent automatically.** After a timeout the cards on a page may already have
  been billed, so an automatic retry could pay twice. Run them again yourself.
* **Re-run only some pages:** type them in the **Pages** box (`7-8`, `1,3,5-6`, `4-`; empty = all) and tick
  **Add to the results below** to keep the table and replace/add just those pages. After a stop the box is
  filled in with the pages that were not processed and the tick is set, so after fixing the cause you only
  press **Extract cards** again.
* A line under the table shows the **Claude API calls and tokens** used so far. The cost itself is in the
  Anthropic Console under *Usage*.
* Card reading defaults to Sonnet at low effort to keep the cost per card low (see the variables below).

## When cards touch: the AI card locator (fallback)

White cards packed edge to edge on white paper have no visible borders, so OpenCV cannot separate
them (on a real 8-page sheet of ~10 cards per page it found about 9 cards in total). When OpenCV finds
no cards or is unsure, the page is handled by a **card locator**:

1. Claude gets a **reduced copy** of that page (max 1568 px, JPEG) and is asked **only** for the box
   around each card. It transcribes nothing.
2. Every card is cropped from the original 300 DPI render and read by its **own one-card call**, exactly
   as for OpenCV crops (same prompt, QR decoding, retries and validation).
3. The locator replaces OpenCV only if it finds **more** cards. The page header says
   "Claude located N card(s)", so compare N with your physical page.

It is **on by default** and used only on pages where OpenCV failed (it is the only case where a whole
page is shown to Claude). Untick *If card borders can't be found, let Claude locate the cards* before
extracting to skip it for a run, or block it for everyone with `CARD_LOCATOR=off`. With it off, such
pages show `NO CARDS DETECTED`.
The reduced page copy is the only time more than one card is visible to Claude at once; if your
policy forbids that, turn it off and scan cards on a **black sheet with ~5 mm gaps** instead (OpenCV
handles that reliably).

Not verified: box accuracy depends on the model. The padded boxes can include a sliver of a neighbour
or clip an edge; always spot-check pages that used the locator.

## Export format

**Export Excel (.xlsx)** reproduces the layout of the earlier `business_cards_1.1.xlsx` export:

`Source File, Name, Title, Company, Address, Email, Mobile, Phone, Fax, Website, Notes` (columns A-K, same
names and order), plus **`QR Code / Link` as column L** (at the end so A-K stay where they were).

* `Source File` is `<file>::page<N> [row<R>-col<C>]`, e.g. `scanned_pdf.pdf::page1 [row2-col1]`
  (row/col = position of the card on the page in reading order).
* Empty fields are truly blank cells; every value is text, so `+63...` and leading zeros survive.
* Address lines are joined with `, ` (as before); several emails/numbers on one card are joined with ` | `.
* Sheet `Sheet1`, bold header, frozen header row, filters on.

**Export CSV** has the same columns (UTF-8 with BOM). Tick *wrap phone numbers for Excel* only if you
will double-click the CSV open in Excel; leave it off for importing into Outlook or other tools.

### Export for Outlook (.csv)

One contact per row, using **Outlook's own column names** so the import wizard maps fields by itself:

`First Name, Last Name, Title, Suffix, Company, Job Title, E-mail Address, E-mail 2 Address,
E-mail 3 Address, Business Phone, Business Phone 2, Mobile Phone, Other Phone, Business Fax, Web Page,
Business Street, Notes, Categories`

* **Name** is split into first/last (also `Last, First`, titles like `Dr.`/`Engr.`, suffixes like `Jr.`,
  and particles like `de la Cruz`). This is a heuristic: **fix any wrong split in the table before exporting**.
  Chinese/Japanese/Korean names are kept whole in Last Name.
* Phones: `Phone` -> Business Phone (1st, 2nd), `Mobile` -> Mobile Phone (1st) and Other Phone (2nd; Outlook
  has no second mobile), `Fax` -> Business Fax. Anything that does not fit goes to **Notes**, never dropped.
* The whole address goes into Business Street (Outlook's street box accepts free text).
* **An email without `@` is not put in the email field** (it would become a live but wrong address). It is
  written to Notes as `Unverified email (no @, check card): ...`.
* `CHECK:` / `EXTRACTION FAILED` flags are not copied into Outlook. Rows with no contact details (failed
  or blank cards) are skipped, and the page tells you how many. Notes carry `QR code:` and `Source:`.
* Every contact gets the category **Business Cards**, so you can find or delete the whole batch at once.

In Outlook: *File > Open & Export > Import/Export > Import from another program or file > Comma Separated
Values > Contacts*, and choose the downloaded file. Try a file with 2-3 contacts first. Importing a
second time creates duplicates, so use the Business Cards category to clean up if needed.

The workbook is generated in the browser from the data already returned (no extra server call).
The card image and page/card numbers are shown in the table for checking, but are not exported.

## Deploy to Vercel

1. Import the repository in Vercel and set **Root Directory** to `card-extractor`
   (Framework Preset: *Other*). No build command is needed.
2. Add environment variables (Project Settings -> Environment Variables):

   | Name | Required | Purpose |
   |---|---|---|
   | `APP_PASSWORD` | yes | the shared password |
   | `ANTHROPIC_API_KEY` | yes | Claude API key |
   | `SESSION_SECRET` | no | signing secret for the session cookie (defaults to a key derived from `APP_PASSWORD`; changing either logs everyone out) |
   | `CLAUDE_MODEL` | no | model that reads each card, default `claude-sonnet-5-5` (use `claude-opus-5-5` for hard handwriting or damaged cards, at several times the cost) |
   | `CLAUDE_EFFORT` | no | thinking depth for card reading, default `low` (`low`/`medium`/`high`/`xhigh`/`max`); `none` to omit. Higher = slower and more expensive |
   | `CLAUDE_LOCATOR_MODEL` | no | model for the card locator, default `claude-opus-5-5` (one small call per page, only when OpenCV fails) |
   | `CLAUDE_CONCURRENCY` | no | parallel card calls per page, default `8` |
   | `CARD_LOCATOR` | no | `off` blocks the AI card locator fallback for everyone (default: on; each run can untick it in the page) |
   | `CLAUDE_LOCATOR_EFFORT` | no | thinking depth for the locator call, default `medium` |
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

macOS / Linux (bash):

```bash
python3.12 -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
printf 'APP_PASSWORD=choose-one\nANTHROPIC_API_KEY=sk-ant-...\n' > .env.local
python dev.py            # http://localhost:3000
```

Windows (PowerShell). Run each line separately and make sure you are **inside the `card-extractor` folder**
(commands fail with "file not found" otherwise):

```powershell
git clone -b claude/affectionate-fermi-uyzmit https://github.com/renzcastillo99/workflow
cd workflow\card-extractor
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
Set-Content .env.local "APP_PASSWORD=choose-one`nANTHROPIC_API_KEY=sk-ant-..."
python dev.py            # then open http://localhost:3000
```

If PowerShell refuses to run `Activate.ps1`, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.
Python 3.12 is what the project is tested with and what Vercel uses; newer versions usually work too.

## Tests

```bash
node tests/outlook.test.cjs               # Outlook export (name splitting, column mapping)
node tests/pages.test.cjs                 # the "Pages" box (7-8, 1,3,5-6, 4-)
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
