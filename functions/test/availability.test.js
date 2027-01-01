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

const quick = ["08:00", "08:30", "09:00", "10:00", "10:30", "12:30", "13:00"];

test("day mode: reads the calendar once and marks each start", async () => {
  let reads = 0;
  const res = await handleCheckAvailability(
    { date: "2027-01-02", duration: 120, starts: quick },
    { listEventsInWindow: async () => { reads += 1; return twoAt8(); } }
  );
  assert.equal(reads, 1);
  assert.equal(res.ok, true);
  const map = Object.fromEntries(res.slots.map((s) => [s.start, s.available]));
  // Two lessons 8-10 AM take both instructors until 10:30 (travel time),
  // and a lesson from 6 AM would end at 8 AM, too close to 8 AM.
  assert.deepEqual(map, {
    "08:00": false, "08:30": false, "09:00": false, "10:00": false,
    "10:30": true, "12:30": true, "13:00": true,
  });
});

test("day mode: a lesson ending less than 30 minutes before blocks the start", async () => {
  const res = await handleCheckAvailability(
    { date: "2027-01-02", duration: 120, starts: ["11:00", "11:30"] },
    { listEventsInWindow: async () => [
      ev("2027-01-02T13:15:00-08:00", "2027-01-02T15:15:00-08:00", "Session 1: A & Best Driving School"),
      ev("2027-01-02T13:15:00-08:00", "2027-01-02T15:15:00-08:00", "Session 1: B & Best Driving School"),
    ] }
  );
  // 11:00-1:00 ends 15 minutes before 1:15 (blocked); 11:30-1:30 overlaps (blocked)
  assert.deepEqual(res.slots.map((s) => s.available), [false, false]);
});

test("day mode rejects bad input without reading the calendar", async () => {
  const deps = { listEventsInWindow: async () => { throw new Error("should not be called"); } };
  assert.equal((await handleCheckAvailability({ date: "Jan 2", duration: 120, starts: ["10:00"] }, deps)).ok, false);
  assert.equal((await handleCheckAvailability({ date: "2027-01-02", duration: 0, starts: ["10:00"] }, deps)).ok, false);
  assert.equal((await handleCheckAvailability({ date: "2027-01-02", duration: 120, starts: ["25:00"] }, deps)).ok, false);
  assert.equal((await handleCheckAvailability({ date: "2027-01-02", duration: 120, starts: [] }, deps)).ok, false);
});
