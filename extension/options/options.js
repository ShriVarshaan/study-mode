import { getState, setLists, setSchedules, isLocked, sessionListIds } from "../lib/storage.js";
import { normalizeSite, mergeSites } from "../lib/sites.js";
import { minutesByDay, dayKey, formatMinutes, DAY } from "../lib/time.js";
import { validateSchedule, nextStart, describeDays, DAY_NAMES, WEEK } from "../lib/schedule.js";
import { renderBarChart, renderHeatmap, lastDays, currentStreak, LEVELS } from "./charts.js";

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const clockOf = (hhmm) => clock(new Date().setHours(...hhmm.split(":").map(Number), 0, 0));

/** Is `listId` being blocked by the running session? Then its sites can't be removed. */
const listLocked = (session, listId) => isLocked(session) && sessionListIds(session).includes(listId);

// ---------- block lists ----------

const form = $("addForm");
const input = $("siteInput");
const errorEl = $("formError");
const list = $("siteList");
const empty = $("emptyList");
const lockNotice = $("lockNotice");
const nameInput = $("listName");
const deleteBtn = $("deleteList");

let selectedId = null;   // list being edited
let deleteArmed = null;  // two-click delete: timer while "Confirm delete" is showing

async function updateLists(fn) {
  const { lists } = await getState();
  await setLists(fn(lists));
}

