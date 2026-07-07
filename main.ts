import { parseCategoryGP, parseDaily, parseWeekly } from "./lib/parse.ts";
import { dirname, toFileUrl } from "@std/path";
import * as XLSX from "xlsx";

// The UI and the default config are embedded in the module graph, so a
// compiled binary (`deno desktop` / `deno compile`) is self-contained.
import indexHtml from "./static/index.html" with { type: "text" };
import appJs from "./static/app.js" with { type: "text" };
import styleCss from "./static/style.css" with { type: "text" };
import defaultConfig from "./config.json" with { type: "text" };

/** Where config.json and data/ live. With `deno run`, next to main.ts. In a
 * compiled binary, import.meta.url points inside the embedded bundle, so try
 * the current directory and the binary's own directory. If none of them has a
 * config.json, this is a standalone binary's first run: create config.json
 * and data/ next to the executable so the friend can drop the app anywhere. */
function findRoot(): URL {
  const runByDenoCli = /(^|\/|\\)deno(\.exe)?$/.test(Deno.execPath());
  const candidates = [
    // In a compiled binary the import.meta directory is the read-only embedded
    // bundle — it even contains the imported config.json, so it must not be
    // probed at all: data/ can never live there.
    ...(runByDenoCli ? [new URL(".", import.meta.url)] : []),
    toFileUrl(Deno.cwd() + "/"),
    toFileUrl(dirname(Deno.execPath()) + "/"),
  ];
  for (const c of candidates) {
    try {
      Deno.statSync(new URL("config.json", c));
      return c;
    } catch {
      // keep looking
    }
  }
  const home = runByDenoCli
    ? toFileUrl(Deno.cwd() + "/")
    : toFileUrl(dirname(Deno.execPath()) + "/");
  Deno.writeTextFileSync(new URL("config.json", home), defaultConfig);
  console.log(`First run — created config.json and data/ in ${home.pathname}`);
  return home;
}

const ROOT = findRoot();
const DATA_DIR = new URL("data/", ROOT);
const STATIC_DIR = new URL("static/", ROOT);
const WEATHER_CACHE = new URL("data/.weather-cache.json", ROOT);
Deno.mkdirSync(DATA_DIR, { recursive: true });

interface Config {
  location: {
    label: string;
    latitude: number;
    longitude: number;
    timezone: string;
  };
  dailyStartYear: number;
  groups: Record<string, string[]>;
}

function loadConfig(): Config {
  return JSON.parse(Deno.readTextFileSync(new URL("config.json", ROOT)));
}

/** The known spreadsheet tabs, matched by header row so neither file nor tab
 * names matter (the daily workbook's tab is even named after a month). */
const SHEET_KINDS = [
  {
    id: "daily",
    label: "Daily category table",
    used: true,
    match: (h: string[]) =>
      h.includes("Day of Week") && h.includes("Gross Sales"),
  },
  {
    id: "weekly",
    label: "Weekly scorecard",
    used: true,
    match: (h: string[]) =>
      h.includes("Week Start Date") && h.includes("Gross Margin %"),
  },
  {
    id: "categoryGP",
    label: "Category GP",
    used: true,
    match: (h: string[]) => h[0] === "Week Ending" && h[1] === "Category",
  },
  {
    id: "ledger",
    label: "Ledger",
    used: false,
    match: (h: string[]) =>
      h.includes("Revenue or Expense") && h.includes("Vendor/Source"),
  },
] as const;
type SheetKind = (typeof SHEET_KINDS)[number];

/** Every tab of an .xlsx workbook as rows of formatted cell text — the same
 * strings the spreadsheet displays ("12/29", "$1,222.69", "64.05%"), which is
 * what the parsers expect. Throws if the bytes aren't a spreadsheet. */
function workbookRows(bytes: Uint8Array): string[][][] {
  const wb = XLSX.read(bytes, { type: "buffer" });
  return wb.SheetNames.map((name: string) =>
    XLSX.utils.sheet_to_json(wb.Sheets[name], {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    }) as string[][]
  );
}

function classifySheet(rows: string[][]): SheetKind | null {
  const header = (rows[0] ?? []).map((h) => h.trim());
  return SHEET_KINDS.find((k) => k.match(header)) ?? null;
}

/** Parse every workbook in data/, grouping tabs by kind. Files are read
 * oldest-modified first, so when two files contain the same row the most
 * recent upload wins (dedupeBy keeps the last occurrence). Also reports which
 * files cover each sheet, for the "Update data" dialog. */
