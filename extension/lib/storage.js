// Thin wrappers over chrome.storage.local. Everything lives on this device only.
//   lists:      { id, name, sites: string[] }[]          block lists ("Study", "Work", ...)
//   schedules:  { id, start, end, days, listId, enabled, next }[]
//               start/end "HH:MM", days = weekday numbers (0 = Sun; empty = once),
//               next = epoch ms of the next start (null when off)
//   session:    { start, end, sites, listIds } | null   running session (epoch ms)
//   history:    { start, end }[]                         finished sessions
//   lastListId: string | null                            list last used in the popup
// Before lists existed there was a single `sites` array; it becomes the "Study" list.

export const DEFAULT_LIST_ID = "study";

function defaultLists(sites = []) {
  return [{ id: DEFAULT_LIST_ID, name: "Study", sites }];
}

export async function getState() {
  const r = await chrome.storage.local.get(["lists", "sites", "schedules", "session", "history", "lastListId"]);
  return {
    lists: Array.isArray(r.lists) && r.lists.length ? r.lists : defaultLists(r.sites),
    schedules: r.schedules || [],
    session: r.session || null,
    history: r.history || [],
    lastListId: r.lastListId || null,
  };
}

/** One-time move from the old single `sites` array to `lists`. */
export async function migrate() {
  const { lists, sites, session } = await chrome.storage.local.get(["lists", "sites", "session"]);
  if (Array.isArray(lists) && lists.length) return;
  // A session running across the upgrade was blocking the old list, which is now "Study".
  if (session && !session.listIds) await chrome.storage.local.set({ session: { ...session, listIds: [DEFAULT_LIST_ID] } });
  await chrome.storage.local.set({ lists: defaultLists(sites) });
  await chrome.storage.local.remove("sites");
}

export async function setLists(lists) {
  await chrome.storage.local.set({ lists });
}

export async function setSchedules(schedules) {
  await chrome.storage.local.set({ schedules });
}

export async function setSession(session) {
  await chrome.storage.local.set({ session });
}

export async function appendHistory(entry) {
  const { history = [] } = await chrome.storage.local.get("history");
  history.push(entry);
  await chrome.storage.local.set({ history });
}

/** A session is "locked" from its start until its end. */
export function isLocked(session, now = Date.now()) {
  return !!session && now >= session.start && now < session.end;
}

/** Ids of the lists a session is blocking (older sessions didn't record them). */
export function sessionListIds(session) {
  return session?.listIds || [];
}
