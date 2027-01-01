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

test("day mode: lessons ending 12:30 and starting 1 PM can be one instructor's day", async () => {
  // Jan 5 style: 10:30-12:30 and 1-3 PM (the 1 PM lesson saved twice).
  const res = await handleCheckAvailability(
    { date: "2027-01-05", duration: 120, starts: ["11:00", "13:00"] },
    { listEventsInWindow: async () => [
      ev("2027-01-05T10:30:00-08:00", "2027-01-05T12:30:00-08:00", "Session 1: Daniela & Best Driving School"),
      ev("2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", "Session 1: Jasmine & Best Driving School"),
      ev("2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", "Session 1: jasmine & Best Driving School"),
    ] }
  );
  // 11-1: the other instructor is free (only one lesson at any moment).
  // 1-3 PM: one instructor has Jasmine, the other is free, so it books.
  assert.deepEqual(res.slots.map((s) => s.available), [true, true]);
});

test("day mode: two lessons at the same time still block", async () => {
  const res = await handleCheckAvailability(
    { date: "2027-01-05", duration: 120, starts: ["13:00", "14:30", "15:30"] },
    { listEventsInWindow: async () => [
      ev("2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", "Session 1: A & Best Driving School"),
      ev("2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", "Session 1: B & Best Driving School"),
    ] }
  );
  // Both busy until 3:30 PM (travel), so 1 PM and 2:30 PM are taken, 3:30 PM is open.
  assert.deepEqual(res.slots.map((s) => s.available), [false, false, true]);
});

test("day mode: one student's back-to-back sessions count as one instructor", async () => {
  // Jan 5: Daniela 10:30-12:30, Jasmine Session 1 1-3 PM and Session 2 3-5 PM
  // (each saved twice), Amira 4:30-6:30 PM.
  const lessons = [
    ev("2027-01-05T10:30:00-08:00", "2027-01-05T12:30:00-08:00", "Session 1: Daniela Bernuy & Best Driving School"),
    ev("2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", "Session 1: Jasmine  shewl  & Best Driving School"),
    ev("2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", "Session 1: jasmine  shewl  & Best Driving School"),
    ev("2027-01-05T15:00:00-08:00", "2027-01-05T17:00:00-08:00", "Session 2: Jasmine  shewl  & Best Driving School"),
    ev("2027-01-05T15:00:00-08:00", "2027-01-05T17:00:00-08:00", "Session 2: jasmine  shewl  & Best Driving School"),
    ev("2027-01-05T16:30:00-08:00", "2027-01-05T18:30:00-08:00", "Session 2: Amira Baterdene & Best Driving School"),
  ];
  const res = await handleCheckAvailability(
    { date: "2027-01-05", duration: 120, starts: ["11:00", "13:00", "14:00", "14:30", "15:00"] },
    { listEventsInWindow: async () => lessons }
  );
  const map = Object.fromEntries(res.slots.map((s) => [s.start, s.available]));
  // 1-3 PM: one instructor has Jasmine 1-5, the other is free until Amira at 4:30.
  // 2-4 PM needs travel until 4:30, still fine. 2:30-4:30 would run into Amira (4:30 + travel): taken.
  assert.deepEqual(map, { "11:00": true, "13:00": true, "14:00": true, "14:30": false, "15:00": false });
});
