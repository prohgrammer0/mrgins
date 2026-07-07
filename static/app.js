/* Store dashboard — vanilla JS + hand-rolled SVG charts.
   Chart conventions follow a fixed spec: 2px lines, <=24px bars with 4px
   rounded data-ends, 2px surface gaps/rings, hairline grid, crosshair
   tooltips, legend for >=2 series, and a data table behind every chart. */

const NS = "http://www.w3.org/2000/svg";

// Fixed per-entity colors (light, dark) — a category keeps its color everywhere.
const GROUP_COLORS = {
  Food: ["#2a78d6", "#3987e5"],
  Drinks: ["#1baf7a", "#199e70"],
  Alcohol: ["#eda100", "#c98500"],
  Tobacco: ["#008300", "#008300"],
  Convenience: ["#4a3aa7", "#9085e9"],
};
const SEQ_RAMP = [
  "#cde2fb",
  "#b7d3f6",
  "#9ec5f4",
  "#86b6ef",
  "#6da7ec",
  "#5598e7",
  "#3987e5",
  "#2a78d6",
  "#256abf",
  "#1c5cab",
  "#184f95",
  "#104281",
  "#0d366b",
];
const PRECIP_COLOR = ["#5598e7", "#5598e7"]; // precipitation is its own entity

// Optional ?theme=light|dark override (otherwise follows the system).
const themeOverride = new URLSearchParams(location.search).get("theme");
if (themeOverride === "light" || themeOverride === "dark") {
  document.documentElement.dataset.theme = themeOverride;
}
const dark = () =>
  document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
const groupColor = (g) =>
  (GROUP_COLORS[g] ?? GROUP_COLORS.Food)[dark() ? 1 : 0];
const deEmphasis = () => (dark() ? "#52514e" : "#c3c2b7");
const surface = () => (dark() ? "#1a1a19" : "#fcfcfb");

const WEEKDAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

// ---------- formatting ----------
const fmtMoney = (v) =>
  v == null
    ? "—"
    : v.toLocaleString("en-US", { style: "currency", currency: "USD" });
const fmtMoney0 = (v) =>
  v == null ? "—" : "$" + (Math.round(v) + 0).toLocaleString("en-US");
const fmtMoneyK = (v) => {
  if (v == null) return "—";
  const a = Math.abs(v);
  if (a >= 10000) {
    return (v < 0 ? "-" : "") + "$" + (a / 1000).toFixed(a >= 100000 ? 0 : 1) +
      "K";
  }
  return fmtMoney0(v);
};
const fmtPct1 = (v) => v == null ? "—" : v.toFixed(1) + "%";
const fmtIn = (v) => v == null ? "—" : v.toFixed(2) + " in";
const fmtF = (v) => v == null ? "—" : Math.round(v) + "°F";
const fmtDate = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
};
const fmtDateY = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
};

// ---------- small helpers ----------
function el(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}
function div(cls, parent, text) {
  const d = document.createElement("div");
  if (cls) d.className = cls;
  if (text !== undefined) d.textContent = text;
  if (parent) parent.appendChild(d);
  return d;
}

function niceTicks(min, max, count = 5) {
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const span = max - min;
  const step0 = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => span / s <= count) ??
      10 * mag;
  const ticks = [];
  for (let t = Math.ceil(min / step) * step; t <= max + 1e-9; t += step) {
    ticks.push(Math.round(t * 1000) / 1000 + 0); // +0 normalizes -0
  }
  return ticks;
}

function pearson(xs, ys) {
  const pairs = xs.map((x, i) => [x, ys[i]]).filter(([a, b]) =>
    a != null && b != null
  );
  const n = pairs.length;
  if (n < 3) return { r: null, n };
  const mx = pairs.reduce((s, p) => s + p[0], 0) / n;
  const my = pairs.reduce((s, p) => s + p[1], 0) / n;
  let num = 0, dx = 0, dy = 0;
  for (const [x, y] of pairs) {
    num += (x - mx) * (y - my);
    dx += (x - mx) ** 2;
    dy += (y - my) ** 2;
  }
  if (dx === 0 || dy === 0) return { r: null, n };
  return { r: num / Math.sqrt(dx * dy), n };
}
function describeR(r) {
  if (r == null) return "not enough data";
  const a = Math.abs(r);
  const strength = a < 0.15
    ? "no real relationship"
    : a < 0.35
    ? "a weak"
    : a < 0.6
    ? "a moderate"
    : "a strong";
  if (a < 0.15) return strength;
  return `${strength} ${r > 0 ? "positive" : "negative"} relationship`;
}

// ---------- card / tooltip / table plumbing ----------
function card(parent, title, desc, wide = false) {
  const c = div("card" + (wide ? " wide" : ""), parent);
  const h = document.createElement("h2");
  h.textContent = title;
  c.appendChild(h);
  if (desc) div("desc", c, desc);
  return c;
}

function tooltipFor(cardEl) {
  const tt = div("tooltip", cardEl);
  return {
    show(px, py, title, rows) {
      tt.replaceChildren();
      div("tt-title", tt, title);
      for (const r of rows) {
        const row = div("tt-row", tt);
        const key = div("tt-key", row);
        key.style.background = r.color ?? "transparent";
        div("tt-val", row, r.value);
        div("tt-name", row, r.name);
      }
      tt.style.display = "block";
      const cw = cardEl.clientWidth;
      const tw = tt.offsetWidth, th = tt.offsetHeight;
      let x = px + 14;
      if (x + tw > cw - 8) x = px - tw - 14;
      tt.style.left = Math.max(4, x) + "px";
      tt.style.top = Math.max(4, py - th / 2) + "px";
    },
    hide() {
      tt.style.display = "none";
    },
  };
}

function legend(cardEl, items, kind = "line") {
  const lg = div("legend", cardEl);
  for (const it of items) {
    const key = div("key", lg);
    const sw = div(kind === "line" ? "swatch-line" : "swatch-rect", key);
    sw.style.background = it.color;
    key.appendChild(document.createTextNode(it.name));
  }
  return lg;
}

