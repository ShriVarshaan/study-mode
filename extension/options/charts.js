// Hand-rolled SVG charts for the stats page. No libraries, no network.
import { dayKey, startOfDay, formatMinutes } from "../lib/time.js";

const SVG = "http://www.w3.org/2000/svg";
function el(name, attrs = {}, parent) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

/** Last `n` local days ending today, oldest first: [{ key, date }] */
export function lastDays(n, now = Date.now()) {
  const out = [];
  const d = new Date(startOfDay(now));
  d.setDate(d.getDate() - (n - 1));
  for (let i = 0; i < n; i++) {
    out.push({ key: dayKey(d.getTime()), date: new Date(d) });
    d.setDate(d.getDate() + 1);
  }
  return out;
}

const longDate = (d) => d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });

// ---------- tooltip ----------

function tooltip(host) {
  let tip = host.querySelector(".tip");
  if (!tip) {
    tip = document.createElement("div");
    tip.className = "tip";
    tip.setAttribute("role", "status");
    host.appendChild(tip);
  }
  return {
    show(target, title, value) {
      tip.replaceChildren();
      const t = document.createElement("div"); t.className = "tip-title"; t.textContent = title;
      const v = document.createElement("div"); v.className = "tip-value"; v.textContent = value;
      tip.append(t, v);
      tip.style.display = "block";
      const hr = host.getBoundingClientRect(), r = target.getBoundingClientRect();
      let x = r.left - hr.left + r.width / 2 - tip.offsetWidth / 2;
      x = Math.max(0, Math.min(x, hr.width - tip.offsetWidth));
      tip.style.left = `${x}px`;
      tip.style.top = `${r.top - hr.top - tip.offsetHeight - 8}px`;
    },
    hide() { tip.style.display = "none"; },
  };
}

// ---------- bar chart: minutes per day ----------

function niceStepHours(maxMin) {
  const maxH = maxMin / 60;
  for (const s of [0.5, 1, 2, 3, 4, 6]) if (maxH / s <= 4) return s;
  return 8;
}

export function renderBarChart(host, perDay, days, now = Date.now()) {
  host.querySelector("svg")?.remove();
  const tip = tooltip(host);
  const W = 800, H = 240, m = { top: 24, right: 8, bottom: 28, left: 40 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const values = days.map((d) => perDay[d.key] || 0);
  const step = niceStepHours(Math.max(60, ...values));
  const ticks = Math.max(1, Math.ceil(Math.max(60, ...values) / 60 / step));
  const yMax = ticks * step * 60;
  const y = (v) => m.top + ih - (v / yMax) * ih;

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img",
    "aria-label": `Minutes studied per day for the last ${days.length} days` });

  // grid + y labels (hours)
  for (let i = 0; i <= ticks; i++) {
    const v = i * step * 60, yy = y(v);
    el("line", { x1: m.left, x2: W - m.right, y1: yy, y2: yy, class: i === 0 ? "baseline" : "grid" }, svg);
    el("text", { x: m.left - 8, y: yy + 4, class: "axis", "text-anchor": "end" }, svg).textContent = `${v / 60}h`;
  }

  const slot = iw / days.length, gap = 2;
  const bw = Math.max(2, Math.min(28, slot - gap));
  const todayKey = dayKey(now);
  const maxVal = Math.max(...values);
  const labelEvery = days.length > 14 ? 7 : 1;

  days.forEach((d, i) => {
    const v = values[i];
    const cx = m.left + slot * i + slot / 2;
    const x = cx - bw / 2;
    if (v > 0) {
      const top = y(v), h = m.top + ih - top, r = Math.min(4, bw / 2, h);
      // rounded data-end, square at the baseline
      el("path", {
        class: "bar" + (d.key === todayKey ? " today" : ""),
        d: `M${x},${m.top + ih} V${top + r} Q${x},${top} ${x + r},${top} H${x + bw - r} Q${x + bw},${top} ${x + bw},${top + r} V${m.top + ih} Z`,
      }, svg);
    }
    // selective direct labels: today and the best day
    if (v > 0 && (d.key === todayKey || (v === maxVal && maxVal > 0))) {
      el("text", { x: cx, y: y(v) - 6, class: "value", "text-anchor": "middle" }, svg).textContent = formatMinutes(v);
    }
    // x labels
    const fromEnd = days.length - 1 - i;
    if (fromEnd % labelEvery === 0) {
      const label = days.length <= 7
        ? d.date.toLocaleDateString([], { weekday: "short" })
        : d.date.toLocaleDateString([], { month: "short", day: "numeric" });
      el("text", { x: cx, y: H - 8, class: "axis", "text-anchor": "middle" }, svg).textContent = label;
    }
    // hit target: full column height, wider than the bar
    const hit = el("rect", { x: m.left + slot * i, y: m.top, width: slot, height: ih, class: "hit" }, svg);
    hit.addEventListener("mouseenter", () => tip.show(hit, longDate(d.date), v ? formatMinutes(v) : "No study"));
    hit.addEventListener("mouseleave", () => tip.hide());
  });

  host.prepend(svg);
}

