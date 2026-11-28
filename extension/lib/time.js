// Pure time helpers. No chrome.* APIs so they can be unit-tested in Node.

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** "HH:MM" -> Date on the same calendar day as `base`. */
export function atTime(base, hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm || "");
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  const d = new Date(base);
  d.setHours(h, min, 0, 0);
  return d;
}

/**
 * A session always starts now and ends at a clock time later today.
 * `endHHMM` is the popup's "HH:MM" end time. Returns { start, end } (epoch ms) or { error }.
 */
export function resolveSession(endHHMM, now = Date.now()) {
  const end = atTime(now, endHHMM);
  if (!end) return { error: "Pick an end time." };
  if (end.getTime() <= now) return { error: "Pick an end time later today." };
  return { start: now, end: end.getTime() };
}

/** True if `end` is a valid end for a session starting at `now`: later, on the same local day. */
export function isValidEnd(end, now = Date.now()) {
  return Number.isFinite(end) && end > now && dayKey(end) === dayKey(now);
}

/** Local-date key "YYYY-MM-DD". */
export function dayKey(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Start of the local day containing `ms`. */
export function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Next local midnight after `ms` (handles DST: uses calendar arithmetic, not +24h). */
function nextMidnight(ms) {
  const d = new Date(startOfDay(ms));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * Minutes studied per local day.
 * `sessions` is a list of { start, end }; any part after `now` is ignored,
 * so an active session counts up to the present.
 * Returns { "YYYY-MM-DD": minutes } (fractional minutes allowed).
 */
export function minutesByDay(sessions, now = Date.now()) {
  const out = {};
  for (const s of sessions || []) {
    if (!s || !(s.end > s.start)) continue;
    let t = s.start;
    const stop = Math.min(s.end, now);
    while (t < stop) {
      const cut = Math.min(nextMidnight(t), stop);
      const key = dayKey(t);
      out[key] = (out[key] || 0) + (cut - t) / MINUTE;
      t = cut;
    }
  }
  return out;
}

/** "1h 25m", "40m", "0m". */
export function formatMinutes(min) {
  const total = Math.round(min);
  const h = Math.floor(total / 60), m = total % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

/** Countdown text "1:05:09" / "4:03". */
export function formatCountdown(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`;
}