function attachTable(cardEl, columns, rows) {
  const details = document.createElement("details");
  details.className = "table-view";
  const summary = document.createElement("summary");
  summary.textContent = "Data table";
  details.appendChild(summary);
  const scroll = div("scroll", details);
  const table = document.createElement("table");
  const thead = document.createElement("thead");
  const trh = document.createElement("tr");
  for (const c of columns) {
    const th = document.createElement("th");
    th.textContent = c;
    trh.appendChild(th);
  }
  thead.appendChild(trh);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  for (const r of rows) {
    const tr = document.createElement("tr");
    for (const cell of r) {
      const td = document.createElement("td");
      td.textContent = cell;
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  scroll.appendChild(table);
  cardEl.appendChild(details);
}

// ---------- charts ----------
const MARGIN = { t: 10, r: 60, b: 24, l: 52 };

function chartFrame(cardEl, height) {
  const wrap = div("chart", cardEl);
  const width = Math.max(280, cardEl.clientWidth - 32);
  const svg = el(
    "svg",
    { viewBox: `0 0 ${width} ${height}`, width, height },
    wrap,
  );
  return { svg, width, height };
}

function yAxis(svg, ticks, yScale, x0, x1, fmt, zeroLine = false) {
  for (const t of ticks) {
    const y = yScale(t);
    el("line", {
      x1: x0,
      x2: x1,
      y1: y,
      y2: y,
      class: t === 0 && zeroLine ? "baseline" : "gridline",
    }, svg);
    const label = el(
      "text",
      { x: x0 - 6, y: y + 3, "text-anchor": "end" },
      svg,
    );
    label.textContent = fmt(t);
  }
}

function xDateTicks(svg, dates, xScale, yBase) {
  const step = Math.max(1, Math.ceil(dates.length / 6));
  for (let i = 0; i < dates.length; i += step) {
    const t = el("text", {
      x: xScale(i),
      y: yBase + 16,
      "text-anchor": "middle",
    }, svg);
    t.textContent = fmtDate(dates[i]);
  }
}

/* Multi-series line chart with crosshair tooltip.
   opts: { dates, series:[{name,color,values}], yFmt, height, yDomain, zeroLine, endLabel } */
function lineChart(cardEl, opts) {
  const height = opts.height ?? 230;
  const { svg, width } = chartFrame(cardEl, height);
  const x0 = MARGIN.l,
    x1 = width - MARGIN.r,
    y0 = MARGIN.t,
    y1 = height - MARGIN.b;
  const dates = opts.dates;

  let vals = opts.series.flatMap((s) => s.values).filter((v) => v != null);
  if (opts.yDomain) vals = vals.concat(opts.yDomain);
  let min = Math.min(...vals), max = Math.max(...vals);
  if (opts.zeroLine) {
    min = Math.min(min, 0);
    max = Math.max(max, 0);
  }
  const pad = (max - min) * 0.08 || 1;
  min -= pad;
  max += pad;
  const ticks = niceTicks(min, max, 4);

  const xScale = (i) =>
    dates.length === 1
      ? (x0 + x1) / 2
      : x0 + (i / (dates.length - 1)) * (x1 - x0);
  const yScale = (v) => y1 - ((v - min) / (max - min)) * (y1 - y0);

  yAxis(svg, ticks, yScale, x0, x1, opts.yFmt, opts.zeroLine);
  el("line", { x1: x0, x2: x1, y1: y1, y2: y1, class: "baseline" }, svg);
  xDateTicks(svg, dates, xScale, y1);

  const endpoints = [];
  for (const s of opts.series) {
    let d = "", pen = false;
    s.values.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += (pen ? "L" : "M") + xScale(i).toFixed(1) + " " +
        yScale(v).toFixed(1);
      pen = true;
    });
    el("path", {
      d,
      fill: "none",
      stroke: s.color,
      "stroke-width": 2,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    }, svg);
    for (let i = s.values.length - 1; i >= 0; i--) {
      if (s.values[i] != null) {
        el("circle", {
          cx: xScale(i),
          cy: yScale(s.values[i]),
          r: 4,
          fill: s.color,
          stroke: surface(),
          "stroke-width": 2,
        }, svg);
        endpoints.push({
          y: yScale(s.values[i]),
          text: opts.yFmt(s.values[i]),
        });
        break;
      }
    }
  }
  // Direct end labels — but when endpoints converge, later series (the accent)
  // wins and the earlier label falls back to legend + tooltip.
  if (opts.endLabel !== false) {
    for (let i = 0; i < endpoints.length; i++) {
      const clash = endpoints.some((other, j) =>
        j > i && Math.abs(other.y - endpoints[i].y) < 13
      );
      if (clash) continue;
      const t = el("text", {
        x: x1 + 6,
        y: endpoints[i].y + 3,
        class: "direct",
      }, svg);
      t.textContent = endpoints[i].text;
    }
  }

  // crosshair + tooltip
  const tt = tooltipFor(cardEl);
  const cross = el("line", {
    y1: y0,
    y2: y1,
    class: "crosshair",
    visibility: "hidden",
  }, svg);
  const hit = el("rect", {
    x: x0,
    y: y0,
    width: x1 - x0,
    height: y1 - y0,
    fill: "transparent",
  }, svg);
  hit.addEventListener("pointermove", (ev) => {
    const rect = svg.getBoundingClientRect();
    const px = (ev.clientX - rect.left) * (width / rect.width);
    const i = Math.max(
      0,
      Math.min(
        dates.length - 1,
        Math.round((px - x0) / ((x1 - x0) / Math.max(1, dates.length - 1))),
      ),
    );
    cross.setAttribute("x1", xScale(i));
    cross.setAttribute("x2", xScale(i));
    cross.setAttribute("visibility", "visible");
    const rows = opts.series
      .filter((s) => s.values[i] != null)
      .map((s) => ({
        color: s.color,
        value: opts.yFmt(s.values[i]),
        name: s.name,
      }));
    const cardRect = cardEl.getBoundingClientRect();
    tt.show(
      ev.clientX - cardRect.left,
      ev.clientY - cardRect.top,
      opts.dateFmt ? opts.dateFmt(dates[i]) : fmtDateY(dates[i]),
      rows,
    );
  });
  hit.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    tt.hide();
  });

  if (opts.series.length >= 2) legend(cardEl, opts.series, "line");
}

