import { assertEquals } from "@std/assert";
import { money, parseDaily, percent } from "./lib/parse.ts";

Deno.test("money parses currency strings", () => {
  assertEquals(money("$1,222.69"), 1222.69);
  assertEquals(money("-$4.46"), -4.46);
  assertEquals(money("($12.00)"), -12);
  assertEquals(money(""), null);
  assertEquals(money(undefined), null);
});

Deno.test("percent parses", () => {
  assertEquals(percent("64.05%"), 64.05);
  assertEquals(percent("-7.77%"), -7.77);
  assertEquals(percent(""), null);
});

// deno-fmt-ignore
const HEADER = [
  "Date", "Day of Week", "Alcohol", "Deli", "Credit Cards", "Cash Deposit",
  "Over/shorts", "Net Minus Taxable Sales", "Taxable Sales", "TX1 Sales Tax",
  "Gross Sales", "Notes",
];
const NOW = new Date("2026-07-05T12:00:00Z");

// deno-fmt-ignore
Deno.test("parseDaily infers year rollover and computes weekday", () => {
  const sheet = [
    HEADER,
    ["12/29", "Monday", "$10.00", "$5.00", "$0", "$0", "$0", "$5.00", "$10.00", "$0.60", "$15.60", ""],
    ["", "", "", "", "", "", "", "", "", "", "", ""],
    ["1/1", "Thursday", "$20.00", "", "$0", "$0", "$0", "$0", "$0", "$0", "$20.00", "busy"],
    ["1/25", "Sunday", "", "", "", "", "", "", "", "", "", "Closed due to snow"],
  ];
  const rows = parseDaily(
    sheet,
    2025,
    { Alcohol: ["Alcohol"], Food: ["Deli"] },
    NOW,
  );
  assertEquals(rows.length, 3);
  assertEquals(rows[0].date, "2025-12-29");
  assertEquals(rows[0].weekday, "Monday");
  assertEquals(rows[0].groups.Alcohol, 10);
  assertEquals(rows[0].groups.Food, 5);
  assertEquals(rows[1].date, "2026-01-01");
  assertEquals(rows[1].weekday, "Thursday");
  assertEquals(rows[1].categories.Deli, null);
  assertEquals(rows[2].closed, true);
  assertEquals(rows[2].notes, "Closed due to snow");
});

// deno-fmt-ignore
Deno.test("parseDaily anchors partial mid-year exports to the right year", () => {
  // 7/2 is a Thursday in 2026 (not 2025) — the weekday column disambiguates.
  const sheet = [
    HEADER,
    ["7/2", "Thursday", "$10.00", "$5.00", "$0", "$0", "$0", "$0", "$0", "$0", "$15.00", ""],
  ];
  const rows = parseDaily(sheet, 2025, {}, NOW);
  assertEquals(rows[0].date, "2026-07-02");

  // Weekday column missing/garbled: falls back to latest year not in the future.
  const sheet2 = [
    HEADER,
    ["7/2", "", "$10.00", "$5.00", "$0", "$0", "$0", "$0", "$0", "$0", "$15.00", ""],
  ];
  assertEquals(parseDaily(sheet2, 2025, {}, NOW)[0].date, "2026-07-02");
});