// ---------- contribution heatmap ----------

export const LEVELS = [
  { min: 0, label: "None" },
  { min: 1, label: "Under 30m" },
  { min: 30, label: "30m – 1h" },
  { min: 60, label: "1 – 2h" },
  { min: 120, label: "2h+" },
];
export function levelFor(min) {
  if (!(min > 0)) return 0;
  let lvl = 1;
  for (let i = 1; i < LEVELS.length; i++) if (min >= LEVELS[i].min) lvl = i;
  return lvl;
}

export function renderHeatmap(host, perDay, now = Date.now()) {
  host.querySelector("svg")?.remove();
  const tip = tooltip(host);
  const cell = 11, gap = 3, pitch = cell + gap, weeks = 53;
  const left = 30, top = 18;
  const W = left + weeks * pitch, H = top + 7 * pitch;

  // Grid ends on the Saturday of this week; columns are Sunday-first weeks (like GitHub).
  const today = new Date(startOfDay(now));
  const first = new Date(today);
  first.setDate(first.getDate() - today.getDay() - (weeks - 1) * 7);

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart heat", role: "img",
    "aria-label": "Days studied over the last year" });

  ["Mon", "Wed", "Fri"].forEach((name, i) => {
    el("text", { x: 0, y: top + (1 + i * 2) * pitch + cell - 2, class: "axis" }, svg).textContent = name;
  });

  const d = new Date(first);
  let lastMonth = -1, lastLabelW = -10;
  for (let w = 0; w < weeks; w++) {
    for (let dow = 0; dow < 7; dow++) {
      if (d > today) break;
      if (dow === 0 && d.getMonth() !== lastMonth) {
        // Skip a label that would collide with the previous one or a partial leading month.
        const partialFirst = w === 0 && d.getDate() > 7;
        if (w < weeks - 2 && w - lastLabelW >= 3 && !partialFirst) {
          lastLabelW = w;
          el("text", { x: left + w * pitch, y: top - 6, class: "axis" }, svg).textContent =
            d.toLocaleDateString([], { month: "short" });
        }
        lastMonth = d.getMonth();
      }
      const key = dayKey(d.getTime());
      const v = perDay[key] || 0;
      const date = new Date(d);
      const rect = el("rect", {
        x: left + w * pitch, y: top + dow * pitch, width: cell, height: cell, rx: 2,
        class: `cell l${levelFor(v)}`,
      }, svg);
      rect.addEventListener("mouseenter", () => tip.show(rect, longDate(date), v ? formatMinutes(v) : "No study"));
      rect.addEventListener("mouseleave", () => tip.hide());
      d.setDate(d.getDate() + 1);
    }
  }
  host.prepend(svg);
}

/** Consecutive days (ending today, or yesterday if today has nothing yet) with study time. */
export function currentStreak(perDay, now = Date.now()) {
  const d = new Date(startOfDay(now));
  if (!(perDay[dayKey(d.getTime())] > 0)) d.setDate(d.getDate() - 1);
  let n = 0;
  while (perDay[dayKey(d.getTime())] > 0) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