/* Column chart. opts: { labels, values, color, yFmt, height, capLabels } */
function barChart(cardEl, opts) {
  const height = opts.height ?? 220;
  const { svg, width } = chartFrame(cardEl, height);
  const x0 = MARGIN.l, x1 = width - 16, y0 = MARGIN.t, y1 = height - MARGIN.b;
  const n = opts.labels.length;
  const max = Math.max(...opts.values.filter((v) => v != null), 0);
  const min = Math.min(...opts.values.filter((v) => v != null), 0);
  const ticks = niceTicks(min, max * 1.1 || 1, 4);
  const lo = Math.min(min, ticks[0]),
    hi = Math.max(max * 1.05, ticks[ticks.length - 1]);
  const yScale = (v) => y1 - ((v - lo) / (hi - lo)) * (y1 - y0);
  yAxis(svg, ticks, yScale, x0, x1, opts.yFmt);
  el("line", {
    x1: x0,
    x2: x1,
    y1: yScale(0),
    y2: yScale(0),
    class: "baseline",
  }, svg);

  const band = (x1 - x0) / n;
  const bw = Math.min(24, band - 4);
  const tt = tooltipFor(cardEl);

  opts.values.forEach((v, i) => {
    const cx = x0 + band * i + band / 2;
    const lbl = el("text", { x: cx, y: y1 + 16, "text-anchor": "middle" }, svg);
    lbl.textContent = opts.labels[i];
    if (v == null) return;
    const top = yScale(Math.max(0, v)), bot = yScale(Math.min(0, v));
    const h = Math.max(1, bot - top);
    const r = Math.min(4, h);
    // rounded data-end, square baseline
    const x = cx - bw / 2;
    const d = v >= 0
      ? `M${x} ${bot} V${top + r} Q${x} ${top} ${x + r} ${top} H${
        x + bw - r
      } Q${x + bw} ${top} ${x + bw} ${top + r} V${bot} Z`
      : `M${x} ${top} V${bot - r} Q${x} ${bot} ${x + r} ${bot} H${
        x + bw - r
      } Q${x + bw} ${bot} ${x + bw} ${bot - r} V${top} Z`;
    const bar = el("path", { d, fill: opts.color }, svg);
    if (opts.capLabels) {
      const t = el("text", {
        x: cx,
        y: top - 5,
        "text-anchor": "middle",
        class: "direct",
      }, svg);
      t.textContent = opts.yFmt(v);
    }
    const hit = el("rect", {
      x: x0 + band * i,
      y: y0,
      width: band,
      height: y1 - y0,
      fill: "transparent",
    }, svg);
    hit.addEventListener("pointermove", (ev) => {
      bar.setAttribute("fill-opacity", "0.8");
      const cardRect = cardEl.getBoundingClientRect();
      tt.show(
        ev.clientX - cardRect.left,
        ev.clientY - cardRect.top,
        opts.labels[i],
        [
          {
            color: opts.color,
            value: opts.yFmt(v),
            name: opts.seriesName ?? "",
          },
        ],
      );
    });
    hit.addEventListener("pointerleave", () => {
      bar.removeAttribute("fill-opacity");
      tt.hide();
    });
  });
}

/* Week x weekday heatmap. opts: { rowLabels, values(r x 7), fmt } */
function heatmap(cardEl, opts) {
  const rows = opts.rowLabels.length;
  const cellH = 16, gap = 2, top = 22;
  const height = top + rows * (cellH + gap) + 8;
  const { svg, width } = chartFrame(cardEl, height);
  const x0 = 64, x1 = width - 8;
  const cellW = (x1 - x0 - 6 * gap) / 7;

  const flat = opts.values.flat().filter((v) => v != null);
  const lo = Math.min(...flat), hi = Math.max(...flat);
  const colorFor = (v) => {
    const t = hi === lo ? 0.5 : (v - lo) / (hi - lo);
    return SEQ_RAMP[Math.round(t * (SEQ_RAMP.length - 1))];
  };

  WEEKDAYS.forEach((d, c) => {
    const t = el("text", {
      x: x0 + c * (cellW + gap) + cellW / 2,
      y: 12,
      "text-anchor": "middle",
    }, svg);
    t.textContent = d.slice(0, 3);
  });

  const tt = tooltipFor(cardEl);
  opts.rowLabels.forEach((rl, r) => {
    const y = top + r * (cellH + gap);
    if (r % 4 === 0) {
      const t = el("text", {
        x: x0 - 8,
        y: y + cellH - 4,
        "text-anchor": "end",
      }, svg);
      t.textContent = fmtDate(rl);
    }
    for (let c = 0; c < 7; c++) {
      const v = opts.values[r][c];
      const x = x0 + c * (cellW + gap);
      if (v == null) {
        el("rect", {
          x,
          y,
          width: cellW,
          height: cellH,
          rx: 3,
          fill: "none",
          stroke: "var(--grid)",
        }, svg);
        continue;
      }
      const cell = el("rect", {
        x,
        y,
        width: cellW,
        height: cellH,
        rx: 3,
        fill: colorFor(v),
      }, svg);
      cell.addEventListener("pointermove", (ev) => {
        cell.setAttribute("stroke", dark() ? "#fff" : "#0b0b0b");
        const cardRect = cardEl.getBoundingClientRect();
        tt.show(
          ev.clientX - cardRect.left,
          ev.clientY - cardRect.top,
          `${WEEKDAYS[c]}, week of ${fmtDate(rl)}`,
          [
            {
              color: colorFor(v),
              value: opts.fmt(v),
              name: opts.seriesName ?? "",
            },
          ],
        );
      });
      cell.addEventListener("pointerleave", () => {
        cell.removeAttribute("stroke");
        tt.hide();
      });
    }
  });
}

/* Scatter with nearest-point hover.
   opts: { points:[{x,y,title,sub}], color, xFmt, yFmt, xLabel, height } */
