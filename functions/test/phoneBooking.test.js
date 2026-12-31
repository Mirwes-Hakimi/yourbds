// Run with: node --test functions/test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addMinutesLocal,
  localToRfc3339,
  localToUtcMs,
  countOverlapping,
  validateArgs,
  handlePhoneBooking,
} from "../src/phoneBooking.js";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const ev = (s, e, extra = {}) => ({ status: "confirmed", start: { dateTime: s }, end: { dateTime: e }, ...extra });

test("local time converts with the right PST/PDT offset", () => {
  assert.equal(localToRfc3339("2027-01-02T12:00:00"), "2027-01-02T12:00:00-08:00");
  assert.equal(localToRfc3339("2027-07-02T12:00"), "2027-07-02T12:00:00-07:00");
  assert.equal(localToUtcMs("2027-01-02T12:00:00"), Date.parse("2027-01-02T20:00:00Z"));
});

test("addMinutesLocal crosses midnight", () => {
  assert.equal(addMinutesLocal("2027-01-02T23:00:00", 120), "2027-01-03T01:00:00");
});

test("countOverlapping counts a duplicate booking once", () => {
  const s = Date.parse("2027-01-05T13:00:00-08:00");
  const e = Date.parse("2027-01-05T15:00:00-08:00");
  const events = [
    ev("2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", { summary: "Session 1: Jasmine  shewl  & Best Driving School" }),
    ev("2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", { summary: "Session 1: jasmine shewl & Best Driving School" }),
    ev("2027-01-05T14:00:00-08:00", "2027-01-05T16:00:00-08:00", { summary: "Session 2: Someone Else & Best Driving School" }),
  ];
  assert.equal(countOverlapping(events, s, e), 2);
  assert.equal(countOverlapping(events.slice(0, 2), s, e), 1);
});

test("countOverlapping counts only real overlaps", () => {
  const s = Date.parse("2027-01-02T12:00:00-08:00");
  const e = Date.parse("2027-01-02T14:00:00-08:00");
  const events = [
    ev("2027-01-02T10:00:00-08:00", "2027-01-02T12:00:00-08:00"), // ends at start: no
    ev("2027-01-02T13:00:00-08:00", "2027-01-02T15:00:00-08:00"), // yes
    ev("2027-01-02T11:00:00-08:00", "2027-01-02T12:30:00-08:00"), // yes
    ev("2027-01-02T12:00:00-08:00", "2027-01-02T14:00:00-08:00", { status: "cancelled" }), // no
    ev("2027-01-02T12:00:00-08:00", "2027-01-02T14:00:00-08:00", { transparency: "transparent" }), // no
    { status: "confirmed", start: { date: "2027-01-02" }, end: { date: "2027-01-03" } }, // all-day: no
  ];
  assert.equal(countOverlapping(events, s, e), 2);
});

test("validateArgs rejects past times and bad email", () => {
  assert.equal(validateArgs({ student_name: "A", student_email: "x", phone: "1", start: "2027-01-02T12:00" }, NOW).ok, false);
  assert.equal(validateArgs({ student_name: "A", student_email: "a@b.co", phone: "1", start: "2026-12-01T12:00" }, NOW).ok, false);
  assert.equal(validateArgs({ student_name: "A", student_email: "a@b.co", phone: "1", start: "2027-01-02T12:00" }, NOW).ok, true);
});

const goodArgs = {
  student_name: "Test Student",
  student_email: "test@example.com",
  phone: "5105550100",
  start: "2027-01-02T12:00:00",
  package: "Behind The Wheel Training Package: 6 Hours",
  price: "$480",
};

