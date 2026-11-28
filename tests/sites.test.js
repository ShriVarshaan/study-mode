import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeSite, mergeSites } from "../extension/lib/sites.js";

test("normalizeSite strips scheme, www, path, port", () => {
  assert.equal(normalizeSite("https://www.YouTube.com/watch?v=1"), "youtube.com");
  assert.equal(normalizeSite("reddit.com/r/all"), "reddit.com");
  assert.equal(normalizeSite("  news.ycombinator.com:443  "), "news.ycombinator.com");
  assert.equal(normalizeSite("*.twitter.com"), "twitter.com");
});

test("normalizeSite rejects junk", () => {
  for (const bad of ["", "   ", "hello", "http://", "foo..com", 42, null]) {
    assert.equal(normalizeSite(bad), null, String(bad));
  }
});

test("mergeSites dedupes and sorts", () => {
  assert.deepEqual(mergeSites(["b.com", "a.com"], ["a.com", "c.com"]), ["a.com", "b.com", "c.com"]);
});
