import { getState } from "../lib/storage.js";
import { resolveSession, minutesByDay, dayKey, formatMinutes, formatCountdown } from "../lib/time.js";

const $ = (id) => document.getElementById(id);
const form = $("startForm"), endInput = $("endTime");
const view = $("sessionView");

const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dayWord = (ms) => (dayKey(ms) === dayKey(Date.now()) ? "today" : "tomorrow");
const duration = (ms) => formatMinutes(Math.ceil(ms / 60_000 - 0.01));

// Sessions start now. Default end: an hour from now, capped at 23:59 today.
const now = new Date();
const defaultEnd = new Date(Math.min(now.getTime() + 60 * 60_000, new Date(now).setHours(23, 59, 0, 0)));
endInput.value = hhmm(defaultEnd);

function updateSummary() {
  const r = resolveSession(endInput.value);
  $("summary").textContent = r.error || `${duration(r.end - r.start)}, starting now until ${clock(r.end)}.`;
}
endInput.addEventListener("input", () => { showConfirm(null); updateSummary(); });

function showError(text) {
  $("error").textContent = text || "";
  $("error").classList.toggle("hidden", !text);
}

// Two-step start: "Start studying" asks for confirmation, "Confirm" starts the session.
// `pendingEnd` is the end time (epoch ms) the user is being asked to confirm.
let pendingEnd = null;
function showConfirm(end) {
  pendingEnd = end;
  $("confirmBox").classList.toggle("hidden", end == null);
  $("startBtn").classList.toggle("hidden", end != null);
  endInput.disabled = end != null;
  updateConfirmText();
}
function updateConfirmText() {
  if (pendingEnd == null) return;
  const left = pendingEnd - Date.now();
  if (left <= 0) { showConfirm(null); updateSummary(); return; }
  $("confirmText").textContent =
    `Your sites will be blocked for ${duration(left)}, from now until ${clock(pendingEnd)}. You won't be able to stop it early.`;
}

form.addEventListener("submit", (e) => {
  e.preventDefault();
  showError("");
  const r = resolveSession(endInput.value);
  if (r.error) return showError(r.error);
  showConfirm(r.end);
});

$("backBtn").addEventListener("click", () => showConfirm(null));

$("confirmBtn").addEventListener("click", async () => {
  const end = pendingEnd;
  showConfirm(null);
  const res = await chrome.runtime.sendMessage({ type: "startSession", end });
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
    $("sessionLabel").textContent = "Studying · ends in";
    $("sessionRange").textContent = `${clock(session.start)} – ${clock(session.end)}`;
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
    $("countdown").textContent = formatCountdown(session.end - t);
  } else {
    updateConfirmText();
  }
  const all = session ? [...history, session] : history;
  $("today").textContent = formatMinutes(minutesByDay(all, t)[dayKey(t)] || 0);
}

chrome.storage.onChanged.addListener((_c, area) => area === "local" && render());
setInterval(tick, 1000);
render();
chrome.runtime.sendMessage({ type: "checkHelper" }).catch(() => {});