test("books when one lesson is already at that time", async () => {
  let created;
  const res = await handlePhoneBooking({ args: goodArgs }, {
    nowMs: NOW,
    listEventsInWindow: async (min, max) => {
      // 30 minutes of travel time on each side of 12-2 PM
      assert.equal(min, "2027-01-02T11:30:00-08:00");
      assert.equal(max, "2027-01-02T14:30:00-08:00");
      return [ev("2027-01-02T12:00:00-08:00", "2027-01-02T14:00:00-08:00")];
    },
    createBookingEvent: async (b) => { created = b; return { eventId: "e1" }; },
  });
  assert.equal(res.booked, true);
  assert.equal(created.startDateTime, "2027-01-02T12:00:00");
  assert.equal(created.endDateTime, "2027-01-02T14:00:00");
  assert.equal(created.price, 480);
  assert.match(res.message, /Saturday, January 2 at 12 PM/);
});

test("refuses when two lessons already overlap", async () => {
  let createdCalled = false;
  const res = await handlePhoneBooking(goodArgs, {
    nowMs: NOW,
    listEventsInWindow: async () => [
      ev("2027-01-02T11:00:00-08:00", "2027-01-02T13:00:00-08:00"),
      ev("2027-01-02T13:00:00-08:00", "2027-01-02T15:00:00-08:00"),
    ],
    createBookingEvent: async () => { createdCalled = true; return { eventId: "x" }; },
  });
  assert.equal(res.booked, false);
  assert.equal(res.reason, "full");
  assert.equal(createdCalled, false);
});

test("returns a readable error for missing details", async () => {
  const res = await handlePhoneBooking({ args: { student_name: "A" } }, {
    nowMs: NOW,
    listEventsInWindow: async () => { throw new Error("should not be called"); },
    createBookingEvent: async () => { throw new Error("should not be called"); },
  });
  assert.equal(res.booked, false);
  assert.equal(res.reason, "invalid");
});

const at = (start) => ({ ...goodArgs, start });
const twoAt8 = async () => [
  ev("2027-01-02T08:00:00-08:00", "2027-01-02T10:00:00-08:00", { summary: "Session 1: A & Best Driving School" }),
  ev("2027-01-02T08:00:00-08:00", "2027-01-02T10:00:00-08:00", { summary: "Session 1: B & Best Driving School" }),
];

test("two lessons 8-10 AM: 10 AM is full because of travel time", async () => {
  const res = await handlePhoneBooking(at("2027-01-02T10:00:00"), {
    nowMs: NOW,
    listEventsInWindow: twoAt8,
    createBookingEvent: async () => { throw new Error("should not book"); },
  });
  assert.equal(res.booked, false);
  assert.equal(res.reason, "full");
  assert.match(res.message, /30 minutes/);
});

test("two lessons 8-10 AM: 10:30 AM books", async () => {
  const res = await handlePhoneBooking(at("2027-01-02T10:30:00"), {
    nowMs: NOW,
    listEventsInWindow: twoAt8,
    createBookingEvent: async () => ({ eventId: "e2" }),
  });
  assert.equal(res.booked, true);
});

test("two lessons starting at 12:15 PM block a 10 AM-12 PM lesson", async () => {
  const res = await handlePhoneBooking(at("2027-01-02T10:00:00"), {
    nowMs: NOW,
    listEventsInWindow: async () => [
      ev("2027-01-02T12:15:00-08:00", "2027-01-02T14:15:00-08:00", { summary: "Session 1: A & Best Driving School" }),
      ev("2027-01-02T12:15:00-08:00", "2027-01-02T14:15:00-08:00", { summary: "Session 1: B & Best Driving School" }),
    ],
    createBookingEvent: async () => { throw new Error("should not book"); },
  });
  assert.equal(res.booked, false);
});

test("one lesson 8-10 AM leaves the other instructor free at 10 AM", async () => {
  const res = await handlePhoneBooking(at("2027-01-02T10:00:00"), {
    nowMs: NOW,
    listEventsInWindow: async () => (await twoAt8()).slice(0, 1),
    createBookingEvent: async () => ({ eventId: "e3" }),
  });
  assert.equal(res.booked, true);
});
