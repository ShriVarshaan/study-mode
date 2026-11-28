import { getState, setSites, isLocked } from "../lib/storage.js";
import { normalizeSite, mergeSites } from "../lib/sites.js";
import { minutesByDay, dayKey, formatMinutes } from "../lib/time.js";
import { renderBarChart, renderHeatmap, lastDays, currentStreak, LEVELS } from "./charts.js";

const form = document.getElementById("addForm");
const input = document.getElementById("siteInput");
const errorEl = document.getElementById("formError");
const list = document.getElementById("siteList");
const empty = document.getElementById("emptyList");
const lockNotice = document.getElementById("lockNotice");

async function render() {
  const { sites, session } = await getState();
  const locked = isLocked(session);
  lockNotice.classList.toggle("hidden", !locked);
  empty.classList.toggle("hidden", sites.length > 0);
  list.replaceChildren(...sites.map((site) => {
    const li = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = site;
    const remove = document.createElement("button");
    remove.textContent = "Remove";
    remove.disabled = locked;
    remove.title = locked ? "Sites can't be removed during a session" : `Stop blocking ${site}`;
    remove.addEventListener("click", async () => {
      const state = await getState();
      if (isLocked(state.session)) return render();
      await setSites(state.sites.filter((s) => s !== site));
    });
    li.append(name, remove);
    return li;
  }));
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const site = normalizeSite(input.value);
  if (!site) {
    errorEl.textContent = "That doesn't look like a website. Try something like youtube.com.";
    errorEl.classList.remove("hidden");
    return;
  }
  errorEl.classList.add("hidden");
  const { sites } = await getState();
  await setSites(mergeSites(sites, [site]));
  input.value = "";
});

// ---------- stats ----------

let range = 30;
let lastState = null;

function renderStats() {
  if (!lastState) return;
  const { session, history } = lastState;
  const now = Date.now();
  const sessions = session ? [...history, session] : history;
  const perDay = minutesByDay(sessions, now);
  const week = lastDays(7, now).reduce((sum, d) => sum + (perDay[d.key] || 0), 0);
  const year = lastDays(365, now).filter((d) => perDay[d.key] > 0).length;
  const streak = currentStreak(perDay, now);

  document.getElementById("statToday").textContent = formatMinutes(perDay[dayKey(now)] || 0);
  document.getElementById("statWeek").textContent = formatMinutes(week);
  document.getElementById("statStreak").textContent = `${streak} day${streak === 1 ? "" : "s"}`;
  document.getElementById("statDays").textContent = String(year);

  renderBarChart(document.getElementById("barChart"), perDay, lastDays(range, now), now);
  renderHeatmap(document.getElementById("heatmap"), perDay, now);

  const rows = Object.keys(perDay).sort().reverse().map((key) => {
    const tr = document.createElement("tr");
    const [y, m, d] = key.split("-").map(Number);
    const td1 = document.createElement("td");
    td1.textContent = new Date(y, m - 1, d).toLocaleDateString([], { weekday: "short", year: "numeric", month: "short", day: "numeric" });
    const td2 = document.createElement("td");
    td2.textContent = formatMinutes(perDay[key]);
    tr.append(td1, td2);
    return tr;
  });
  document.getElementById("statsTable").replaceChildren(...rows);
  document.getElementById("tableEmpty").classList.toggle("hidden", rows.length > 0);
}

function buildLegend() {
  const legend = document.getElementById("heatLegend");
  LEVELS.forEach((lvl, i) => {
    const sw = document.createElement("span");
    sw.className = "swatch";
    sw.style.background = `var(--heat-${i})`;
    sw.title = lvl.label;
    legend.appendChild(sw);
  });
  const more = document.createElement("span");
  more.className = "muted";
  more.textContent = "More";
  legend.appendChild(more);
}

document.querySelectorAll(".segmented button").forEach((btn) => {
  btn.addEventListener("click", () => {
    range = Number(btn.dataset.range);
    document.querySelectorAll(".segmented button").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
    renderStats();
  });
});

async function refresh() {
  lastState = await getState();
  render();
  renderStats();
}

buildLegend();
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local") refresh();
});
// Keep the active session's minutes ticking.
setInterval(() => lastState?.session && renderStats(), 60_000);
refresh();