function readWorkbooks() {
  const files: { name: string; mtime: number }[] = [];
  for (const entry of Deno.readDirSync(DATA_DIR)) {
    if (!entry.isFile || !/\.xlsx$/i.test(entry.name)) continue;
    const stat = Deno.statSync(new URL(entry.name, DATA_DIR));
    files.push({ name: entry.name, mtime: stat.mtime?.getTime() ?? 0 });
  }
  files.sort((a, b) => a.mtime - b.mtime);

  const rowsByKind: Record<string, string[][][]> = {};
  const sheets: Record<string, { files: string[]; modified: string | null }> =
    {};
  for (const k of SHEET_KINDS) sheets[k.id] = { files: [], modified: null };
  for (const f of files) {
    const bytes = Deno.readFileSync(new URL(f.name, DATA_DIR));
    let tabs: string[][][];
    try {
      tabs = workbookRows(bytes);
    } catch (err) {
      console.error(`Skipping unreadable workbook ${f.name}:`, err);
      continue;
    }
    for (const rows of tabs) {
      const kind = classifySheet(rows);
      if (!kind) continue;
      (rowsByKind[kind.id] ??= []).push(rows);
      const info = sheets[kind.id];
      if (!info.files.includes(f.name)) info.files.push(f.name);
      const iso = new Date(f.mtime).toISOString();
      if (!info.modified || iso > info.modified) info.modified = iso;
    }
  }
  return { rowsByKind, sheets };
}

/** flatMap + keep the last occurrence per key — re-uploading a sheet that has
 * grown must not double-count the weeks both copies contain. */
function dedupeBy<T>(rows: T[], key: (r: T) => string): T[] {
  const map = new Map<string, T>();
  for (const r of rows) map.set(key(r), r);
  return [...map.values()];
}

function loadData(config: Config) {
  const { rowsByKind, sheets } = readWorkbooks();

  const daily = dedupeBy(
    (rowsByKind.daily ?? []).flatMap((rows) =>
      parseDaily(rows, config.dailyStartYear, config.groups)
    ),
    (r) => r.date,
  ).sort((a, b) => (a.date < b.date ? -1 : 1));

  const weekly = dedupeBy(
    (rowsByKind.weekly ?? []).flatMap(parseWeekly),
    (r) => r.weekStart,
  ).sort((a, b) => (a.weekStart < b.weekStart ? -1 : 1));

  const categoryGP = dedupeBy(
    (rowsByKind.categoryGP ?? []).flatMap(parseCategoryGP),
    (r) => r.weekEnding + "|" + r.category,
  ).sort((a, b) => (a.weekEnding < b.weekEnding ? -1 : 1));

  return { daily, weekly, categoryGP, sheets };
}

interface WeatherDay {
  precip: number | null; // inches
  snow: number | null; // inches
  tmax: number | null; // °F
  tmin: number | null; // °F
}
type WeatherMap = Record<string, WeatherDay>;

