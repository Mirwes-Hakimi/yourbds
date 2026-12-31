// Run with: node --test test/*.test.js (inside functions/)
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleCheckAvailability } from "../src/availability.js";

const ev = (s, e, summary) => ({ status: "confirmed", summary, start: { dateTime: s }, end: { dateTime: e } });
const twoAt8 = async () => [
  ev("2027-01-02T08:00:00-08:00", "2027-01-02T10:00:00-08:00", "Session 1: A & Best Driving School"),
  ev("2027-01-02T08:00:00-08:00", "2027-01-02T10:00:00-08:00", "Session 1: B & Best Driving School"),
];

test("website check: two lessons 8-10 AM block 10 AM but not 10:30 AM", async () => {
  const res = await handleCheckAvailability(
    { sessions: [
      { start: "2027-01-02T10:00", end: "2027-01-02T12:00" },
      { start: "2027-01-02T10:30", end: "2027-01-02T12:30" },
    ] },
    { listEventsInWindow: twoAt8 }
  );
  assert.equal(res.ok, true);
  assert.deepEqual(res.sessions.map((s) => s.available), [false, true]);
});

test("website check reads the calendar 30 minutes past each side", async () => {
  let seen;
  await handleCheckAvailability(
    { sessions: [{ start: "2027-01-02T10:00", end: "2027-01-02T12:00" }] },
    { listEventsInWindow: async (min, max) => { seen = [min, max]; return []; } }
  );
  assert.deepEqual(seen, ["2027-01-02T09:30:00-08:00", "2027-01-02T12:30:00-08:00"]);
});

test("website check: one lesson leaves the other instructor free", async () => {
  const res = await handleCheckAvailability(
    { sessions: [{ start: "2027-01-02T10:00", end: "2027-01-02T12:00" }] },
    { listEventsInWindow: async () => (await twoAt8()).slice(0, 1) }
  );
  assert.equal(res.sessions[0].available, true);
});

test("website check rejects bad input without reading the calendar", async () => {
  const deps = { listEventsInWindow: async () => { throw new Error("should not be called"); } };
  assert.equal((await handleCheckAvailability({}, deps)).ok, false);
  assert.equal((await handleCheckAvailability({ sessions: [{ start: "tomorrow", end: "later" }] }, deps)).ok, false);
  assert.equal((await handleCheckAvailability({ sessions: [{ start: "2027-01-02T12:00", end: "2027-01-02T10:00" }] }, deps)).ok, false);
});
