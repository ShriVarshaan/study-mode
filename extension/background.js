// Study Mode service worker: owns the session lifecycle and the blocking rules.
import { getState, migrate, setLists, setSchedules, setSession, appendHistory, isLocked, sessionListIds } from "./lib/storage.js";
import { mergeSites } from "./lib/sites.js";
import { isValidEnd } from "./lib/time.js";
import { takeDue, mergeIntoSession } from "./lib/schedule.js";

const RULE_PAGE = 1;   // redirect top-level navigations to the blocked page
const RULE_FRAME = 2;  // block embedded frames from blocked sites
const ALARM_END = "session-end";
const ALARM_HEARTBEAT = "heartbeat";
const ALARM_SCHEDULE = "schedule";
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

function isBlockedUrl(url, sites) {
  let u;
  try { u = new URL(url || ""); } catch { return false; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  return sites.some((s) => u.hostname === s || u.hostname.endsWith("." + s));
}

// Tabs that were already open on a blocked site when the session started.
async function redirectOpenTabs(sites) {
  const tabs = await chrome.tabs.query({});
  for (const tab of tabs) {
    if (isBlockedUrl(tab.url, sites)) {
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
  let { session } = await getState();

  if (session && now >= session.end) {
    await appendHistory({ start: session.start, end: session.end });
    await setSession(null);
    await chrome.alarms.clear(ALARM_END);
    await applyRules([]);
    await onSessionEnded(session);
    session = null;
  }

  session = await runDueSchedules(session, now);

  if (isLocked(session, now)) {
    const before = await blockedByRules();
    const added = session.sites.filter((s) => !before.includes(s));
    if (added.length || before.length !== session.sites.length) {
      await applyRules(session.sites);
      await redirectOpenTabs(added);
    }
    const alarm = await chrome.alarms.get(ALARM_END);
    if (alarm?.scheduledTime !== session.end) chrome.alarms.create(ALARM_END, { when: session.end });
    await onSessionLocked(session);
  } else {
    await applyRules([]);
    // The helper still says locked although its end time has passed (e.g. the unlock call failed
    // or the PC slept through it): ask again. It refuses anything before its own end time.
    const { helper } = await chrome.storage.local.get("helper");
    if (helper?.locked && helper.end && now >= helper.end) await callHelper({ cmd: "unlock" });
  }

  await armScheduleAlarm();
}

/** Domains the current redirect rule blocks. */
async function blockedByRules() {
  const rules = await chrome.declarativeNetRequest.getDynamicRules();
  return rules.find((r) => r.id === RULE_PAGE)?.condition?.requestDomains || [];
}

// ---------- schedules ----------
// Each schedule stores the epoch ms of its next start. When that moment has passed and the
// occurrence's end hasn't, its list is blocked until the end (merged into any running session).

async function runDueSchedules(session, now) {
  const { schedules, lists } = await getState();
  const { schedules: updated, due, changed } = takeDue(schedules, now);
  if (changed) await setSchedules(updated);
  let next = session;
  for (const { schedule, end } of due) {
    next = mergeIntoSession(next, lists.find((l) => l.id === schedule.listId), end, now);
  }
  if (next !== session) await setSession(next);
  return next;
}

async function armScheduleAlarm() {
  const { schedules } = await getState();
  const times = schedules.filter((s) => s.enabled && s.next != null).map((s) => s.next);
  if (!times.length) return chrome.alarms.clear(ALARM_SCHEDULE);
  const when = Math.min(...times);
  const alarm = await chrome.alarms.get(ALARM_SCHEDULE);
  if (alarm?.scheduledTime !== when) chrome.alarms.create(ALARM_SCHEDULE, { when });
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

/** Start a session now with list `listId`, ending at `end` (epoch ms), which must be later today. */
async function startSession(end, listId) {
  const { lists, session } = await getState();
  if (session) return { error: "A session is already running." };
  const list = lists.length === 1 ? lists[0] : lists.find((l) => l.id === listId);
  if (!list) return { error: "Pick a list to block." };
  if (!list.sites.length) return { error: `Add at least one site to "${list.name}" in Settings first.` };
  const now = Date.now();
  if (!isValidEnd(end, now)) return { error: "Pick an end time later today." };
  const next = mergeIntoSession(null, list, end, now);
  await setSession(next);
  await chrome.storage.local.set({ lastListId: list.id });
  chrome.alarms.create(ALARM_END, { when: next.end });
  await sync();
  return { ok: true, session: next };
}

// ---------- listeners ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    startSession: () => startSession(Number(msg.end), msg.listId),
    checkHelper: () => callHelper({ cmd: "ping" }),
  };
  const handler = handlers[msg?.type];
  if (!handler) return false;
  handler().then(sendResponse, (e) => sendResponse({ error: String(e?.message || e) }));
  return true; // async response
});

// Alarms missed while the computer slept fire on wake; the heartbeat re-checks every minute too.
chrome.alarms.onAlarm.addListener(() => sync());

chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area !== "local") return;
  if (changes.lists) await guardLists(changes.lists.oldValue || [], changes.lists.newValue || []);
  if (changes.schedules) await sync(); // re-arm the schedule alarm
});

