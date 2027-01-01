// ─────────────────────────────────────────────────────────────
// availability.js — logic behind the `checkAvailability` Cloud Function,
// which the website's booking form calls before it saves a booking.
//
// Same rule as the phone agent (src/phoneBooking.js): a time is open while
// fewer than `maxConcurrent` lessons (one per instructor) are on the calendar
// in it, counting 30 minutes of travel time before and after every lesson.
// Two lessons 8-10 AM mean the next ones can start at 10:30 AM.
//
// Read only, and it only answers yes or no per session, so no student
// details ever leave the calendar.
// ─────────────────────────────────────────────────────────────

import {
  DEFAULT_MAX_CONCURRENT,
  TRAVEL_BUFFER_MINUTES,
  parseLocal,
  addMinutesLocal,
  localToRfc3339,
  localToUtcMs,
  countOverlapping,
  countBusyInstructors,
} from "./phoneBooking.js";

const MAX_SESSIONS = 6;
const MAX_SESSION_MINUTES = 8 * 60;
const MAX_DAY_STARTS = 60;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// Day mode, for the booking form's time list:
// body: { date: "2027-01-02", duration: 120, starts: ["08:00", "08:30", ...] }
// Reads the calendar once for that day and answers, for each start time,
// whether an instructor is free for `duration` minutes from then, travel
// time included. Returns { ok: true, date, slots: [{ start, available }] }.
export async function handleDayAvailability(body, deps) {
  const maxConcurrent = deps.maxConcurrent || DEFAULT_MAX_CONCURRENT;
  const buffer = deps.bufferMinutes ?? TRAVEL_BUFFER_MINUTES;
  const date = typeof body?.date === "string" ? body.date : "";
  const duration = Number(body?.duration);
  const starts = Array.isArray(body?.starts) ? body.starts : null;
  if (!DATE_RE.test(date) || !parseLocal(`${date}T00:00`)) {
    return { ok: false, error: "Send a date like 2027-01-02." };
  }
  if (!Number.isInteger(duration) || duration <= 0 || duration > MAX_SESSION_MINUTES) {
    return { ok: false, error: "Send a session length in minutes, up to 8 hours." };
  }
  if (!starts || starts.length === 0 || starts.length > MAX_DAY_STARTS || !starts.every((t) => typeof t === "string" && HHMM_RE.test(t))) {
    return { ok: false, error: "Send between 1 and 60 start times like 10:30." };
  }

  // One read covers every start: from the day's start (minus travel time)
  // to the latest possible end (plus travel time).
  const dayStart = addMinutesLocal(`${date}T00:00`, -buffer);
  const dayEnd = addMinutesLocal(`${date}T00:00`, 24 * 60 + duration + buffer);
  const events = await deps.listEventsInWindow(localToRfc3339(dayStart), localToRfc3339(dayEnd));

  const slots = starts.map((start) => {
    const s = `${date}T${start}`;
    const windowStart = addMinutesLocal(s, -buffer);
    const windowEnd = addMinutesLocal(s, duration + buffer);
    const busy = countOverlapping(events, localToUtcMs(windowStart), localToUtcMs(windowEnd));
    return { start, available: busy < maxConcurrent };
  });
  return { ok: true, date, travel_minutes: buffer, slots };
}

// body: { sessions: [{ start: "2027-01-02T10:00", end: "2027-01-02T12:00" }, ...] }
// Returns { ok: true, sessions: [{ start, available }] } or { ok: false, error }.
export async function handleCheckAvailability(body, deps) {
  if (body && typeof body === "object" && "date" in body) {
    return handleDayAvailability(body, deps);
  }
  const maxConcurrent = deps.maxConcurrent || DEFAULT_MAX_CONCURRENT;
  const buffer = deps.bufferMinutes ?? TRAVEL_BUFFER_MINUTES;
  const sessions = body?.sessions;
  if (!Array.isArray(sessions) || sessions.length === 0 || sessions.length > MAX_SESSIONS) {
    return { ok: false, error: "Send between 1 and 6 sessions." };
  }

  const checked = [];
  for (const s of sessions) {
    const start = typeof s?.start === "string" ? s.start : "";
    const end = typeof s?.end === "string" ? s.end : "";
    if (!parseLocal(start) || !parseLocal(end)) {
      return { ok: false, error: "Each session needs a start and end like 2027-01-02T10:00." };
    }
    const minutes = (localToUtcMs(end) - localToUtcMs(start)) / 60000;
    if (!(minutes > 0 && minutes <= MAX_SESSION_MINUTES)) {
      return { ok: false, error: "Each session must end after it starts, within 8 hours." };
    }
    checked.push({ start, end });
  }

  const results = [];
  for (const { start, end } of checked) {
    const busy = await countBusyInstructors(start, end, deps.listEventsInWindow, buffer);
    results.push({ start, available: busy < maxConcurrent });
  }
  return { ok: true, travel_minutes: buffer, sessions: results };
}
