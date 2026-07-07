// Parsers take rows of formatted cell text (what the spreadsheet displays:
// "12/29", "$1,222.69", "64.05%") — main.ts extracts them from .xlsx tabs.

export interface DailyRow {
  date: string; // ISO yyyy-mm-dd
  weekday: string; // computed from date, not the (sometimes messy) CSV column
  categories: Record<string, number | null>;
  groups: Record<string, number>;
  grossSales: number | null;
  netMinusTaxable: number | null;
  taxableSales: number | null;
  notes: string;
  closed: boolean;
}

export interface WeeklyRow {
  weekStart: string;
  weekEnd: string;
  openDays: number | null;
  customers: number | null;
  grossSales: number | null;
  netSales: number | null;
  cogs: number | null;
  labor: number | null;
  avgTicket: number | null;
  cogsPct: number | null;
  laborPct: number | null;
  grossProfit: number | null;
  grossMarginPct: number | null;
  salesPerDay: number | null;
  customersPerDay: number | null;
  primeCostPct: number | null;
  rolling4wkCogsPct: number | null;
  rolling4wkGpPct: number | null;
  notes: string;
}

export interface CategoryGPRow {
  weekEnding: string;
  category: string;
  sales: number | null;
  cogs: number | null;
  grossProfit: number | null;
  gpPct: number | null;
  rolling4wkGpPct: number | null;
  notes: string;
}

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** "$1,222.69" | "-$4.46" | "($12.00)" -> number; ""/undefined -> null */
export function money(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim();
  if (t === "") return null;
  const neg = t.includes("(") || t.includes("-");
  const n = Number(t.replace(/[$,()\s-]/g, ""));
  if (Number.isNaN(n)) return null;
  return neg ? -n : n;
}

/** "64.05%" -> 64.05; "" -> null */
export function percent(s: string | undefined): number | null {
  if (s === undefined) return null;
  const t = s.trim().replace(/%$/, "");
  if (t === "") return null;
  const n = Number(t.replace(/,/g, ""));
  return Number.isNaN(n) ? null : n;
}

function isoDate(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/**
 * The daily sheet writes dates as "12/29" with no year. Rows are chronological,
 * so the year only has to be anchored once, at the first row, then bumped
 * whenever the month number drops (Dec -> Jan rollover).
 *
 * Anchoring: try years from `startYear` up to the present and prefer one where
 * the computed weekday matches the sheet's own "Day of Week" column, taking
 * the latest candidate that isn't in the future. This keeps partial exports
 * ("7/2,Thursday,...") from being pinned to `startYear`.
 */
function anchorYear(
  startYear: number,
  month: number,
  day: number,
  sheetWeekday: string,
  now: Date,
): number {
  const maxTime = now.getTime() + 7 * 24 * 60 * 60 * 1000;
  const wanted = sheetWeekday.trim();
  let fallback = startYear;
  let matched: number | null = null;
  for (let y = startYear; y <= now.getUTCFullYear() + 1; y++) {
    const d = new Date(Date.UTC(y, month - 1, day, 12));
    if (d.getTime() > maxTime) break;
    fallback = y;
    if (WEEKDAYS[d.getUTCDay()] === wanted) matched = y;
  }
  return matched ?? fallback;
}

export function parseDaily(
  rows: string[][],
  startYear: number,
  groups: Record<string, string[]>,
  now: Date = new Date(),
): DailyRow[] {
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);

  // Sales categories = everything between "Day of Week" and the accounting
  // block that starts at "Credit Cards".
  const firstCat = col("Day of Week") + 1;
  const lastCat = col("Credit Cards");
  const catNames = header.slice(firstCat, lastCat);

  const iGross = col("Gross Sales");
  const iTaxable = col("Taxable Sales");
  const iNetMinus = col("Net Minus Taxable Sales");
  const iNotes = col("Notes");

  const iDow = col("Day of Week");
  const out: DailyRow[] = [];
  let year: number | null = null;
  let prevMonth: number | null = null;

  for (const row of rows.slice(1)) {
    const dateStr = (row[0] ?? "").trim();
    const m = dateStr.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!m) continue; // blank separator rows, stray text
    const month = Number(m[1]);
    const day = Number(m[2]);
    if (year === null) {
      year = anchorYear(startYear, month, day, row[iDow] ?? "", now);
    } else if (prevMonth !== null && month < prevMonth) {
      year += 1;
    }
    prevMonth = month;

    const date = isoDate(year, month, day);
    const weekday = WEEKDAYS[new Date(date + "T12:00:00Z").getUTCDay()];

    const categories: Record<string, number | null> = {};
    for (let i = 0; i < catNames.length; i++) {
      categories[catNames[i]] = money(row[firstCat + i]);
    }

    const grossSales = money(row[iGross]);
    const closed = grossSales === null;

    const groupTotals: Record<string, number> = {};
    for (const [group, members] of Object.entries(groups)) {
      let sum = 0;
      for (const member of members) sum += categories[member] ?? 0;
      groupTotals[group] = Math.round(sum * 100) / 100;
    }

    out.push({
      date,
      weekday,
      categories,
      groups: groupTotals,
      grossSales,
      netMinusTaxable: money(row[iNetMinus]),
      taxableSales: money(row[iTaxable]),
      notes: (row[iNotes] ?? "").trim(),
      closed,
    });
  }
  return out;
}

export function parseWeekly(rows: string[][]): WeeklyRow[] {
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  return rows
    .slice(1)
    .map((row) => (name: string) => row[header.indexOf(name)])
    .filter((cell) => (cell("Week Start Date") ?? "").trim() !== "")
    .map((cell) => ({
      weekStart: cell("Week Start Date").trim(),
      weekEnd: (cell("Week End Date") ?? "").trim(),
      openDays: money(cell("Open Days")),
      customers: money(cell("Customer Count / Tickets")),
      grossSales: money(cell("Total Gross Sales")),
      netSales: money(cell("Total Net Sales (after discounts)")),
      cogs: money(cell("COGS")),
      labor: money(cell("Labor Total")),
      avgTicket: money(cell("Avg Ticket")),
      cogsPct: percent(cell("COGS%")),
      laborPct: percent(cell("Labor %")),
      grossProfit: money(cell("Gross Profit")),
      grossMarginPct: percent(cell("Gross Margin %")),
      salesPerDay: money(cell("Sales Per Day")),
      customersPerDay: money(cell("Customers Per Day")),
      primeCostPct: percent(cell("Prime Cost % (COGS+Labor)")),
      rolling4wkCogsPct: percent(cell("4 week Avg COGS%")),
      rolling4wkGpPct: percent(cell("4 Week Avg GP%")),
      notes: (cell("Notes") ?? "").trim(),
    }));
}

export function parseCategoryGP(rows: string[][]): CategoryGPRow[] {
  // Sheet has a "report cheat sheet" pasted to the right; only the first 8
  // columns are the actual table.
  const out: CategoryGPRow[] = [];
  for (const row of rows.slice(1)) {
    const weekEnding = (row[0] ?? "").trim();
    const category = (row[1] ?? "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(weekEnding) || category === "") continue;
    out.push({
      weekEnding,
      category,
      sales: money(row[2]),
      cogs: money(row[3]),
      grossProfit: money(row[4]),
      gpPct: percent(row[5]),
      rolling4wkGpPct: percent(row[6]),
      notes: (row[7] ?? "").trim(),
    });
  }
  return out;
}
