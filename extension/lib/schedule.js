// Pure helpers for scheduled study times. No chrome.* APIs so they can be unit-tested in Node.
// A schedule works like an alarm: a start and end time on the same day, repeating on the
// chosen weekdays, or just once when no days are chosen.
import { atTime } from "./time.js";
import { mergeSites } from "./sites.js";

export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Display order: Monday first. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** Returns an error message, or null if the schedule's times and days are usable. */
export function validateSchedule({ start, end, days } = {}) {
  const s = atTime(0, start), e = atTime(0, end);
  if (!s) return "Pick a start time.";
  if (!e) return "Pick an end time.";
  if (e <= s) return "The end time must be later than the start, on the same day.";
  if (!Array.isArray(days) || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return "Pick valid days.";
  return null;
}

/** Epoch ms of the first start strictly after `after`, or null. */
export function nextStart(schedule, after = Date.now()) {
  const days = schedule.days || [];
  const base = new Date(after);
  base.setHours(0, 0, 0, 0);
  for (let i = 0; i < 8; i++) {
    const d = new Date(base);
    d.setDate(d.getDate() + i);
    if (days.length && !days.includes(d.getDay())) continue;
    const t = atTime(d.getTime(), schedule.start)?.getTime();
    if (t > after) return t;
  }
  return null;
}

/** End (epoch ms) of the occurrence that starts at `startMs`. */
export function endFor(schedule, startMs) {
  return atTime(startMs, schedule.end)?.getTime() ?? null;
}

/** The schedule with `next` recomputed from `now` (or switched off if it was a one-off that already ran). */
export function advance(schedule, now = Date.now()) {
  if (!schedule.enabled) return { ...schedule, next: null };
  if (!(schedule.days || []).length && schedule.next != null && schedule.next <= now) {
    return { ...schedule, enabled: false, next: null };
  }
  return { ...schedule, next: nextStart(schedule, now) };
}

/**
 * Find schedules whose start has come. A start missed while the computer slept still counts
 * if its end hasn't passed yet. Returns the updated schedules and the occurrences to run now.
 */
export function takeDue(schedules, now = Date.now()) {
  const due = [];
  let changed = false;
  const updated = (schedules || []).map((s) => {
    if (!s.enabled || s.next == null || s.next > now) return s;
    const end = endFor(s, s.next);
    if (end > now) due.push({ schedule: s, end });
    changed = true;
    return advance(s, now);
  });
  return { schedules: updated, due, changed };
}

/**
 * Add a list's block to the session: start one now, or widen the running one. A running session
 * only ever gets longer or blocks more, never less.
 */
export function mergeIntoSession(session, list, end, now = Date.now()) {
  if (!list?.sites?.length || !(end > now)) return session;
  if (session && now >= session.start && now < session.end) {
    return {
      ...session,
      end: Math.max(session.end, end),
      sites: mergeSites(session.sites, list.sites),
      listIds: [...new Set([...(session.listIds || []), list.id])],
    };
  }
  return { start: now, end, sites: mergeSites(list.sites), listIds: [list.id] };
}

/** "Once", "Every day", "Weekdays", "Weekends" or "Mon, Wed, Fri". */
export function describeDays(days = []) {
  const set = new Set(days);
  if (!set.size) return "Once";
  if (set.size === 7) return "Every day";
  if (set.size === 5 && [1, 2, 3, 4, 5].every((d) => set.has(d))) return "Weekdays";
  if (set.size === 2 && set.has(0) && set.has(6)) return "Weekends";
  return WEEK.filter((d) => set.has(d)).map((d) => DAY_NAMES[d]).join(", ");
}
