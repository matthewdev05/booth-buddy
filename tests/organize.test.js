// tests/organize.test.js
// The note-organizing function: access code, input checks, AI reply parsing, and counting.

import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fakeRes, fakeRedis, installFakeFetch, claudeReply } from "./helpers.js";

// Environment must be set before the code under test is imported.
process.env.ACCESS_CODE = "TEST-CODE";
process.env.KV_REST_API_URL = "https://fake-redis";
process.env.KV_REST_API_TOKEN = "test-token";
process.env.ANTHROPIC_API_KEY = "fake-key-for-tests";
const { default: organize, cleanContact } = await import("../api/organize.js");

const GOOD_JSON = '{"name":"Maya","company":"Capital One","role":"Recruiter","points":["Apps open in January"],"next":"Connect on LinkedIn","linkedin":"Hi Maya, great meeting you at AfroTech!"}';
const USER = "aaaaaaaa-1111-2222-3333-444444444444";

let redis;
let calls;
beforeEach(() => {
  redis = fakeRedis();
  calls = installFakeFetch({ redis, aiReply: claudeReply("Here you go:\n" + GOOD_JSON) });
});

async function send(body, method = "POST") {
  const res = fakeRes();
  await organize({ method, body }, res);
  return res;
}

test("only accepts POST", async () => {
  const res = await send({}, "GET");
  assert.equal(res.statusCode, 405);
});

test("rejects a missing access code without calling the AI", async () => {
  const res = await send({ notes: "Met Maya" });
  assert.equal(res.statusCode, 401);
  assert.equal(calls.ai, 0);
});

test("rejects a wrong access code without calling the AI", async () => {
  const res = await send({ notes: "Met Maya", code: "WRONG" });
  assert.equal(res.statusCode, 401);
  assert.equal(calls.ai, 0);
});

test("accepts the access code in any case, with extra spaces", async () => {
  const res = await send({ notes: "Met Maya", code: "  test-code " });
  assert.equal(res.statusCode, 200);
});

test("rejects empty notes", async () => {
  const res = await send({ notes: "   ", code: "TEST-CODE" });
  assert.equal(res.statusCode, 400);
  assert.equal(calls.ai, 0);
});

test("returns the contact parsed from the AI reply, ignoring text around the JSON", async () => {
  const res = await send({ notes: "Met Maya at Capital One", code: "TEST-CODE" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.company, "Capital One");
  assert.equal(res.body.name, "Maya");
  assert.deepEqual(res.body.points, ["Apps open in January"]);
});

test("returns 502 when the AI reply has no JSON", async () => {
  installFakeFetch({ redis, aiReply: claudeReply("Sorry, I can't help with that.") });
  const res = await send({ notes: "Met Maya", code: "TEST-CODE" });
  assert.equal(res.statusCode, 502);
});

test("returns 502 with the AI's message when the AI request fails", async () => {
  installFakeFetch({ redis, aiStatus: 529, aiReply: { error: { message: "Overloaded" } } });
  const res = await send({ notes: "Met Maya", code: "TEST-CODE" });
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, "Overloaded");
});

test("counts the note and the anonymous user", async () => {
  await send({ notes: "Met Maya", code: "TEST-CODE", uid: USER });
  await send({ notes: "Met Sam", code: "TEST-CODE", uid: USER });
  assert.equal(redis.values["bb:notes"], 2);
  assert.equal(redis.sets["bb:users"].size, 1);
});

test("does not count requests with a wrong access code", async () => {
  await send({ notes: "Met Maya", code: "WRONG", uid: USER });
  assert.equal(redis.values["bb:notes"], undefined);
});

test("counts the note but not the user when the device ID looks wrong", async () => {
  await send({ notes: "Met Maya", code: "TEST-CODE", uid: "<script>" });
  assert.equal(redis.values["bb:notes"], 1);
  assert.equal(redis.sets["bb:users"], undefined);
});

test("returns 502 when the AI reply has broken JSON", async () => {
  installFakeFetch({ redis, aiReply: claudeReply('{"name": "Maya", "company": }') });
  const res = await send({ notes: "Met Maya", code: "TEST-CODE" });
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, "AI reply wasn't valid JSON");
});

test("fills in missing fields and drops bad key points", () => {
  const c = cleanContact({ name: "  Maya ", points: ["Apps open soon", 42, "", "Ask about Houston", "Three", "Four"] });
  assert.equal(c.name, "Maya");
  assert.equal(c.company, "");
  assert.deepEqual(c.points, ["Apps open soon", "Ask about Houston", "Three", "Four"]);
  assert.equal(c.linkedin, "");
});

test("shortens a LinkedIn note that is too long, at a word boundary", () => {
  const long = "Hi Maya, great meeting you at AfroTech! ".repeat(10);
  const c = cleanContact({ linkedin: long });
  assert.ok(c.linkedin.length <= 280);
  assert.ok(c.linkedin.endsWith("…"));
  assert.ok(!c.linkedin.includes("  "));
});

test("rejects notes or code that aren't text with a clear 400", async () => {
  installFakeFetch({ redis, aiReply: claudeReply("{}") });
  for (const body of [{ notes: 42, code: "TEST-CODE" }, { notes: ["hi"], code: "TEST-CODE" }, { notes: "Met Maya", code: 123 }]) {
    const res = await send(body);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.error, "Code and notes must be text");
  }
});

test("explains a missing AI key without calling the AI", async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const res = await send({ notes: "Met Maya", code: "TEST-CODE" });
    assert.equal(res.statusCode, 500);
    assert.match(res.body.error, /AI key/);
    assert.equal(calls.ai, 0);
  } finally {
    process.env.ANTHROPIC_API_KEY = saved;
  }
});
