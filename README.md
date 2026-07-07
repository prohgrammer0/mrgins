# Store Dashboard

A local dashboard for the store's spreadsheet exports: weekly margins, day-of-week
patterns, and daily sales vs weather.

## Run it

```sh
deno task start        # then open http://localhost:8000
```

As a desktop app (requires Deno 2.9+ — `deno desktop` is experimental as of
mid-2026):

```sh
deno task desktop
```

The compiled app is self-contained: the UI and a default config are embedded in
the binary. On first run it creates `config.json` and a `data/` folder next to
the executable (or uses an existing project folder's copies if launched from
one), so the binary can be dropped anywhere — a fresh install opens straight to
the "Update the data" dialog. A standalone build for handing off:

```sh
deno compile --allow-import=cdn.sheetjs.com,jsr.io --allow-read --allow-net --allow-write -o storeapp main.ts
```

Tests: `deno test --allow-read`

## Updating the data

Click **Update data…** in the app. The dialog lists the four known sheets
(Daily Category Table, Weekly Scorecard, Category GP, Ledger), shows how
current each one is, and takes Excel uploads by drag-and-drop or file picker.
Export each Google Sheets spreadsheet via **File → Download → Microsoft Excel
(.xlsx)** — two files, one per spreadsheet. Every tab in a workbook is
recognized by its header row, so file and tab names don't matter.

Uploads land in `data/` (dropping `.xlsx` files there by hand also works).
Rows are de-duplicated by date/week, newest file wins, so re-uploading a
spreadsheet that has grown is safe.

## Configuration (`config.json`)

A starter config lives in `config.example.json` — copy it to `config.json` and
edit it for your store. `config.json` is gitignored, so your settings stay local.

- `location` — used to fetch daily weather history from Open-Meteo (free, no API
  key). Set to your store's coordinates. Weather is cached in
  `data/.weather-cache.json` for 12 hours.
- `groups` — maps the register's category columns into the five reporting groups
  (Food / Drinks / Alcohol / Tobacco / Convenience). If the register adds a
  column, add it to a group here.
- `dailyStartYear` — the daily sheet writes dates without a year (`12/29`); this
  anchors the first row. Year rollovers are inferred automatically.

## What's in it

- **Overview** — KPI tiles for the latest week; a "Where to gain margin" table
  ranking categories by the weekly gross profit available if each returned to
  its own best 4-week margin; weekly net sales; GP% with the 4-week rolling
  average; and per-category margin panels.
- **Day of week** — average sales by weekday, a week × weekday heat map, and one
  panel per weekday ("what are all the Sundays doing?"). Scoped by the category
  selector.
- **Weather** — correlation (Pearson r) between rain / high temp and sales, a
  sales-over-rain timeline, scatter plots, and a table of rainy days ranked by
  sales vs their weekday average.

Every chart has hover tooltips and a "Data table" expander. Theme follows the
system; force it with `?theme=light` or `?theme=dark`.

## Someday: 15-minute heat map

When the register can export per-transaction data, drop a CSV like

```
datetime,total
2026-07-01 07:12:44,14.76
```

(and ideally an item-level export: `datetime,item,category,qty,price`) into
`data/` and a time-of-day × weekday heat map can be built on the same pipeline.
