// Thin wrappers over chrome.storage.local. Everything lives on this device only.
//   sites:   string[]                      blocked domains
//   session: { start, end, sites } | null  active or scheduled session (epoch ms)
//   history: { start, end }[]              finished sessions

export async function getState() {
  const { sites = [], session = null, history = [] } =
    await chrome.storage.local.get(["sites", "session", "history"]);
  return { sites, session, history };
}

export async function setSites(sites) {
  await chrome.storage.local.set({ sites });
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