function scatter(cardEl, opts) {
  const height = opts.height ?? 240;
  const { svg, width } = chartFrame(cardEl, height);
  const x0 = MARGIN.l, x1 = width - 16, y0 = MARGIN.t, y1 = height - 30;
  const pts = opts.points.filter((p) => p.x != null && p.y != null);
  if (pts.length === 0) return;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const xmin = Math.min(...xs), xmax = Math.max(...xs);
  const ymin = Math.min(...ys), ymax = Math.max(...ys);
  const xpad = (xmax - xmin) * 0.06 || 0.5, ypad = (ymax - ymin) * 0.08 || 1;
  const xScale = (v) =>
    x0 + ((v - (xmin - xpad)) / ((xmax + xpad) - (xmin - xpad))) * (x1 - x0);
  const yScale = (v) =>
    y1 - ((v - (ymin - ypad)) / ((ymax + ypad) - (ymin - ypad))) * (y1 - y0);

  yAxis(svg, niceTicks(ymin, ymax, 4), yScale, x0, x1, opts.yFmt);
  el("line", { x1: x0, x2: x1, y1: y1, y2: y1, class: "baseline" }, svg);
  for (const t of niceTicks(xmin, xmax, 5)) {
    const lbl = el("text", {
      x: xScale(t),
      y: y1 + 16,
      "text-anchor": "middle",
    }, svg);
    lbl.textContent = opts.xFmt(t);
  }
  const xl = el("text", {
    x: (x0 + x1) / 2,
    y: height - 2,
    "text-anchor": "middle",
  }, svg);
  xl.textContent = opts.xLabel;

  const dots = pts.map((p) =>
    el("circle", {
      cx: xScale(p.x),
      cy: yScale(p.y),
      r: 4,
      fill: opts.color,
      stroke: surface(),
      "stroke-width": 2,
    }, svg)
  );

  const tt = tooltipFor(cardEl);
  let hot = null;
  svg.addEventListener("pointermove", (ev) => {
    const rect = svg.getBoundingClientRect();
    const px = (ev.clientX - rect.left) * (width / rect.width);
    const py = (ev.clientY - rect.top) * (height / rect.height);
    let best = -1, bestD = Infinity;
    pts.forEach((p, i) => {
      const d = (xScale(p.x) - px) ** 2 + (yScale(p.y) - py) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    if (hot !== null) dots[hot].setAttribute("r", 4);
    if (best < 0 || bestD > 40 ** 2) {
      tt.hide();
      hot = null;
      return;
    }
    hot = best;
    dots[best].setAttribute("r", 6);
    const p = pts[best];
    const cardRect = cardEl.getBoundingClientRect();
    tt.show(ev.clientX - cardRect.left, ev.clientY - cardRect.top, p.title, [
      { color: opts.color, value: opts.yFmt(p.y), name: "sales" },
      {
        color: "transparent",
        value: opts.xFmt(p.x),
        name: p.sub ?? opts.xLabel,
      },
    ]);
  });
  svg.addEventListener("pointerleave", () => {
    if (hot !== null) dots[hot].setAttribute("r", 4);
    tt.hide();
    hot = null;
  });
}

/* Two stacked panes sharing an x axis: sales line over precip columns.
   Avoids a dual-axis chart; each pane keeps its own scale. */
function dualPanel(cardEl, opts) {
  const height = opts.height ?? 300;
  const { svg, width } = chartFrame(cardEl, height);
  const x0 = MARGIN.l, x1 = width - MARGIN.r;
  const split = Math.round(height * 0.58);
  const panes = [
    { y0: MARGIN.t, y1: split - 10, s: opts.top },
    { y0: split + 8, y1: height - MARGIN.b, s: opts.bottom },
  ];
  const dates = opts.dates;
  const xScale = (i) =>
    dates.length === 1
      ? (x0 + x1) / 2
      : x0 + (i / (dates.length - 1)) * (x1 - x0);
  const scales = [];

  for (const pane of panes) {
    const vals = pane.s.values.filter((v) => v != null);
    let min = Math.min(...vals, 0), max = Math.max(...vals, 1);
    const pad = (max - min) * 0.08 || 1;
    max += pad;
    const yScale = (v) =>
      pane.y1 - ((v - min) / (max - min)) * (pane.y1 - pane.y0);
    scales.push(yScale);
    const ticks = niceTicks(min, max, 3);
    yAxis(svg, ticks, yScale, x0, x1, pane.s.yFmt);
    el(
      "line",
      { x1: x0, x2: x1, y1: pane.y1, y2: pane.y1, class: "baseline" },
      svg,
    );
  }
  xDateTicks(svg, dates, xScale, panes[1].y1);

  // top: line
  {
    const s = opts.top, yScale = scales[0];
    let d = "", pen = false;
    s.values.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += (pen ? "L" : "M") + xScale(i).toFixed(1) + " " +
        yScale(v).toFixed(1);
      pen = true;
    });
    el("path", {
      d,
      fill: "none",
      stroke: s.color,
      "stroke-width": 2,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    }, svg);
  }
  // bottom: thin columns
  {
    const s = opts.bottom, yScale = scales[1];
    const bw = Math.min(6, Math.max(1.5, (x1 - x0) / dates.length - 2));
    s.values.forEach((v, i) => {
      if (v == null || v === 0) return;
      const top = yScale(v);
      el("rect", {
        x: xScale(i) - bw / 2,
        y: top,
        width: bw,
        height: panes[1].y1 - top,
        rx: 1.5,
        fill: s.color,
      }, svg);
    });
  }

  const tt = tooltipFor(cardEl);
  const cross = el("line", {
    y1: panes[0].y0,
    y2: panes[1].y1,
    class: "crosshair",
    visibility: "hidden",
  }, svg);
  const hit = el("rect", {
    x: x0,
    y: panes[0].y0,
    width: x1 - x0,
    height: panes[1].y1 - panes[0].y0,
    fill: "transparent",
  }, svg);
  hit.addEventListener("pointermove", (ev) => {
    const rect = svg.getBoundingClientRect();
    const px = (ev.clientX - rect.left) * (width / rect.width);
    const i = Math.max(
      0,
      Math.min(
        dates.length - 1,
        Math.round((px - x0) / ((x1 - x0) / Math.max(1, dates.length - 1))),
      ),
    );
    cross.setAttribute("x1", xScale(i));
    cross.setAttribute("x2", xScale(i));
    cross.setAttribute("visibility", "visible");
    const rows = [];
    if (opts.top.values[i] != null) {
      rows.push({
        color: opts.top.color,
        value: opts.top.yFmt(opts.top.values[i]),
        name: opts.top.name,
      });
    }
    if (opts.bottom.values[i] != null) {
      rows.push({
        color: opts.bottom.color,
        value: opts.bottom.yFmt(opts.bottom.values[i]),
        name: opts.bottom.name,
      });
    }
    const cardRect = cardEl.getBoundingClientRect();
    tt.show(
      ev.clientX - cardRect.left,
      ev.clientY - cardRect.top,
      fmtDateY(dates[i]),
      rows,
    );
  });
  hit.addEventListener("pointerleave", () => {
    cross.setAttribute("visibility", "hidden");
    tt.hide();
  });

  legend(cardEl, [
    { name: opts.top.name, color: opts.top.color },
    { name: opts.bottom.name, color: opts.bottom.color },
  ]);
}

// ---------- state & data ----------
const state = {
  data: null,
  weather: null,
  weatherError: null,
  tab: "overview",
  rangeDays: 0,
  group: "Food",
};

