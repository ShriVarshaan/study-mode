import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveSession, minutesByDay, formatMinutes, formatCountdown, MINUTE } from "../extension/lib/time.js";

const at = (y, mo, d, h = 0, mi = 0, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();

test("resolveSession: start in current minute means now", () => {
  const now = at(2026, 11, 28, 14, 30, 25);
  const r = resolveSession("14:30", "15:30", now);
  assert.equal(r.start, now);
  assert.equal(r.end, at(2026, 11, 28, 15, 30));
});

test("resolveSession: later start today", () => {
  const now = at(2026, 11, 28, 9, 0);
  const r = resolveSession("13:00", "15:00", now);
  assert.equal(r.start, at(2026, 11, 28, 13, 0));
  assert.equal(r.end, at(2026, 11, 28, 15, 0));
});

test("resolveSession: past start means tomorrow", () => {
  const now = at(2026, 11, 28, 22, 0);
  const r = resolveSession("08:00", "10:00", now);
  assert.equal(r.start, at(2026, 11, 29, 8, 0));
  assert.equal(r.end, at(2026, 11, 29, 10, 0));
});

test("resolveSession: overnight session", () => {
  const now = at(2026, 11, 28, 22, 0);
  const r = resolveSession("22:00", "01:30", now);
  assert.equal(r.start, now);
  assert.equal(r.end, at(2026, 11, 29, 1, 30));
});

test("resolveSession: end equal to start is an error, not a 24h session", () => {
  const now = at(2026, 11, 28, 10, 58, 53);
  assert.ok(resolveSession("10:58", "10:58", now).error);
  assert.ok(resolveSession("08:00", "08:00", now).error);
});

test("resolveSession: bad input", () => {
  assert.ok(resolveSession("", "10:00").error);
  assert.ok(resolveSession("10:00", "nope").error);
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
