import { getState, isLocked } from "../lib/storage.js";
import { resolveSession, minutesByDay, dayKey, formatMinutes, formatCountdown } from "../lib/time.js";

const $ = (id) => document.getElementById(id);
const form = $("startForm"), startInput = $("startTime"), endInput = $("endTime");
const view = $("sessionView");

const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dayWord = (ms) => (dayKey(ms) === dayKey(Date.now()) ? "today" : "tomorrow");

// Defaults: start now, end in an hour.
const now = new Date();
startInput.value = hhmm(now);
endInput.value = hhmm(new Date(now.getTime() + 60 * 60_000));

function updateSummary() {
  const r = resolveSession(startInput.value, endInput.value);
  $("summary").textContent = r.error ? "" :
    `${formatMinutes(Math.ceil((r.end - r.start) / 60_000 - 0.01))}, ${r.start <= Date.now() + 1000 ? "starting now" : `from ${clock(r.start)} ${dayWord(r.start)}`} until ${clock(r.end)} ${dayWord(r.end)}.`;
}
startInput.addEventListener("input", updateSummary);
endInput.addEventListener("input", updateSummary);

function showError(text) {
  $("error").textContent = text || "";
  $("error").classList.toggle("hidden", !text);
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  showError("");
  const res = await chrome.runtime.sendMessage({ type: "startSession", start: startInput.value, end: endInput.value });
  if (res?.error) showError(res.error);
  render();
});

$("cancelBtn").addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({ type: "cancelScheduled" });
  if (res?.error) showError(res.error);
  render();
});

$("openSettings").addEventListener("click", () => chrome.runtime.openOptionsPage());

let state = null;
async function render() {
  state = await getState();
  const { session, history } = state;
  form.classList.toggle("hidden", !!session);
  view.classList.toggle("hidden", !session);
  if (!session) updateSummary();
  else {
    const locked = isLocked(session);
    $("sessionLabel").textContent = locked ? "Studying · ends in" : "Session starts in";
    $("sessionRange").textContent = `${clock(session.start)} – ${clock(session.end)}`;
    $("cancelBtn").classList.toggle("hidden", locked);
    $("siteCount").textContent = `${session.sites.length} site${session.sites.length === 1 ? "" : "s"} blocked`;
    $("siteList").replaceChildren(...session.sites.map((s) => {
      const li = document.createElement("li");
      li.textContent = s;
      return li;
    }));
  }
  const { helper } = await chrome.storage.local.get("helper");
  const notice = $("helperNotice");
  if (helper && !helper.installed) {
    notice.textContent = "Lock helper not installed: Study Mode can still be switched off from Chrome's menu. Run native-host\\install.ps1 as administrator for a full lock (see README).";
  } else if (!session && helper?.locked && helper.end > Date.now()) {
    // The helper still holds a lock the extension doesn't know about (e.g. its storage was reset).
    notice.textContent = `Your sites stay blocked by the lock helper until ${clock(helper.end)} ${dayWord(helper.end)}.`;
  } else if (helper?.error && session) {
    notice.textContent = `Lock helper problem: ${helper.error}`;
  } else {
    notice.textContent = "";
  }
  notice.classList.toggle("hidden", !notice.textContent);
  tick();
}

function tick() {
  if (!state) return;
  const { session, history } = state;
  const t = Date.now();
  if (session) {
    if (t >= session.end) return render(); // background will move it to history
    $("countdown").textContent = formatCountdown((isLocked(session, t) ? session.end : session.start) - t);
  }
  const all = session ? [...history, session] : history;
  $("today").textContent = formatMinutes(minutesByDay(all, t)[dayKey(t)] || 0);
}

chrome.storage.onChanged.addListener((_c, area) => area === "local" && render());
setInterval(tick, 1000);
render();
chrome.runtime.sendMessage({ type: "checkHelper" }).catch(() => {});
