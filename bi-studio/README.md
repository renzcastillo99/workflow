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
  delete / calculated column. Join your sources before importing.
* **DAX subset.** No time intelligence (`TOTALYTD`, `SAMEPERIODLASTYEAR`), no `FILTER`/`VALUES`/`RANKX`, no variables.
  `CALCULATE` *narrows* the current rows (conditions are ANDed with existing filters) rather than overriding them, and
  `ALL()` clears only the visual's grouping — it keeps slicers and filters (like `ALLSELECTED`).
* **Local only.** Data lives in your browser (limit 250,000 rows per file). No refresh from databases or APIs, no
  publishing/sharing service, no sign-in or row-level security. Share by sending the `.bistudio.json` file.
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
src/store.ts       zustand store: report, dataset, undo history, selection, cross-filter
src/components/    Canvas (react-grid-layout), VisualFrame, panes, dialogs, Data view
src/components/visuals/   one renderer per visual type (Recharts for the charts)
src/tests/         vitest: formulas, inference, grouping, filters, field placement
```

Stack: React 18, TypeScript, Vite, Tailwind, Recharts, react-grid-layout, zustand, PapaParse, read-excel-file.
