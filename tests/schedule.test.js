import { test } from "node:test";
import assert from "node:assert/strict";
import { validateSchedule, nextStart, endFor, advance, takeDue, mergeIntoSession, describeDays } from "../extension/lib/schedule.js";

const at = (y, mo, d, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi).getTime();
// 2026-11-28 is a Saturday.
const SAT = (h, mi = 0) => at(2026, 11, 28, h, mi);
const weekdays = { id: "a", start: "09:00", end: "11:00", days: [1, 2, 3, 4, 5], listId: "study", enabled: true };
const once = { id: "b", start: "20:00", end: "21:30", days: [], listId: "study", enabled: true };

test("validateSchedule", () => {
  assert.equal(validateSchedule({ start: "09:00", end: "10:00", days: [] }), null);
  assert.ok(validateSchedule({ start: "", end: "10:00", days: [] }));
  assert.ok(validateSchedule({ start: "10:00", end: "10:00", days: [] }));
  assert.ok(validateSchedule({ start: "22:00", end: "01:00", days: [] }));
  assert.ok(validateSchedule({ start: "09:00", end: "10:00", days: [7] }));
});

test("nextStart: repeating skips days that aren't picked", () => {
  assert.equal(nextStart(weekdays, SAT(8)), at(2026, 11, 30, 9)); // Monday
  assert.equal(nextStart(weekdays, at(2026, 11, 30, 8, 59)), at(2026, 11, 30, 9));
  assert.equal(nextStart(weekdays, at(2026, 11, 30, 9)), at(2026, 12, 1, 9)); // strictly after
});

test("nextStart: once is today if still ahead, else tomorrow", () => {
  assert.equal(nextStart(once, SAT(19)), SAT(20));
  assert.equal(nextStart(once, SAT(20, 30)), at(2026, 11, 29, 20));
});

test("endFor: same day as the start", () => {
  assert.equal(endFor(once, SAT(20)), SAT(21, 30));
});

test("advance: one-off switches off after it runs; repeating moves on", () => {
  assert.deepEqual(advance({ ...once, next: SAT(20) }, SAT(20)), { ...once, enabled: false, next: null });
  assert.equal(advance({ ...weekdays, next: at(2026, 11, 30, 9) }, at(2026, 11, 30, 9)).next, at(2026, 12, 1, 9));
});

test("takeDue: fires at the start, and late while still inside the window", () => {
  const s = { ...once, next: SAT(20) };
  assert.equal(takeDue([s], SAT(19, 59)).due.length, 0);
  assert.equal(takeDue([s], SAT(19, 59)).changed, false);
  const r = takeDue([s], SAT(20, 45)); // woke up partway through
  assert.deepEqual(r.due, [{ schedule: s, end: SAT(21, 30) }]);
  assert.equal(r.schedules[0].enabled, false);
});

test("takeDue: a window missed entirely is skipped but still advances", () => {
  const s = { ...weekdays, next: at(2026, 11, 30, 9) };
  const r = takeDue([s], at(2026, 11, 30, 12));
  assert.equal(r.due.length, 0);
  assert.equal(r.schedules[0].next, at(2026, 12, 1, 9));
});

test("takeDue: switched-off schedules never fire", () => {
  assert.equal(takeDue([{ ...once, enabled: false, next: SAT(20) }], SAT(20, 10)).changed, false);
});

test("mergeIntoSession: starts a session from a list", () => {
  const list = { id: "work", sites: ["b.com", "a.com"] };
  assert.deepEqual(mergeIntoSession(null, list, SAT(11), SAT(9)),
    { start: SAT(9), end: SAT(11), sites: ["a.com", "b.com"], listIds: ["work"] });
});

test("mergeIntoSession: only ever widens a running session", () => {
  const running = { start: SAT(9), end: SAT(12), sites: ["a.com"], listIds: ["study"] };
  const merged = mergeIntoSession(running, { id: "work", sites: ["b.com"] }, SAT(11), SAT(10));
  assert.deepEqual(merged, { start: SAT(9), end: SAT(12), sites: ["a.com", "b.com"], listIds: ["study", "work"] });
  assert.equal(mergeIntoSession(running, { id: "x", sites: [] }, SAT(13), SAT(10)), running);
  assert.equal(mergeIntoSession(running, { id: "work", sites: ["b.com"] }, SAT(13), SAT(10)).end, SAT(13));
});

test("describeDays", () => {
  assert.equal(describeDays([]), "Once");
  assert.equal(describeDays([0, 1, 2, 3, 4, 5, 6]), "Every day");
  assert.equal(describeDays([1, 2, 3, 4, 5]), "Weekdays");
  assert.equal(describeDays([6, 0]), "Weekends");
  assert.equal(describeDays([0, 3, 1]), "Mon, Wed, Sun");
});