function filteredDaily() {
  const daily = state.data.daily;
  if (state.rangeDays === 0 || daily.length === 0) return daily;
  const maxDate = daily[daily.length - 1].date;
  const cutoff = new Date(maxDate + "T12:00:00Z");
  cutoff.setUTCDate(cutoff.getUTCDate() - state.rangeDays);
  const c = cutoff.toISOString().slice(0, 10);
  return daily.filter((d) => d.date >= c);
}
function filteredWeekly(rows, dateKey) {
  if (state.rangeDays === 0 || rows.length === 0) return rows;
  const all = state.data.daily;
  const maxDate = all[all.length - 1].date;
  const cutoff = new Date(maxDate + "T12:00:00Z");
  cutoff.setUTCDate(cutoff.getUTCDate() - state.rangeDays);
  const c = cutoff.toISOString().slice(0, 10);
  return rows.filter((r) => r[dateKey] >= c);
}

function mondayOf(iso) {
  const d = new Date(iso + "T12:00:00Z");
  const shift = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - shift);
  return d.toISOString().slice(0, 10);
}

// ---------- tabs ----------
function renderOverview(root) {
  root.replaceChildren();
  const weekly = filteredWeekly(state.data.weekly, "weekEnd");
  const catGP = filteredWeekly(state.data.categoryGP, "weekEnding");
  if (weekly.length === 0) {
    div("notice", root, "No weekly scorecard rows in this date range.");
    return;
  }

  // KPI tiles: latest week vs the one before
  const last = weekly[weekly.length - 1];
  const prev = weekly.length > 1 ? weekly[weekly.length - 2] : null;
  const kpis = div("kpis", root);
  const tile = (label, value, delta, upIsGood) => {
    const t = div("tile", kpis);
    div("label", t, label);
    div("value", t, value);
    if (delta != null && prev) {
      const up = delta >= 0;
      const cls = (up === upIsGood) ? "up" : "down";
      div(
        `delta ${cls}`,
        t,
        `${up ? "▲" : "▼"} ${Math.abs(delta).toFixed(1)}${
          label.includes("%") ? " pts" : "%"
        } vs prior week`,
      );
    }
    return t;
  };
  const pctChange = (a, b) =>
    (a != null && b) ? ((a - b) / Math.abs(b)) * 100 : null;
  tile(
    "Net sales (last week)",
    fmtMoney0(last.netSales),
    pctChange(last.netSales, prev?.netSales),
    true,
  );
  tile(
    "Gross margin %",
    fmtPct1(last.grossMarginPct),
    prev ? last.grossMarginPct - prev.grossMarginPct : null,
    true,
  );
  tile(
    "COGS %",
    fmtPct1(last.cogsPct),
    prev ? last.cogsPct - prev.cogsPct : null,
    false,
  );
  tile(
    "Labor %",
    fmtPct1(last.laborPct),
    prev ? last.laborPct - prev.laborPct : null,
    false,
  );
  tile(
    "Customers",
    (last.customers ?? 0).toLocaleString("en-US"),
    pctChange(last.customers, prev?.customers),
    true,
  );

  renderMarginTargets(root);

  const grid = div("grid two", root);
  const dates = weekly.map((w) => w.weekEnd);

  {
    const c = card(
      grid,
      "Weekly net sales",
      "Total net sales per week (week ending date).",
    );
    lineChart(c, {
      dates,
      series: [{
        name: "Net sales",
        color: groupColor("Food"),
        values: weekly.map((w) => w.netSales),
      }],
      yFmt: fmtMoneyK,
    });
    attachTable(
      c,
      ["Week ending", "Net sales", "Customers", "Avg ticket"],
      weekly.map((
        w,
      ) => [
        fmtDateY(w.weekEnd),
        fmtMoney(w.netSales),
        String(w.customers ?? "—"),
        fmtMoney(w.avgTicket),
      ]),
    );
  }
  {
    const c = card(
      grid,
      "Gross margin trend",
      "Weekly GP% bounces with invoice timing — the 4-week average is the honest read.",
    );
    lineChart(c, {
      dates,
      series: [
        {
          name: "Weekly GP%",
          color: deEmphasis(),
          values: weekly.map((w) => w.grossMarginPct),
        },
        {
          name: "4-week avg GP%",
          color: groupColor("Food"),
          values: weekly.map((w) => w.rolling4wkGpPct),
        },
      ],
      yFmt: fmtPct1,
      zeroLine: true,
    });
    attachTable(
      c,
      ["Week ending", "GP%", "4-wk GP%", "COGS%", "Labor%", "Prime cost %"],
      weekly.map((
        w,
      ) => [
        fmtDateY(w.weekEnd),
        fmtPct1(w.grossMarginPct),
        fmtPct1(w.rolling4wkGpPct),
        fmtPct1(w.cogsPct),
        fmtPct1(w.laborPct),
        fmtPct1(w.primeCostPct),
      ]),
    );
  }

  // Category GP% small multiples, shared y
  const cats = [...new Set(catGP.map((r) => r.category))];
  if (cats.length > 0) {
    const wrap = card(
      root,
      "Category margins (4-week average GP%)",
      "Gray = weekly GP% (noisy). Colored = 4-week average. Same scale on every panel.",
    );
    wrap.classList.add("wide");
    wrap.style.marginTop = "12px";
    const mgrid = div("grid two", wrap);
    const allVals = catGP.flatMap((r) => [r.gpPct, r.rolling4wkGpPct]).filter((
      v,
    ) => v != null);
    const yDomain = [Math.min(...allVals), Math.max(...allVals)];
    for (const cat of cats) {
      const rows = catGP.filter((r) => r.category === cat);
      const c = card(mgrid, cat, null);
      lineChart(c, {
        dates: rows.map((r) => r.weekEnding),
        series: [
          {
            name: "Weekly GP%",
            color: deEmphasis(),
            values: rows.map((r) => r.gpPct),
          },
          {
            name: "4-wk avg",
            color: groupColor(cat),
            values: rows.map((r) => r.rolling4wkGpPct),
          },
        ],
        yFmt: fmtPct1,
        yDomain,
        zeroLine: true,
        height: 170,
      });
    }
    attachTable(
      wrap,
      ["Week ending", "Category", "Sales", "COGS", "GP", "GP%", "4-wk GP%"],
      catGP.map((
        r,
      ) => [
        fmtDateY(r.weekEnding),
        r.category,
        fmtMoney(r.sales),
        fmtMoney(r.cogs),
        fmtMoney(r.grossProfit),
        fmtPct1(r.gpPct),
        fmtPct1(r.rolling4wkGpPct),
      ]),
    );
  }
}

/* "Where to gain margin" — each category's current 4-week GP% vs the best
   4-week GP% it has ever held, priced out in $/week at recent sales volume.
   Uses the full history (not the date filter): the best-ever mark is a
   benchmark, not a trend. */
