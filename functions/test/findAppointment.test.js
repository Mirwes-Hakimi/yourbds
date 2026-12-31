import { test } from "node:test";
import assert from "node:assert/strict";
import { phoneKey, eventPhones, studentName, matchEvents, handleFindAppointment } from "../src/findAppointment.js";

const NOW = Date.parse("2026-12-31T08:00:00Z");

const lesson = (name, email, start, end, phones, summaryName = name, extra = {}) => ({
  status: "confirmed",
  summary: `Session 1: ${summaryName} & Best Driving School`,
  attendees: [{ email }],
  description: [
    `Invitee name: ${name}`,
    `Invitee email: ${email}`,
    `Student Number: ${phones[0] ?? "Not provided"}`,
    `Phone Number: ${phones[1] ?? "Not provided"}`,
    "Package: 2 Hours",
  ].join("\n"),
  start: { dateTime: start },
  end: { dateTime: end },
  ...extra,
});

const events = [
  lesson("Niyla Robinson", "kapesh2@gmail.com", "2027-01-03T09:00:00-08:00", "2027-01-03T11:00:00-08:00", ["17076563755", "9168274259"]),
  lesson("Daniela Bernuy", "danielabernuy1@gmail.com", "2027-01-05T10:30:00-08:00", "2027-01-05T12:30:00-08:00", ["+1 415 316 7689", "+1 510 314 9605"]),
  lesson("Jasmine  shewl ", "ooodatsnice@gmail.com", "2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", ["9254469095", "9252067732"]),
  lesson("jasmine  shewl ", "ooodatsnice@gamil.com", "2027-01-05T13:00:00-08:00", "2027-01-05T15:00:00-08:00", ["9254469095", "9252067732"]),
  lesson("Old Lesson", "old@gmail.com", "2026-12-20T09:00:00-08:00", "2026-12-20T11:00:00-08:00", ["9255550000"]),
];

test("phoneKey keeps the last 10 digits", () => {
  assert.equal(phoneKey("+1 (925) 334-8542"), "9253348542");
  assert.equal(phoneKey("+19253348542"), "9253348542");
  assert.equal(phoneKey("12792844260"), "2792844260");
  assert.equal(phoneKey("Not provided"), "");
  assert.equal(phoneKey("555-1234"), "");
});

test("eventPhones reads both phone lines in any format", () => {
  assert.deepEqual([...eventPhones(events[1])].sort(), ["4153167689", "5103149605"]);
});

test("studentName prefers the description, falls back to the title", () => {
  assert.equal(studentName(events[0]), "Niyla Robinson");
  assert.equal(studentName({ summary: "Session 2: El Cerrito DMV - Jane Doe & Best Driving School" }), "Jane Doe");
});

test("matches by the caller's phone first, including the parent's number", () => {
  const r = matchEvents(events, { phone: "+19168274259" }, NOW);
  assert.equal(r.matchedBy, "phone");
  assert.equal(r.appointments.length, 1);
  assert.equal(r.appointments[0].student_name, "Niyla Robinson");
  assert.equal(r.appointments[0].day, "Sunday, January 3");
  assert.equal(r.appointments[0].time, "9 AM");
});

test("falls back to email when the phone finds nothing", () => {
  const r = matchEvents(events, { phone: "+19995550123", email: "DanielaBernuy1@gmail.com" }, NOW);
  assert.equal(r.matchedBy, "email");
  assert.equal(r.appointments[0].student_name, "Daniela Bernuy");
  assert.equal(r.appointments[0].time, "10:30 AM");
});

test("a lesson saved twice shows once, and past lessons are skipped", () => {
  const dup = matchEvents(events, { phone: "925-446-9095" }, NOW);
  assert.equal(dup.appointments.length, 1);
  const past = matchEvents(events, { phone: "9255550000" }, NOW);
  assert.equal(past.matchedBy, "none");
});

test("handleFindAppointment returns a readable answer and searches 120 days", async () => {
  let window;
  const deps = {
    listUpcomingEvents: async (a, b) => {
      window = [a, b];
      return events;
    },
  };
  const hit = await handleFindAppointment({ name: "find_appointment", args: { phone: "+19168274259" } }, deps, NOW);
  assert.equal(hit.found, true);
  assert.match(hit.message, /Niyla Robinson, Sunday, January 3 at 9 AM/);
  assert.equal(Date.parse(window[1]) - Date.parse(window[0]), 120 * 24 * 60 * 60 * 1000);

  const miss = await handleFindAppointment({ phone: "+19995550123" }, deps, NOW);
  assert.equal(miss.found, false);
  assert.match(miss.message, /Ask for the email/);

  const empty = await handleFindAppointment({}, deps, NOW);
  assert.equal(empty.found, false);
});
