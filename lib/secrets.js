// lib/secrets.js
// Compare a secret someone sent (access code, stats key) with the real one
// in a way that takes the same time whether the guess is close or not,
// so nobody can work out the secret one character at a time.

import { createHash, timingSafeEqual } from "node:crypto";

export function sameSecret(sent, real) {
  if (typeof sent !== "string" || typeof real !== "string" || !real) return false;
  // Hashing first makes both sides the same length, which timingSafeEqual needs.
  const a = createHash("sha256").update(sent).digest();
  const b = createHash("sha256").update(real).digest();
  return timingSafeEqual(a, b);
}
