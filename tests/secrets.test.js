// tests/secrets.test.js
// The secret check used for the access code and the stats key.

import { test } from "node:test";
import assert from "node:assert/strict";
import { sameSecret } from "../lib/secrets.js";

test("matches only the exact secret", () => {
  assert.equal(sameSecret("abc123", "abc123"), true);
  assert.equal(sameSecret("abc124", "abc123"), false);
  assert.equal(sameSecret("abc12", "abc123"), false);
});

test("never matches when the real secret is missing or empty", () => {
  assert.equal(sameSecret("", ""), false);
  assert.equal(sameSecret("anything", undefined), false);
});

test("rejects guesses that are not text", () => {
  assert.equal(sameSecret(undefined, "abc123"), false);
  assert.equal(sameSecret(["abc123"], "abc123"), false);
});
