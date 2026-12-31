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
  localToUtcMs,
  countBusyInstructors,
} from "./phoneBooking.js";

const MAX_SESSIONS = 6;
const MAX_SESSION_MINUTES = 8 * 60;

// body: { sessions: [{ start: "2027-01-02T10:00", end: "2027-01-02T12:00" }, ...] }
// Returns { ok: true, sessions: [{ start, available }] } or { ok: false, error }.
export async function handleCheckAvailability(body, deps) {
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
