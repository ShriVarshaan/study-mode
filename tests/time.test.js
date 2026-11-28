import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSession, isValidEnd, minutesByDay, formatMinutes, formatCountdown, MINUTE } from "../extension/lib/time.js";

const at = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();

test("resolveSession: starts now, ends at the picked time today", () => {
  const now = at(2026, 11, 28, 14, 30, 25);
  const r = resolveSession("15:30", now);
  assert.equal(r.start, now);
  assert.equal(r.end, at(2026, 11, 28, 15, 30));
});

test("resolveSession: end time earlier today (or this minute) is an error, never tomorrow", () => {
  const now = at(2026, 11, 28, 22, 0, 10);
  assert.ok(resolveSession("01:30", now).error);
  assert.ok(resolveSession("22:00", now).error);
  assert.ok(resolveSession("21:59", now).error);
});

test("resolveSession: latest end is 23:59 today", () => {
  const now = at(2026, 11, 28, 23, 0);
  assert.equal(resolveSession("23:59", now).end, at(2026, 11, 28, 23, 59));
});

test("resolveSession: bad input", () => {
  assert.ok(resolveSession("").error);
  assert.ok(resolveSession("nope").error);
  assert.ok(resolveSession("24:00").error);
});

test("isValidEnd: later the same day only", () => {
  const now = at(2026, 11, 28, 23, 58);
  assert.ok(isValidEnd(at(2026, 11, 28, 23, 59), now));
  assert.ok(!isValidEnd(at(2026, 11, 29, 0, 30), now));
  assert.ok(!isValidEnd(at(2026, 11, 28, 23, 0), now));
  assert.ok(!isValidEnd(NaN, now));
});

test("minutesByDay: empty history", () => {
  assert.deepEqual(minutesByDay([]), {});
  assert.deepEqual(minutesByDay(undefined), {});
});

test("minutesByDay: splits at midnight", () => {
  const s = { start: at(2026, 11, 28, 23, 0), end: at(2026, 11, 29, 1, 30) };
  assert.deepEqual(minutesByDay([s], at(2026, 12, 1)), { "2026-11-28": 60, "2026-11-29": 90 });
});

test("minutesByDay: active session counts up to now", () => {
  const s = { start: at(2026, 11, 28, 10, 0), end: at(2026, 11, 28, 12, 0) };
  assert.deepEqual(minutesByDay([s], at(2026, 11, 28, 10, 45)), { "2026-11-28": 45 });
  assert.deepEqual(minutesByDay([s], at(2026, 11, 28, 9, 0)), {});
});

test("minutesByDay: sums multiple sessions per day", () => {
  const list = [
    { start: at(2026, 11, 28, 9, 0), end: at(2026, 11, 28, 10, 0) },
    { start: at(2026, 11, 28, 14, 0), end: at(2026, 11, 28, 14, 30) },
    { start: 5, end: 5 }, // ignored
  ];
  assert.deepEqual(minutesByDay(list, at(2026, 12, 1)), { "2026-11-28": 90 });
});

test("formatters", () => {
  assert.equal(formatMinutes(0), "0m");
  assert.equal(formatMinutes(45), "45m");
  assert.equal(formatMinutes(120), "2h");
  assert.equal(formatMinutes(85.4), "1h 25m");
  assert.equal(formatCountdown(65 * MINUTE + 9000), "1:05:09");
  assert.equal(formatCountdown(4 * MINUTE + 3000), "4:03");
});