async function fetchOpenMeteo(
  base: string,
  params: Record<string, string>,
): Promise<WeatherMap> {
  const url = new URL(base);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set(
    "daily",
    "precipitation_sum,snowfall_sum,temperature_2m_max,temperature_2m_min",
  );
  url.searchParams.set("temperature_unit", "fahrenheit");
  url.searchParams.set("precipitation_unit", "inch"); // snowfall also in inches
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open-Meteo ${res.status}: ${await res.text()}`);
  const body = await res.json();
  const out: WeatherMap = {};
  const d = body.daily;
  if (!d?.time) return out;
  for (let i = 0; i < d.time.length; i++) {
    out[d.time[i]] = {
      precip: d.precipitation_sum?.[i] ?? null,
      snow: d.snowfall_sum?.[i] ?? null,
      tmax: d.temperature_2m_max?.[i] ?? null,
      tmin: d.temperature_2m_min?.[i] ?? null,
    };
  }
  return out;
}

/** Historical weather for [start, end], cached on disk. The archive API lags a
 * few days behind, so recent days come from the forecast API's past_days. */
async function getWeather(
  config: Config,
  start: string,
  end: string,
): Promise<{ byDate: WeatherMap; error?: string }> {
  let cache: { fetchedAt: string; byDate: WeatherMap } | null = null;
  try {
    cache = JSON.parse(await Deno.readTextFile(WEATHER_CACHE));
  } catch {
    // no cache yet
  }
  const fresh = cache &&
    Date.now() - Date.parse(cache.fetchedAt) < 12 * 60 * 60 * 1000;
  // The archive lags a few days behind, so "covers the end" is checked a week
  // back from the requested end — otherwise the cache would never satisfy.
  const nearEnd = new Date(end + "T12:00:00Z");
  nearEnd.setUTCDate(nearEnd.getUTCDate() - 7);
  const covers = cache && cache.byDate[start] !== undefined &&
    cache.byDate[nearEnd.toISOString().slice(0, 10)] !== undefined;
  if (cache && fresh && covers) return { byDate: cache.byDate };

  const loc = config.location;
  const common = {
    latitude: String(loc.latitude),
    longitude: String(loc.longitude),
    timezone: loc.timezone,
  };
  try {
    const today = new Date().toISOString().slice(0, 10);
    const archiveEnd = end < today ? end : today;
    const [archive, recent] = await Promise.all([
      fetchOpenMeteo("https://archive-api.open-meteo.com/v1/archive", {
        ...common,
        start_date: start,
        end_date: archiveEnd,
      }),
      fetchOpenMeteo("https://api.open-meteo.com/v1/forecast", {
        ...common,
        past_days: "14",
        forecast_days: "1",
      }),
    ]);
    // Archive values win where both exist; forecast fills the recent gap.
    const byDate: WeatherMap = { ...recent };
    for (const [date, day] of Object.entries(archive)) {
      if (day.tmax !== null) byDate[date] = day;
    }
    await Deno.writeTextFile(
      WEATHER_CACHE,
      JSON.stringify({ fetchedAt: new Date().toISOString(), byDate }),
    );
    return { byDate };
  } catch (err) {
    if (cache) return { byDate: cache.byDate, error: String(err) };
    return { byDate: {}, error: String(err) };
  }
}

// Explicit allowlist keeps the file server from serving anything but the UI.
// Values are the embedded copies; a copy on disk (dev mode) takes precedence
// so `deno task dev` picks up edits without recompiling.
const STATIC_FILES: Record<string, { body: string; type: string }> = {
  "index.html": { body: indexHtml, type: "text/html; charset=utf-8" },
  "app.js": { body: appJs, type: "text/javascript; charset=utf-8" },
  "style.css": { body: styleCss, type: "text/css; charset=utf-8" },
};

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    headers: { "content-type": "application/json" },
  });
}

// Under `deno desktop`, the first BrowserWindow constructed adopts the window
// the runtime auto-created for the server. Closing it must quit the app —
// otherwise Deno.serve keeps the process alive with no UI left.
const DesktopDeno = Deno as unknown as {
  BrowserWindow?: new () => {
    addEventListener(type: "close", listener: () => void): void;
  };
};
if (DesktopDeno.BrowserWindow) {
  const win = new DesktopDeno.BrowserWindow();
  win.addEventListener("close", () => Deno.exit(0));
}

Deno.serve(async (req) => {
  try {
    return await handle(req);
  } catch (err) {
    console.error(`${req.method} ${new URL(req.url).pathname}:`, err);
    const msg = err instanceof Error ? err.message : String(err);
    return new Response(
      `Something went wrong.\n\n${msg}\n\nIf this mentions a missing file, start the app from the project folder (the one with config.json, static/ and data/).`,
      { status: 500, headers: { "content-type": "text/plain; charset=utf-8" } },
    );
  }
});

async function handle(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;

  if (path === "/api/upload" && req.method === "POST") {
    const form = await req.formData();
    const results: { name: string; ok: boolean; detail: string }[] = [];
    for (const entry of form.getAll("files")) {
      if (!(entry instanceof File)) continue;
      const bytes = new Uint8Array(await entry.arrayBuffer());
      let tabs: string[][][];
      try {
        tabs = workbookRows(bytes);
      } catch {
        results.push({
          name: entry.name,
          ok: false,
          detail:
            "Not an Excel file — in Google Sheets use File → Download → Microsoft Excel (.xlsx).",
        });
        continue;
      }
      const kinds = [
        ...new Set(
          tabs.map(classifySheet).filter((k): k is SheetKind => k !== null),
        ),
      ];
      if (kinds.length === 0) {
        results.push({
          name: entry.name,
          ok: false,
          detail:
            "No recognized tabs — expected the Category Table Daily or Ledger and Scorecards spreadsheet.",
        });
        continue;
      }
      // Keep the original name (tabs are matched by header, not file name).
      // Same name overwrites — an updated export of the same spreadsheet.
      const name = entry.name.replace(/[/\\]/g, "_").replace(/\.xlsx$/i, "") +
        ".xlsx";
      await Deno.writeFile(new URL(name, DATA_DIR), bytes);
      const labels = kinds.map((k) =>
        k.used ? k.label : `${k.label} (not shown in charts yet)`
      );
      results.push({
        name: entry.name,
        ok: true,
        detail: `Recognized: ${labels.join(", ")} — saved.`,
      });
    }
    return json({ results });
  }

  if (path === "/api/data") {
    const config = loadConfig();
    return json({ config, ...loadData(config) });
  }

  if (path === "/api/weather") {
    const config = loadConfig();
    const { daily } = loadData(config);
    const open = daily.filter((d) => !d.closed);
    if (open.length === 0) return json({ byDate: {} });
    const result = await getWeather(
      config,
      open[0].date,
      open[open.length - 1].date,
    );
    return json(result);
  }

  const file = path === "/" ? "index.html" : path.slice(1);
  const embedded = STATIC_FILES[file];
  if (embedded) {
    let body: BodyInit = embedded.body;
    try {
      body = await Deno.readFile(new URL(file, STATIC_DIR));
    } catch {
      // no disk copy (compiled binary) — serve the embedded one
    }
    return new Response(body, { headers: { "content-type": embedded.type } });
  }
  return new Response("Not found", { status: 404 });
}
