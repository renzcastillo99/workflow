# BI Studio

A Power BI–style report builder that runs entirely in your browser. Import a CSV or Excel file, drag fields onto
visuals, write DAX-style measures, click a chart to cross-filter the page, and save the whole report (data included)
as one file. Nothing is uploaded anywhere.

```bash
cd bi-studio
npm install
npm run dev        # http://localhost:5173
npm test           # unit tests for the data/formula engine
npm run build      # type-check + production build into dist/
```

**Import a file and it designs the dashboard for you** — see [Auto-dashboard](#auto-dashboard-the-analyst) below.

It opens on a sample Philippine retail dataset (1,380 orders, 2023–2024) with a two-page dashboard so you can explore
before importing your own data.

## What it does

| Area | Features |
| --- | --- |
| **Data** | Import `.csv`, `.tsv`, `.xlsx` (first sheet that has data) and `.json` (array of objects), by button or by dropping a file on the window. Types are inferred (numbers incl. `₱1,200.50`, `12%`, `(500)`; dates incl. ISO, `13/02/2024`, `5 Mar 2024`, Excel dates; true/false). Blank markers (`N/A`, `-`, empty) become blanks. |
| **Data view** | Browse rows, profile a column (distinct / blank / min / max), rename, change type, delete. |
| **Visuals** | Column, bar, line, area, pie, donut, treemap, scatter/bubble, card (KPI), table (sortable, totals row), slicer (list, tiles or range), text box. |
| **Building** | Tick fields in the Data pane (goes to the sensible well, like Power BI) or drag them onto a well. Per-field aggregation (sum, average, min, max, median, count, distinct count), per-field number format, date grain (year / quarter / month / day), sort, top-N, data labels, stacking, colours. |
| **Interactivity** | Click a bar / slice / point / table row to cross-filter every other visual (click again or press `Esc` to clear). Slicers respond to other slicers but not to chart clicks, as in Power BI. Page-level and report-level filters. |
| **Model** | Measures and calculated columns with a live-preview formula editor (see below). |
| **Report** | Multiple pages, drag/resize grid, undo/redo (`Ctrl+Z` / `Ctrl+Y`), reading view, 5 colour themes, currency symbol (default ₱), per-visual CSV export, print / save as PDF (fits one A4 landscape sheet). |
| **Files** | `Save` downloads `<name>.bistudio.json` containing the report *and* its data; `Open` (or dropping it on the window) restores it. The working copy is also autosaved in the browser (IndexedDB + localStorage). |

## Auto-dashboard (the analyst)

After every import (and any time from **Auto-dashboard** in the top bar) the analyst reads the data and drafts three
dashboards. You pick the one you like; everything stays fully editable afterwards.

1. **It works out what each column means** — date, money, cost, quantity, unit price, rate, category, identifier —
   from names *and* values. `Order ID` is an identifier (not summed), `Unit Price` is averaged (not summed), `Discount %`
   is shown as a percentage, constant columns are ignored, and `Status`-style columns become slicers rather than the
   main breakdown.
2. **It writes the DAX measures** — `Total Revenue`, `Total Cost`, `Profit`, `Margin %`, `Orders`
   (`DISTINCTCOUNT` when ids repeat), `Customers`, `Avg Revenue per Order`, `Revenue Share %` (`CALCULATE … ALL()`).
   They appear in the Data pane and can be edited like any measure. Measures already in the report are reused, not duplicated.
3. **It writes the findings** — headline total, latest month vs the previous one, year over year, the dimension that
   drives the result (or "spread evenly" when nothing does), and where margin differs most. Partial months are never
   compared: only the first and last month of the data can be partial, and they count only if the data reaches the
   edge of the month.
4. **It offers three designs, previewed live** from your real data: *Executive overview* (one page, recommended),
   *Analyst deep-dive* (three pages: overview, drivers with treemap/scatter/quarterly mix, detail table) and
   *KPI scorecard* (dense, number-first).
5. **You can steer it** before choosing: the main number, the date column (or none), which columns to break down by,
   and the currency symbol. On a report that already has visuals you choose *add as new pages* (default) or *replace*.
   `Ctrl+Z` undoes a design in one step.

**What it is not.** This is a rule-based analyst, not a language model: it is fast, free, works offline and your data
never leaves the machine, but it only knows the patterns it was written for (sales / orders / subscriptions / tickets
style tables). It cannot answer free-form questions. The written findings are static text computed when the design is
applied; they do not update when you filter. Currency is not detected from the file — set the symbol in the dialog.
Data is analysed on a sample of up to 60,000 rows for column typing; findings use every row.

## Ask your data (free chat, no AI service)

Click **Ask** in the top bar and type a question in plain English. Everything runs in your browser: **no subscription, no API key, no tokens, and no network calls** (the E2E test asserts that no request leaves localhost while chatting).

It is **not an LLM**. It is a rule-based question answerer that sits on the same engine as the dashboards, so every number comes from your data and can be checked. It shows a *How I read this* line with every answer, and says so when it does not understand.

| You can ask | Example |
| --- | --- |
| Totals | "What is total revenue?", "How many orders in 2024?" |
| Breakdowns | "Revenue by region", "Profit by category and channel" |
| Rankings | "Top 5 customers by revenue", "Which region is weakest?" |
| Shares | "Share of revenue by category", "What share is Luzon?" |
| Trends | "Revenue trend by month", "Profit by quarter" |
| Comparisons | "Compare 2023 vs 2024", "Luzon vs Visayas", "2024 vs 2023 by region" |
| Explanations | "Why did revenue change last month?" (volume vs. value per order, and the categories that moved it) |
| Checks | "Anything unusual?", "What columns do I have?", "What regions are there?" |

Short follow-ups work ("and by channel?", "what about 2023?", "only Luzon", "all time" to reset the period). Typos and plurals are tolerated ("revnue by regoin"). Each answer can be placed on the dashboard with **Add to dashboard**: the chart, the measures it needs and its period/filters come along (a visual can carry its own filters, shown in the Filters pane).

Limits, on purpose:
- Dates are relative to **your data's latest date**, never today's calendar: "last month" is the latest *complete* month, and a half-finished month is never read as a drop. "Yesterday" / "this week" are refused with a message.
- It understands common analyst questions, not free-form reasoning. No row-level lookups ("what did customer 12 buy on Tuesday?"), no weekly grouping, no forecasting.
- "Why" answers describe *where* a change happened; they cannot know *causes* outside the data.

## Version history

**History** (top bar) keeps saved copies of the report together with the data it was built on, in this browser.

- **Save version** names the current report ("Sent to the board"). Named versions are never deleted automatically.
- BI Studio also saves a version by itself every few minutes of editing, when you leave the tab, and **just before anything replaces your report** (importing a file, opening a report, loading the sample, applying an auto-dashboard). It keeps the latest 30 automatic ones.
- **Restore** goes back to a version. It first saves what you have now, so a restore can always be reversed from the same list. If the data is unchanged, Ctrl+Z also undoes it.
- Each row shows what a restore would change ("+2 visuals · −1 page") or that it is identical to the current report.
- Data is stored once and shared between versions, so 50 versions of one report cost one copy of the data.

Versions live in the browser's own storage: clearing site data removes them. For a copy you can keep or send, use **Save** (downloads the report and data as a file).

## SQL sources (no server needed)

**Import data** also accepts:

| File | What happens |
|---|---|
| SQLite database (`.db`, `.sqlite`, `.sqlite3`) | opened in the browser (SQLite compiled to WebAssembly) |
| SQL dump (`.sql`) from **MySQL / MariaDB**, **PostgreSQL** or SQLite | the tables and rows are loaded into an in-memory SQLite; keys, indexes, grants, `SET`... are ignored |

Then a **From SQL** window lists the tables, suggests joins (`orders.customer_id` → `customers.id`), and lets you write a `SELECT` (joins, filters, `GROUP BY`) whose result becomes the dataset. Only `SELECT` is allowed, one statement at a time. Nothing is uploaded.

Things to know:

- **Live connections are not possible.** A web page cannot open a connection to PostgreSQL, MySQL or SQL Server. Export a dump or CSV from your database tool (DBeaver, pgAdmin, SSMS, `mysqldump`, `pg_dump`) and import that.
- SQL Server scripts (T-SQL) are not supported; export the tables as CSV instead.
- A dump statement the reader cannot understand is skipped and reported at the top of the window; the rest still loads.
- Files over 400 MB are refused. For anything large, summarise in the query (`GROUP BY`) so the dashboard receives hundreds of rows, not millions.

## Sharing: a different file for each audience

There is no server, so BI Studio cannot log people in or show each person a different dashboard from one place. What it can do is make **one file per audience**, each holding exactly what that audience should get. Click **Share**:

1. **Pages**: tick the pages to include.
2. **Data**: pick one.
   - *Interactive, all the data*: they can click, filter and slice.
   - *Interactive, only some rows*: for example only Region = Luzon. Other rows are not in the file at all.
   - *Summary only*: the charts exactly as they look now. The file contains no rows and no columns, so nothing can be dug out of it. Slicers and clicking do not work, and tables are cut to their first 1,000 lines.
3. **Protection**: an optional password. The whole file (even the report and column names) is locked with AES-256 (PBKDF2 key, 600,000 rounds). A lost password cannot be recovered, and a file that was changed after locking is refused.

You can also leave out columns the chosen pages do not use, let the recipient make an editable copy, and **Remember these settings** under an audience name ("Finance", "Sales – Luzon") so the next file for that audience takes one click. The dialog always shows what leaves your computer: pages, rows, columns and whether a password is set.

The recipient opens the `.bishare.json` file with **Open** (or drops it on the page). It opens as a view-only report: no editing, no data tab, no import. Their own report is saved before and put back on **Exit**, and a shared file is never saved over their work.

**Be clear about what this is and is not.** "View only" is a convenience. Anyone who can open a file that contains rows can read those rows, using this app or a text editor. The protections that hold are *what you put in the file* (summary only, or only some rows) and *the password*. Pages and rows you leave out are not hidden inside the file; they are not there. Sending the file and the password through the same channel defeats the password.

## How big can the data be?

Everything is computed in the browser, so speed depends on the row count and the computer. Measured in the production build in Chromium (dates, text and numbers; the Auto-dashboard "Analyst" design, 12 visuals on its first page):

| Step | 250,000 rows (13 MB CSV) | 1,000,000 rows (50 MB CSV) |
|---|---|---|
| Import and analyse | 2.5 s | 7.3 s |
| First page of the dashboard | 1.0 s | 2.9 s |
| Open another page (the "Detail" table has 16,000 groups) | 0.9 to 1.7 s | 2.8 to 2.9 s |
| Click a bar (re-filters every visual) | 0.3 s | 1.3 s |
| Ask a question in the chat | under 1 s | 0.7 to 2.9 s |
| Save a version | not measured | 2 s |
| Reload and restore from the browser | not measured | 6.8 s |
| Browser memory | 150 MB | 440 to 600 MB |

The limit for loading every row is **1,000,000 rows**. A bigger CSV is not refused: it is offered the **summary import** (next section). Notes:

- Measured on a desktop computer in Chrome/Edge (Chromium). Other browsers and low-memory computers were not tested; plan on 8 GB of RAM or more for million-row files.
- The Auto-dashboard previews use a 20,000-row sample on big files (and say so); the dashboard you pick uses every row.
- For data bigger than that, use the summary import below. To keep a dashboard instant, you can also summarise first with a `GROUP BY` query in the From SQL window.
- Speed-ups so far: values are totalled as rows are read (no temporary lists), group lookups use no per-row strings, date buckets are remembered, the filtered rows are shared by all visuals on a page, and "share of total" style measures (`CALCULATE(…, ALL())`) are worked out once instead of once per group. That last one removed a case that took 23 s on 20,000 rows. A column-oriented engine could still be several times faster; it is not built.

## Big files: summarise while importing (20 million rows and more)

For a CSV / TSV / TXT file too big to hold record by record, use **Big file** in the top bar. The same dialog opens by itself when a file is over 90 MB, or has more than 1,000,000 rows. Nothing is uploaded and nothing costs anything.

The file is read **once**, a piece at a time (the page stays usable, and there is a Cancel button). You choose what each column is for, and the dialog suggests it:

* **Group by**: category, date (cut to a day / month / quarter / year step), year, and so on.
* **Add up**: numbers such as revenue, cost, quantity.
* **Leave out**: IDs, names, free text.

What is kept is **one row for each combination of the group-by columns**, with the total, count, minimum and maximum of every add-up column, and how many records fed it. Memory depends on the number of groups, not the number of records.

| Stays exact (for any grouping equal to or coarser than the one you chose) | Not available, and says so in plain words |
|---|---|
| Sum, average, minimum, maximum, count of a column; `COUNTROWS`; distinct count of a group-by column; share of total; margin %; any measure built from these | Median and distinct count of a number; `SUM([A]*[B])` (a formula inside `SUM`); `CALCULATE` conditions on a total column; filters and slicers on a total column; calculated columns; a finer date step than the one chosen |

The Auto-dashboard, the Ask chat, Share (all three modes) and Save / Open work on summarised data and quote the original record count; History stores the same data and was not tested separately. The tests build the same report from the raw data and from the summary and require identical numbers (`src/tests/rollup.test.ts`, 43 tests), and a browser test does the same through the real dialog with 300,000 rows.

Measured:

| Test | Result |
|---|---|
| Chromium, 3,000,000 records (200 MB CSV), through the real dialog | 17 s; page frames never stalled more than 0.25 s; 290 MB browser memory afterwards; 105,600 groups |
| Node, 20,000,000 generated records (8 columns, 259,200 groups), streamed without keeping them | 183 s including generating the text; every record counted; about 190 MB of live memory (peak process size 734 MB) |

The 20-million-row run was **not** done in a browser with a 1.5 GB file; from the 3-million measurement a browser would be expected to take a few minutes, but that is an estimate. At most **500,000 groups** are kept: if the group-by columns make more, the import stops and says to group by fewer columns or use a coarser date step. A file that has to keep one row per record (for example an ID in "Group by") gains nothing from this. Dates cannot be cut finer later, and the first and last month of a summary are judged "partial" from the real first and last day recorded at import.

## The look: calm, translucent, welcoming

The interface uses frosted-glass panels (translucent white with a soft blur) floating over a pastel backdrop, with an indigo accent and warm paper tones. On your first visit a **Welcome** screen offers the four ways to start: import your data, explore the sample, summarise a very big file, or open a saved report. Click the logo (top left) any time to bring it back. **Dark mode:** the animated switch in the top bar flips between the light and dark looks. The knob slides, the sun or moon (drawn in pixels) crumbles into pixel dust that settles into the other icon, the glow changes from amber to lavender, and the page cross-fades. With "reduce motion" turned on in your system, it just flips. Until you choose, it follows your device's setting; your choice is remembered on this device (it is not part of the report, so shared files look the same for everyone). Printing is always on plain white paper. Reduced-motion settings are respected, browsers without blur support fall back to solid panels, and printing always produces a plain white page.

## Phone and tablet layouts

You draw the dashboard once, for desktop (24 columns). Narrower screens get their own arrangement:
**tablet** (12 columns, below 1024 px) and **phone** (4 columns, below 640 px).

- **Automatic by default.** The visuals keep their reading order and are flowed into rows: KPI cards two to a row,
  half-width charts side by side on a tablet, wide charts and tables on a row of their own, charts kept tall enough to read.
  A row never ends with a hole.
- **Preview bar** above the canvas: Phone / Tablet / Desktop buttons and a width slider with the 640 and 1024 px
  breakpoints marked, plus a live readout ("390 px · Phone layout · 4 cols"). Shown on screens 1024 px and wider.
- **Arrange by hand.** Drag or resize a visual while a phone or tablet preview is on and that page keeps its own layout for
  that device ("arranged by hand"). **Reset to automatic** goes back. Desktop is never touched by phone or tablet edits.
  Visuals added later land under a hand-made layout.
- **Reading view and share files follow the real screen width**, so someone opening a share file on a phone sees the phone
  layout without doing anything. Looking never changes the saved layout. Printing always uses the desktop layout.
- The hand-made layouts are saved with the report, in version history, undo/redo, and share files (including
  password-locked ones). Reports made before this feature simply get automatic layouts.

## Formula language

A subset of DAX. `[Name]` is a column or a measure.

```
SUM([Revenue])                                       -- measures are evaluated once per bar / row / card
[Total Revenue] - [Total Cost]                       -- measures can use other measures
DIVIDE([Profit], [Total Revenue])                    -- safe division: blank instead of an error on /0
SUM([Units] * [Unit Price])                          -- aggregates accept row formulas (like SUMX)
CALCULATE(SUM([Revenue]), [Channel] = "Online Store")      -- narrow the rows
DIVIDE([Total Revenue], CALCULATE([Total Revenue], ALL())) -- share of total
IF([Margin %] > 0.3, "High", "Low")
```

* **Aggregates:** `SUM AVERAGE MIN MAX COUNT DISTINCTCOUNT MEDIAN COUNTROWS`  (`MIN`/`MAX` with two arguments compare two values)
* **Logic & maths:** `IF AND OR NOT COALESCE ISBLANK DIVIDE ROUND ABS SQRT`, operators `+ - * / ^ & = <> < > <= >= && ||`
* **Dates & text (mainly for calculated columns):** `YEAR MONTH QUARTER DAY UPPER LOWER LEN LEFT CONCATENATE`
* **Calculated columns** are evaluated once per row, e.g. `[Revenue] - [Cost]` or `YEAR([Date])`.

The editor shows a live result (or a plain-English error) as you type, and refuses to save a formula that fails.

## Limitations (deliberate for v1)

* **One table per report.** No relationships between tables, and no Power Query-style transforms beyond rename / retype /
  delete / calculated column. Join tables with a SQL query when importing a database file or dump (see above), or join before importing.
* **DAX subset.** No time intelligence (`TOTALYTD`, `SAMEPERIODLASTYEAR`), no `FILTER`/`VALUES`/`RANKX`, no variables.
  `CALCULATE` *narrows* the current rows (conditions are ANDed with existing filters) rather than overriding them, and
  `ALL()` clears only the visual's grouping — it keeps slicers and filters (like `ALLSELECTED`).
* **Local only.** Data lives in your browser (1,000,000 rows when every row is loaded; larger CSV files are summarised while importing). No live connection to databases or APIs, no
  scheduled refresh, no publishing service, no sign-in and no row-level security. Share by making a file per audience (see Sharing above); it cannot stop someone who has a file from reading the rows inside it, and there is no way to take a file back or make it expire.
* **Fewer visuals than Power BI:** no matrix, map, gauge, waterfall, combo (bar + line) chart or custom visuals.
  Filters exist at page and report level, not per visual.
* `.xls` (old Excel) is not supported — save as `.xlsx` or `.csv`.
* Dashboard layout uses vertical compaction, so visuals snap upward to close gaps.

## How it is built

```
src/engine/        pure TypeScript, no React — unit tested
  infer.ts         type inference & parsing        expr.ts     formula tokenizer / parser / evaluator
  query.ts         filters, group-by, aggregation  wells.ts    which field goes in which well
  visualQuery.ts   a visual's wells → a query      sample.ts   sample dataset + default report
  profile.ts       what each column means          autodash.ts measures, findings and 3 dashboard designs
src/store.ts       zustand store: report, dataset, undo history, selection, cross-filter
src/components/    Canvas (react-grid-layout), VisualFrame, panes, dialogs, Data view
src/components/visuals/   one renderer per visual type (Recharts for the charts)
src/tests/         vitest: formulas, inference, grouping, filters, field placement, auto-analyst on varied datasets
```

Stack: React 18, TypeScript, Vite, Tailwind, Recharts, react-grid-layout, zustand, PapaParse, read-excel-file.