function renderLists({ lists, schedules, session }) {
  if (!lists.some((l) => l.id === selectedId)) selectedId = lists[0].id;
  const current = lists.find((l) => l.id === selectedId);
  const locked = listLocked(session, current.id);

  $("listTabs").replaceChildren(...lists.map((l) => {
    const b = el("button", { type: "button", className: "chip", textContent: l.name });
    b.setAttribute("aria-pressed", String(l.id === selectedId));
    b.addEventListener("click", () => { selectedId = l.id; disarmDelete(); render(); });
    return b;
  }));

  if (document.activeElement !== nameInput) nameInput.value = current.name;
  const usedBy = schedules.filter((s) => s.listId === current.id).length;
  deleteBtn.disabled = lists.length < 2 || locked || usedBy > 0;
  deleteBtn.title = lists.length < 2 ? "You need at least one list"
    : locked ? "This list is blocked by the running session"
    : usedBy ? "Scheduled study times use this list" : `Delete ${current.name}`;
  const hint = $("listHint");
  hint.textContent = usedBy && lists.length > 1
    ? `Used by ${usedBy} scheduled study time${usedBy === 1 ? "" : "s"}. Change or delete ${usedBy === 1 ? "it" : "them"} before deleting this list.`
    : "";
  hint.classList.toggle("hidden", !hint.textContent);

  lockNotice.classList.toggle("hidden", !locked);
  empty.classList.toggle("hidden", current.sites.length > 0);
  list.replaceChildren(...current.sites.map((site) => {
    const remove = el("button", { type: "button", textContent: "Remove", disabled: locked });
    remove.title = locked ? "Sites can't be removed during a session" : `Stop blocking ${site}`;
    remove.addEventListener("click", async () => {
      const state = await getState();
      if (listLocked(state.session, current.id)) return render();
      await setLists(state.lists.map((l) => (l.id === current.id ? { ...l, sites: l.sites.filter((s) => s !== site) } : l)));
    });
    return el("li", {}, el("span", { textContent: site }), remove);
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
  await updateLists((lists) => lists.map((l) => (l.id === selectedId ? { ...l, sites: mergeSites(l.sites, [site]) } : l)));
  input.value = "";
});

$("newList").addEventListener("click", async () => {
  const id = crypto.randomUUID();
  await updateLists((lists) => {
    const names = new Set(lists.map((l) => l.name));
    let name = "New list", n = 2;
    while (names.has(name)) name = `New list ${n++}`;
    return [...lists, { id, name, sites: [] }];
  });
  selectedId = id;
  await render();
  nameInput.focus();
  nameInput.select();
});

async function saveName() {
  const name = nameInput.value.trim();
  const { lists } = await getState();
  const current = lists.find((l) => l.id === selectedId);
  if (!current) return;
  if (!name || name === current.name) { nameInput.value = current.name; return; }
  await setLists(lists.map((l) => (l.id === selectedId ? { ...l, name } : l)));
}
nameInput.addEventListener("change", saveName);
nameInput.addEventListener("keydown", (e) => { if (e.key === "Enter") nameInput.blur(); });

function disarmDelete() {
  clearTimeout(deleteArmed);
  deleteArmed = null;
  deleteBtn.textContent = "Delete list";
  deleteBtn.classList.remove("danger");
}
deleteBtn.addEventListener("click", async () => {
  if (!deleteArmed) {
    deleteBtn.textContent = "Confirm delete";
    deleteBtn.classList.add("danger");
    deleteArmed = setTimeout(disarmDelete, 4000);
    return;
  }
  disarmDelete();
  const { lists, schedules, session } = await getState();
  if (lists.length < 2 || listLocked(session, selectedId) || schedules.some((s) => s.listId === selectedId)) return render();
  await setLists(lists.filter((l) => l.id !== selectedId));
});

// ---------- schedule ----------

const schedForm = $("scheduleForm");
const schedStart = $("schedStart"), schedEnd = $("schedEnd"), schedList = $("schedList");
const schedError = $("schedError");
let editingId = null;      // schedule being edited, or null when adding
let pickedDays = new Set();

function dayLabel(ms) {
  if (dayKey(ms) === dayKey(Date.now())) return "today";
  if (dayKey(ms) === dayKey(Date.now() + DAY)) return "tomorrow";
  return new Date(ms).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function renderDayChips() {
  $("schedDays").replaceChildren(...WEEK.map((d) => {
    const b = el("button", { type: "button", className: "chip", textContent: DAY_NAMES[d] });
    b.setAttribute("aria-pressed", String(pickedDays.has(d)));
    b.addEventListener("click", () => {
      pickedDays.has(d) ? pickedDays.delete(d) : pickedDays.add(d);
      renderDayChips();
    });
    return b;
  }));
}

function resetScheduleForm() {
  editingId = null;
  pickedDays = new Set([1, 2, 3, 4, 5]);
  schedStart.value = "09:00";
  schedEnd.value = "11:00";
  schedList.value = ""; // falls back to the list being edited above on the next render
  $("scheduleFormTitle").textContent = "Add a study time";
  $("schedSubmit").textContent = "Add";
  $("schedCancel").classList.add("hidden");
  schedError.classList.add("hidden");
  renderDayChips();
}

function editSchedule(s) {
  editingId = s.id;
  pickedDays = new Set(s.days);
  schedStart.value = s.start;
  schedEnd.value = s.end;
  schedList.value = s.listId;
  $("scheduleFormTitle").textContent = "Edit study time";
  $("schedSubmit").textContent = "Save";
  $("schedCancel").classList.remove("hidden");
  schedError.classList.add("hidden");
  renderDayChips();
  schedForm.scrollIntoView({ behavior: "smooth", block: "nearest" });
  schedStart.focus();
}

function renderSchedules({ lists, schedules }) {
  // Same rule as the popup: only offer a list choice when there's more than one list.
  const keep = schedList.value;
  schedList.replaceChildren(...lists.map((l) => el("option", { value: l.id, textContent: l.name })));
  schedList.value = lists.some((l) => l.id === keep) ? keep : (lists.find((l) => l.id === selectedId) || lists[0]).id;
  $("schedListField").classList.toggle("hidden", lists.length < 2);

  $("scheduleEmpty").classList.toggle("hidden", schedules.length > 0);
  const sorted = [...schedules].sort((a, b) => a.start.localeCompare(b.start));
  $("scheduleList").replaceChildren(...sorted.map((s) => {
    const listName = lists.find((l) => l.id === s.listId)?.name || "Missing list";
    const meta = [describeDays(s.days)];
    if (lists.length > 1) meta.push(listName);
    meta.push(s.enabled && s.next != null ? `Next: ${dayLabel(s.next)}` : "Off");

    const toggle = el("input", { type: "checkbox", checked: s.enabled, className: "switch" });
    toggle.setAttribute("role", "switch");
    toggle.setAttribute("aria-label", `${s.enabled ? "Turn off" : "Turn on"} ${clockOf(s.start)} study time`);
    toggle.addEventListener("change", async () => {
      const { schedules: all } = await getState();
      await setSchedules(all.map((x) => (x.id === s.id
        ? { ...x, enabled: toggle.checked, next: toggle.checked ? nextStart(x, Date.now()) : null }
        : x)));
    });
    const edit = el("button", { type: "button", textContent: "Edit" });
    edit.addEventListener("click", () => editSchedule(s));
    const del = el("button", { type: "button", textContent: "Delete" });
    del.addEventListener("click", async () => {
      const { schedules: all } = await getState();
      await setSchedules(all.filter((x) => x.id !== s.id));
      if (editingId === s.id) resetScheduleForm();
    });

    const li = el("li", { className: s.enabled ? "" : "off" },
      el("div", { className: "sched-main" },
        el("strong", { className: "sched-time", textContent: `${clockOf(s.start)} – ${clockOf(s.end)}` }),
        el("span", { className: "muted small", textContent: meta.join(" · ") })),
      el("div", { className: "sched-actions" }, toggle, edit, del));
    return li;
  }));
}

schedForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const { lists, schedules } = await getState();
  const draft = {
    start: schedStart.value,
    end: schedEnd.value,
    days: WEEK.filter((d) => pickedDays.has(d)),
    listId: lists.length === 1 ? lists[0].id : schedList.value,
  };
  const problem = validateSchedule(draft)
    || (!lists.some((l) => l.id === draft.listId) ? "Pick a list." : null);
  if (problem) {
    schedError.textContent = problem;
    schedError.classList.remove("hidden");
    return;
  }
  const now = Date.now();
  const saved = { id: editingId || crypto.randomUUID(), ...draft, enabled: true };
  saved.next = nextStart(saved, now);
  await setSchedules(editingId ? schedules.map((s) => (s.id === editingId ? saved : s)) : [...schedules, saved]);
  resetScheduleForm();
});
$("schedCancel").addEventListener("click", resetScheduleForm);

async function render() {
  const state = await getState();
  renderLists(state);
  renderSchedules(state);
}

resetScheduleForm();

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