// While locked, the lists the session is blocking may only grow: put back a removed site or a
// deleted list, and block anything added to them. Other lists can be edited freely.
async function guardLists(oldLists, newLists) {
  const { session } = await getState();
  if (!isLocked(session)) return;
  const ids = sessionListIds(session);
  const fixed = newLists.slice();
  let changed = false;
  for (const id of ids) {
    const before = oldLists.find((l) => l.id === id);
    const i = fixed.findIndex((l) => l.id === id);
    if (i < 0) {
      if (before) { fixed.push(before); changed = true; }
      continue;
    }
    if (!before) continue;
    const merged = mergeSites(before.sites, fixed[i].sites);
    if (merged.length !== fixed[i].sites.length) { fixed[i] = { ...fixed[i], sites: merged }; changed = true; }
  }
  if (changed) await setLists(fixed);
  const sites = mergeSites(session.sites, ...fixed.filter((l) => ids.includes(l.id)).map((l) => l.sites));
  if (sites.length !== session.sites.length) {
    await setSession({ ...session, sites });
    await sync();
  }
}

// Send tabs to the countdown page. With the Windows helper installed, Chrome's URLBlocklist policy
// stops a blocked site before its request starts, so the redirect rule never fires and Chrome shows
// its own "This page is blocked" page. The tab's URL still changes to the site, so catch it here.
// Also keeps users away from chrome://extensions (backup for the helper).
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  const url = info.url || tab.pendingUrl || "";
  const isExtensions = /^chrome:\/\/extensions\b/i.test(url);
  if (!isExtensions && !/^https?:/i.test(url)) return;
  const { session } = await getState();
  if (!isLocked(session)) return;
  if (isExtensions) {
    chrome.tabs.update(tabId, { url: chrome.runtime.getURL(BLOCKED_PAGE + "?reason=extensions") })
      .catch(() => chrome.tabs.remove(tabId).catch(() => {}));
  } else if (isBlockedUrl(url, session.sites)) {
    chrome.tabs.update(tabId, { url: blockedUrl(url) }).catch(() => {});
  }
});

// Chrome's own block page. onUpdated misses it when the URL doesn't change (a reload, or retrying
// the same site), so catch the navigation error itself.
const retried = new Set();
chrome.webNavigation.onErrorOccurred.addListener(async (d) => {
  if (d.frameId !== 0 || d.error !== "net::ERR_BLOCKED_BY_ADMINISTRATOR") return;
  const { session } = await getState();
  if (isLocked(session)) {
    if (isBlockedUrl(d.url, session.sites)) chrome.tabs.update(d.tabId, { url: blockedUrl(d.url) }).catch(() => {});
    return;
  }
  // No session, yet Chrome still blocks the site: the policy outlived the session (a failed unlock, or
  // Chrome hadn't re-read its policy yet). Ask the helper to unlock, which also makes Chrome re-read
  // policy, then retry the page once. Sites blocked by someone else's policy stay blocked.
  const key = `${d.tabId}|${d.url}`;
  if (retried.has(key)) return;
  retried.add(key);
  const res = await callHelper({ cmd: "unlock" });
  if (res?.ok && !res.locked) setTimeout(() => chrome.tabs.reload(d.tabId).catch(() => {}), 3000);
});

async function boot() {
  await migrate();
  chrome.alarms.create(ALARM_HEARTBEAT, { periodInMinutes: 1 });
  const { session } = await getState();
  if (!isLocked(session)) await callHelper({ cmd: "ping" });
  return sync();
}
chrome.runtime.onStartup.addListener(boot);
chrome.runtime.onInstalled.addListener(boot);
migrate().then(sync);