function renderMarginTargets(root) {
  const catGP = state.data.categoryGP;
  const cats = [...new Set(catGP.map((r) => r.category))];
  const opps = [];
  for (const cat of cats) {
    const rows = catGP.filter((r) => r.category === cat);
    const rolling = rows.filter((r) => r.rolling4wkGpPct != null);
    if (rolling.length === 0) continue;
    const current = rolling[rolling.length - 1];
    const best = rolling.reduce((a, b) =>
      b.rolling4wkGpPct > a.rolling4wkGpPct ? b : a
    );
    const recent = rows.slice(-4);
    const avgSales = recent.reduce((s, r) => s + (r.sales ?? 0), 0) /
      recent.length;
    const gapPts = best.rolling4wkGpPct - current.rolling4wkGpPct;
    opps.push({
      cat,
      current: current.rolling4wkGpPct,
      best: best.rolling4wkGpPct,
      bestWeek: best.weekEnding,
      avgSales,
      gapPts,
      gain: Math.max(0, (gapPts / 100) * avgSales),
    });
  }
  if (opps.length === 0) return;
  opps.sort((a, b) => b.gain - a.gain);
  const total = opps.reduce((s, o) => s + o.gain, 0);

  const c = card(
    root,
    "Where to gain margin",
    "Each category's margin today vs the best 4-week run it has already proven it can do, priced at recent sales volume. Chase the top rows first — invoice timing moves these numbers, so treat them as direction, not gospel.",
  );
  c.classList.add("wide");
  c.style.marginBottom = "12px";

  const headline = div("opps-headline", c);
  const strong = document.createElement("strong");
  strong.textContent = fmtMoney0(total) + "/week";
  headline.append(
    "≈ ",
    strong,
    " of gross profit available if every category got back to its own best 4-week margin.",
  );

  const table = document.createElement("table");
  table.className = "opps";
  const thead = document.createElement("thead");
  const trh = document.createElement("tr");
  for (
    const h of [
      "Category",
      "Sales/wk (last 4)",
      "GP% now (4-wk)",
      "Best 4-wk GP%",
      "Worth chasing",
    ]
  ) {
    const th = document.createElement("th");
    th.textContent = h;
    trh.appendChild(th);
  }
  thead.appendChild(trh);
  table.appendChild(thead);
  const tbody = document.createElement("tbody");
  for (const o of opps) {
    const tr = document.createElement("tr");
    const tdCat = document.createElement("td");
    const key = document.createElement("span");
    key.className = "cat-key";
    key.style.background = groupColor(o.cat);
    tdCat.append(key, o.cat);
    const cells = [
      fmtMoney0(o.avgSales),
      fmtPct1(o.current),
      `${fmtPct1(o.best)} (${fmtDate(o.bestWeek)})`,
    ].map((v) => {
      const td = document.createElement("td");
      td.textContent = v;
      return td;
    });
    const tdGain = document.createElement("td");
    tdGain.className = "opp-gain";
    if (o.gapPts < 1) {
      const span = document.createElement("span");
      span.className = "at-best";
      span.textContent = "✓ at its best";
      tdGain.appendChild(span);
    } else {
      tdGain.textContent = "+" + fmtMoney0(o.gain) + "/wk";
    }
    tr.append(tdCat, ...cells, tdGain);
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  const scroll = div("", c);
  scroll.style.overflowX = "auto";
  scroll.appendChild(table);
}

function renderDow(root) {
  root.replaceChildren();
  const daily = filteredDaily().filter((d) => !d.closed);
  if (daily.length === 0) {
    div("notice", root, "No daily rows in this date range.");
    return;
  }
  const g = state.group;
  const color = groupColor(g);
  const val = (d) => g === "Gross" ? d.grossSales : d.groups[g];

  const grid = div("grid two", root);

  // weekday averages
  {
    const c = card(
      grid,
      `Average ${label(g)} by day of week`,
      "Open days only, within the selected range.",
    );
    const avgs = WEEKDAYS.map((wd) => {
      const rows = daily.filter((d) => d.weekday === wd);
      if (rows.length === 0) return null;
      return rows.reduce((s, d) => s + (val(d) ?? 0), 0) / rows.length;
    });
    barChart(c, {
      labels: WEEKDAYS.map((w) => w.slice(0, 3)),
      values: avgs,
      color,
      yFmt: fmtMoney0,
      capLabels: true,
      seriesName: label(g),
    });
    attachTable(
      c,
      ["Weekday", "Average", "Days counted"],
      WEEKDAYS.map((wd, i) => {
        const n = daily.filter((d) => d.weekday === wd).length;
        return [wd, fmtMoney(avgs[i]), String(n)];
      }),
    );
  }

  // heatmap weeks x weekdays
  {
    const c = card(
      grid,
      `${label(g)} heat map`,
      "Each row is a week; darker = higher sales. Empty cells were closed days.",
    );
    const weekStarts = [...new Set(daily.map((d) => mondayOf(d.date)))].sort();
    const values = weekStarts.map((ws) => {
      return WEEKDAYS.map((wd) => {
        const row = daily.find((d) =>
          mondayOf(d.date) === ws && d.weekday === wd
        );
        return row ? val(row) : null;
      });
    });
    heatmap(c, {
      rowLabels: weekStarts,
      values,
      fmt: fmtMoney,
      seriesName: label(g),
    });
    attachTable(
      c,
      ["Week of", ...WEEKDAYS.map((w) => w.slice(0, 3))],
      weekStarts.map((ws, r) => [
        fmtDateY(ws),
        ...values[r].map((v) => v == null ? "—" : fmtMoney0(v)),
      ]),
    );
  }

  // small multiples: each weekday over time
  {
    const wrap = card(
      root,
      `Every ${label(g)} weekday, week over week`,
      "One panel per weekday — what all the Sundays (or Fridays) are doing over time. Same scale on every panel.",
    );
    wrap.classList.add("wide");
    wrap.style.marginTop = "12px";
    const mgrid = div("grid two", wrap);
    const allVals = daily.map(val).filter((v) => v != null);
    const yDomain = [0, Math.max(...allVals)];
    for (const wd of WEEKDAYS) {
      const rows = daily.filter((d) => d.weekday === wd);
      if (rows.length < 2) continue;
      const c = card(mgrid, wd + "s", null);
      lineChart(c, {
        dates: rows.map((r) => r.date),
        series: [{ name: label(g), color, values: rows.map(val) }],
        yFmt: fmtMoneyK,
        yDomain,
        height: 150,
      });
    }
    attachTable(
      wrap,
      ["Date", "Weekday", label(g)],
      daily.map((d) => [fmtDateY(d.date), d.weekday, fmtMoney(val(d))]),
    );
  }
}

function label(g) {
  return g === "Gross" ? "gross sales" : g + " sales";
}

function renderWeather(root) {
  root.replaceChildren();
  const daily = filteredDaily().filter((d) => !d.closed);
  const g = state.group;
  const color = groupColor(g);
  const val = (d) => g === "Gross" ? d.grossSales : d.groups[g];

  if (!state.weather) {
    div("notice", root, "Loading weather data…");
    return;
  }
  if (state.weatherError && Object.keys(state.weather).length === 0) {
    div(
      "notice",
      root,
      "Weather data unavailable (offline?). Error: " + state.weatherError,
    );
    return;
  }

  const joined = daily
    .map((d) => ({ ...d, wx: state.weather[d.date] }))
    .filter((d) => d.wx && d.wx.tmax != null);
  if (joined.length === 0) {
    div("notice", root, "No overlapping weather data for this range.");
    return;
  }

  const loc = state.data.config.location;
  div(
    "notice",
    root,
    `Daily weather for ${loc.label} from Open-Meteo. Correlation is not causation — with this many overlapping factors (payday, season, events), treat anything under "strong" as a hint, not a finding.`,
  );

  // correlations
  const sales = joined.map(val);
  const rRain = pearson(joined.map((d) => d.wx.precip), sales);
  const rTemp = pearson(joined.map((d) => d.wx.tmax), sales);
  const kpis = div("kpis", root);
  const rTile = (labelText, r, n) => {
    const t = div("tile", kpis);
    div("label", t, labelText);
    div("value", t, r.r == null ? "—" : r.r.toFixed(2));
    div("delta", t, `${describeR(r.r)} · ${n} days`);
  };
  rTile(`Rain vs ${label(g)} (r)`, rRain, rRain.n);
  rTile(`High temp vs ${label(g)} (r)`, rTemp, rTemp.n);

  // timeline: sales over precip
  {
    const c = card(
      root,
      `${label(g)} vs daily rain`,
      "Two panels, one timeline — spikes and dips line up vertically with rainy days.",
    );
    c.classList.add("wide");
    dualPanel(c, {
      dates: joined.map((d) => d.date),
      top: { name: label(g), color, values: sales, yFmt: fmtMoneyK },
      bottom: {
        name: "precipitation",
        color: PRECIP_COLOR[dark() ? 1 : 0],
        values: joined.map((d) => d.wx.precip),
        yFmt: fmtIn,
      },
    });
    attachTable(
      c,
      ["Date", "Weekday", label(g), "Rain", "High", "Low"],
      joined.map((
        d,
      ) => [
        fmtDateY(d.date),
        d.weekday,
        fmtMoney(val(d)),
        fmtIn(d.wx.precip),
        fmtF(d.wx.tmax),
        fmtF(d.wx.tmin),
      ]),
    );
  }

  const grid = div("grid two", root);
  grid.style.marginTop = "12px";
  {
    const c = card(grid, `Rain vs ${label(g)}`, "Each dot is one open day.");
    scatter(c, {
      points: joined.map((d) => ({
        x: d.wx.precip,
        y: val(d),
        title: `${fmtDateY(d.date)} (${d.weekday})`,
        sub: "rain",
      })),
      color,
      xFmt: fmtIn,
      yFmt: fmtMoneyK,
      xLabel: "precipitation (in)",
    });
  }
  {
    const c = card(
      grid,
      `High temperature vs ${label(g)}`,
      "Each dot is one open day.",
    );
    scatter(c, {
      points: joined.map((d) => ({
        x: d.wx.tmax,
        y: val(d),
        title: `${fmtDateY(d.date)} (${d.weekday})`,
        sub: "high temp",
      })),
      color,
      xFmt: fmtF,
      yFmt: fmtMoneyK,
      xLabel: "daily high (°F)",
    });
  }

  // rainy days ranked: which rainy days still sold well?
  {
    const RAIN_MIN = 0.1;
    const rainy = joined.filter((d) => (d.wx.precip ?? 0) >= RAIN_MIN);
    const c = card(
      root,
      `Rainy days, ranked by ${label(g)}`,
      `Days with ≥ ${RAIN_MIN}" of rain, best sales first — compare each day against its weekday average to see which rainy days beat the odds.`,
    );
    c.classList.add("wide");
    c.style.marginTop = "12px";
    const avgByWd = {};
    for (const wd of WEEKDAYS) {
      const rows = daily.filter((d) => d.weekday === wd);
      avgByWd[wd] = rows.length
        ? rows.reduce((s, d) => s + (val(d) ?? 0), 0) / rows.length
        : null;
    }
    const rows = rainy
      .sort((a, b) => (val(b) ?? 0) - (val(a) ?? 0))
      .map((d) => {
        const avg = avgByWd[d.weekday];
        const diff = avg ? ((val(d) - avg) / avg) * 100 : null;
        return [
          fmtDateY(d.date),
          d.weekday,
          fmtMoney(val(d)),
          fmtIn(d.wx.precip),
          fmtF(d.wx.tmax),
          avg == null ? "—" : fmtMoney0(avg),
          diff == null ? "—" : (diff >= 0 ? "+" : "") + diff.toFixed(0) + "%",
          d.notes || "",
        ];
      });
    if (rows.length === 0) {
      div("desc", c, "No rainy days in this range.");
    } else {
      const details = document.createElement("div");
      c.appendChild(details);
      attachTable(c, [
        "Date",
        "Weekday",
        label(g),
        "Rain",
        "High",
        `Weekday avg`,
        "vs avg",
        "Notes",
      ], rows);
      c.querySelector("details").open = true;
    }
  }
}

// ---------- shell ----------
function renderAll() {
  renderOverview(document.getElementById("tab-overview"));
  renderDow(document.getElementById("tab-dow"));
  renderWeather(document.getElementById("tab-weather"));
}

function updateSubtitle() {
  const { config, daily } = state.data;
  if (daily.length === 0) {
    document.getElementById("subtitle").textContent =
      "No data yet — click “Update data…” and upload your sheet exports.";
    return;
  }
  const open = daily.filter((d) => !d.closed);
  document.getElementById("subtitle").textContent = `${
    fmtDateY(daily[0].date)
  } – ${
    fmtDateY(daily[daily.length - 1].date)
  } · ${open.length} open days · ${config.location.label}`;
}

async function fetchData() {
  const res = await fetch("/api/data");
  state.data = await res.json();
}

async function fetchWeather() {
  try {
    const res = await fetch("/api/weather");
    const w = await res.json();
    state.weather = w.byDate ?? {};
    state.weatherError = w.error ?? null;
  } catch (err) {
    state.weather = {};
    state.weatherError = String(err);
  }
}

// The four known spreadsheet tabs, in the order shown in the dialog. Keys
// match the sheet ids the server reports in /api/data.
const SHEETS = [
  {
    id: "daily",
    label: "Daily Category Table",
    coverage: () => {
      const d = state.data.daily;
      return d.length ? "data through " + fmtDateY(d[d.length - 1].date) : null;
    },
    lastDate: () => state.data.daily.at(-1)?.date,
  },
  {
    id: "weekly",
    label: "Weekly Scorecard",
    coverage: () => {
      const w = state.data.weekly;
      return w.length
        ? "through week ending " + fmtDateY(w[w.length - 1].weekEnd)
        : null;
    },
    lastDate: () => state.data.weekly.at(-1)?.weekEnd,
  },
  {
    id: "categoryGP",
    label: "Category GP",
    coverage: () => {
      const c = state.data.categoryGP;
      return c.length
        ? "through week ending " + fmtDateY(c[c.length - 1].weekEnding)
        : null;
    },
    lastDate: () => state.data.categoryGP.at(-1)?.weekEnding,
  },
  {
    id: "ledger",
    label: "Ledger",
    coverage: () => "saved for later — not shown in charts yet",
    lastDate: () => null,
  },
];

function renderSheetStatus() {
  const list = document.getElementById("sheet-status");
  list.replaceChildren();
  const dailyLast = state.data.daily.at(-1)?.date;
  for (const sheet of SHEETS) {
    const info = state.data.sheets?.[sheet.id];
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.className = "sheet-name";
    name.textContent = sheet.label;
    const status = document.createElement("span");
    status.className = "sheet-info";
    if (!info || info.files.length === 0) {
      status.textContent = "no file yet";
      status.classList.add("stale");
    } else {
      let text = sheet.coverage() ?? "file present";
      // Flag weekly sheets that have fallen well behind the daily table.
      const last = sheet.lastDate();
      if (dailyLast && last) {
        const behindDays = Math.round(
          (Date.parse(dailyLast) - Date.parse(last)) / 86400000,
        );
        if (behindDays > 13) {
          text += ` — ${
            Math.floor(behindDays / 7)
          } weeks behind the daily table`;
          status.classList.add("stale");
        }
      }
      status.textContent = text;
    }
    li.append(name, status);
    list.appendChild(li);
  }
}

async function uploadFiles(files) {
  if (!files || files.length === 0) return;
  const results = document.getElementById("upload-results");
  results.replaceChildren();
  div("notice", results, "Uploading…");
  const fd = new FormData();
  for (const f of files) fd.append("files", f);
  try {
    const res = await fetch("/api/upload", { method: "POST", body: fd });
    if (!res.ok) throw new Error(`Upload failed (${res.status})`);
    const body = await res.json();
    results.replaceChildren();
    for (const r of body.results) {
      const n = div("notice" + (r.ok ? "" : " error"), results);
      n.textContent = `${r.name}: ${r.detail}`;
    }
    await fetchData();
    updateSubtitle();
    renderSheetStatus();
    renderAll();
    await fetchWeather();
    renderWeather(document.getElementById("tab-weather"));
  } catch (err) {
    results.replaceChildren();
    const n = div("notice error", results);
    n.textContent = String(err);
  }
}

function setupUpload() {
  const btn = document.getElementById("upload-btn");
  const dialog = document.getElementById("update-dialog");
  const input = document.getElementById("upload-input");
  const drop = document.getElementById("drop-zone");

  const open = () => {
    document.getElementById("upload-results").replaceChildren();
    renderSheetStatus();
    dialog.showModal();
  };
  btn.addEventListener("click", open);
  // Fresh install (no data yet) or explicit ?update deep link: open right away.
  if (
    new URLSearchParams(location.search).has("update") ||
    state.data.daily.length === 0
  ) open();
  // Open the picker with an explicit input.click(): the desktop webview does
  // not forward a <label>'s native activation to the file input, so relying
  // on the label alone leaves the click dead there. preventDefault stops the
  // label activation in regular browsers, which would open the picker twice.
  drop.addEventListener("click", (ev) => {
    ev.preventDefault();
    input.click();
  });
  input.addEventListener("change", async () => {
    await uploadFiles([...input.files]);
    input.value = "";
  });
  drop.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    drop.classList.add("dragging");
  });
  drop.addEventListener("dragleave", () => drop.classList.remove("dragging"));
  drop.addEventListener("drop", (ev) => {
    ev.preventDefault();
    drop.classList.remove("dragging");
    uploadFiles([...ev.dataTransfer.files]);
  });
}

