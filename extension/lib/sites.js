// Pure helpers for blocked-site entries. No chrome.* APIs so they can be unit-tested in Node.

const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Turn whatever the user typed ("https://www.YouTube.com/watch?v=1", "reddit.com/r/x")
 * into a bare domain ("youtube.com"). Returns null if it isn't a valid domain.
 */
export function normalizeSite(input) {
  if (typeof input !== "string") return null;
  let s = input.trim().toLowerCase();
  if (!s) return null;
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, ""); // scheme
  s = s.split(/[/?#]/)[0];                       // path, query, hash
  s = s.replace(/^[^@]*@/, "");                  // credentials
  s = s.replace(/:\d+$/, "");                    // port
  s = s.replace(/^\*\./, "").replace(/^www\./, "");
  s = s.replace(/\.$/, "");
  return DOMAIN_RE.test(s) ? s : null;
}

/** Union of lists, deduplicated and sorted. */
export function mergeSites(...lists) {
  return [...new Set(lists.flat().filter(Boolean))].sort();
}
