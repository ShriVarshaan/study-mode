// Study Mode service worker: owns the session lifecycle and the blocking rules.
import { getState, setSites, setSession, appendHistory, isLocked } from "./lib/storage.js";
import { mergeSites } from "./lib/sites.js";
import { isValidEnd } from "./lib/time.js";

const RULE_PAGE = 1;   // redirect top-level navigations to the blocked page
const RULE_FRAME = 2;  // block embedded frames from blocked sites
const ALARM_END = "session-end";
const ALARM_HEARTBEAT = "heartbeat";
const BLOCKED_PAGE = "/blocked/blocked.html";

// ---------- blocking rules ----------

/** Blocked-page URL; `url` must stay the last param (the blocked page reads everything after it). */
function blockedUrl(original) {
  return chrome.runtime.getURL(BLOCKED_PAGE) + "?url=" + original;
}

async function applyRules(sites) {
  const removeRuleIds = (await chrome.declarativeNetRequest.getDynamicRules()).map((r) => r.id);
  const addRules = sites.length ? [
    {
      id: RULE_PAGE,
      priority: 1,
      // Pass the original URL along (as the last query param, unencoded) so the blocked page
      // can send you back once the session ends.
      action: { type: "redirect", redirect: { regexSubstitution: blockedUrl("\\0") } },
      condition: { regexFilter: "^https?://.*$", requestDomains: sites, resourceTypes: ["main_frame"] },
    },
    {
      id: RULE_FRAME,
      priority: 1,
      action: { type: "block" },
      condition: { requestDomains: sites, resourceTypes: ["sub_frame"] },
    },
  ] : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
}

// Tabs that were already open on a blocked site when the session started.
async function redirectOpenTabs(sites) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    let host;
    try { host = new URL(tab.url || "").hostname; } catch { continue; }
    if (sites.some((s) => host === s || host.endsWith("." + s))) {
      chrome.tabs.update(tab.id, { url: blockedUrl(tab.url) }).catch(() => {});
    }
  }
}

// ---------- session lifecycle ----------
// A session runs from the moment it's confirmed until a clock time later that day. Everything is
// decided by comparing the clock with session.end, so sleep, a closed lid or a closed browser
// don't matter: on wake, if the end time is still ahead the block stays, otherwise it's lifted.

let syncing = Promise.resolve();
/** Bring rules, alarms and storage in line with the saved session. Serialised. */
function sync() {
  syncing = syncing.then(doSync, doSync);
  return syncing;
}

async function doSync() {
  const now = Date.now();
  const { session } = await getState();

  if (session && now >= session.end) {
    await appendHistory({ start: session.start, end: session.end });
    await setSession(null);
    await chrome.alarms.clear(ALARM_END);
    await applyRules([]);
    await onSessionEnded(session);
    return;
  }

  if (isLocked(session, now)) {
    const before = (await chrome.declarativeNetRequest.getDynamicRules()).length;
    await applyRules(session.sites);
    if (!(await chrome.alarms.get(ALARM_END))) chrome.alarms.create(ALARM_END, { when: session.end });
    if (before === 0) await redirectOpenTabs(session.sites);
    await onSessionLocked(session);
    return;
  }

  // No session.
  await applyRules([]);
  // The helper still says locked although its end time has passed (e.g. the unlock call failed
  // or the PC slept through it): ask again. It refuses anything before its own end time.
  const { helper } = await chrome.storage.local.get("helper");
  if (helper?.locked && helper.end && now >= helper.end) await callHelper({ cmd: "unlock" });
}

// ---------- Windows lock helper (native messaging) ----------
// The helper puts the blocked sites and chrome://extensions into Chrome's URLBlocklist policy,
// so the block holds even if this extension is removed or switched off. See native-host/.

const HOST = "com.studymode.lock";
const RELOCK_EVERY = 5 * 60_000;
let lastLock = { key: "", at: 0 };

async function callHelper(msg) {
  try {
    const res = await chrome.runtime.sendNativeMessage(HOST, msg);
    await chrome.storage.local.set({ helper: { installed: true, locked: !!res?.locked, end: res?.locked ? res.end : null, error: res?.ok ? null : res?.error || null, checkedAt: Date.now() } });
    return res;
  } catch (e) {
    const error = String(e?.message || e);
    const installed = !/not found|forbidden/i.test(error);
    await chrome.storage.local.set({ helper: { installed, locked: false, error, checkedAt: Date.now() } });
    return { ok: false, error };
  }
}

async function onSessionLocked(session) {
  const key = `${session.end}|${session.sites.join(",")}`;
  if (key === lastLock.key && Date.now() - lastLock.at < RELOCK_EVERY) return;
  const res = await callHelper({ cmd: "lock", end: session.end, sites: session.sites });
  if (res?.ok) lastLock = { key, at: Date.now() };
}

async function onSessionEnded(_session) {
  lastLock = { key: "", at: 0 };
  await callHelper({ cmd: "unlock" });
}

/** Start a session now, ending at `end` (epoch ms), which must be later today. */
async function startSession(end) {
  const { sites, session } = await getState();
  if (session) return { error: "A session is already running." };
  if (!sites.length) return { error: "Add at least one site to block in Settings first." };
  const now = Date.now();
  if (!isValidEnd(end, now)) return { error: "Pick an end time later today." };
  const next = { start: now, end, sites };
  await setSession(next);
  chrome.alarms.create(ALARM_END, { when: next.end });
  await sync();
  return { ok: true, session: next };
}

// ---------- listeners ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    startSession: () => startSession(Number(msg.end)),
    checkHelper: () => callHelper({ cmd: "ping" }),
  };
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler().then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) }));
  return true; // async response
});

// Alarms missed while the computer slept fire on wake; the heartbeat re-checks every minute too.
chrome.alarms.onAlarm.addListener(() => sync());

// While locked, the site list may only grow: put back anything removed and block anything added.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local" || !changes.sites) return;
  const { sites, session } = await getState();
  if (!isLocked(session)) return;
  const merged = mergeSites(session.sites, sites);
  if (merged.length !== sites.length) await setSites(merged);
  if (merged.length !== session.sites.length) {
    await setSession({ ...session, sites: merged });
    await sync();
  }
});

// Keep users away from chrome://extensions while a session runs (backup for the Windows helper).
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  const url = info.url || tab.pendingUrl || "";
  if (!/^chrome:\/\/extensions\b/i.test(url)) return;
  const { session } = await getState();
  if (!isLocked(session)) return;
  chrome.tabs.update(tabId, { url: chrome.runtime.getURL(BLOCKED_PAGE + "?reason=extensions") })
    .catch(() => chrome.tabs.remove(tabId).catch(() => {}));
});

async function boot() {
  chrome.alarms.create(ALARM_HEARTBEAT, { periodInMinutes: 1 });
  const { session } = await getState();
  if (!isLocked(session)) await callHelper({ cmd: "ping" });
  return sync();
}
chrome.runtime.onStartup.addListener(boot);
chrome.runtime.onInstalled.addListener(boot);
sync();