function setupShell() {
  const { config } = state.data;

  const tabs = document.querySelectorAll("nav.tabs button");
  const selectTab = (name) => {
    state.tab = name;
    location.hash = name;
    tabs.forEach((x) =>
      x.setAttribute("aria-selected", String(x.dataset.tab === name))
    );
    for (const t of ["overview", "dow", "weather"]) {
      document.getElementById("tab-" + t).classList.toggle(
        "hidden",
        t !== state.tab,
      );
    }
  };
  tabs.forEach((b) =>
    b.addEventListener("click", () => selectTab(b.dataset.tab))
  );
  const initial = location.hash.slice(1);
  if (["dow", "weather"].includes(initial)) selectTab(initial);

  const presets = document.querySelectorAll("#range-presets button");
  presets.forEach((b) =>
    b.addEventListener("click", () => {
      state.rangeDays = Number(b.dataset.days);
      presets.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      renderAll();
    })
  );

  const sel = document.getElementById("group-select");
  const groups = Object.keys(config.groups);
  for (const g of [...groups, "Gross"]) {
    const o = document.createElement("option");
    o.value = g;
    o.textContent = g === "Gross" ? "Gross sales (everything)" : g;
    sel.appendChild(o);
  }
  sel.value = state.group;
  sel.addEventListener("change", () => {
    state.group = sel.value;
    renderAll();
  });

  let resizeTimer = null;
  addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(renderAll, 150);
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener(
    "change",
    renderAll,
  );
}

async function main() {
  await fetchData();
  setupShell();
  setupUpload();
  updateSubtitle();
  renderAll();
  await fetchWeather();
  renderWeather(document.getElementById("tab-weather"));
}

main();
