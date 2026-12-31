// Finds a caller's upcoming lessons for the Retell phone agent.
//
// Website bookings keep phone numbers only in the event description
// ("Student Number:", "Phone Number:", "Parent Phone:"), typed in many
// formats (+1 415 316 7689, 12792844260, 9254469095). So we compare only
// the last 10 digits. Phone is tried first (the caller's own number),
// then the email the caller spelled out.

import { humanDate, humanTime } from "./phoneBooking.js";

export const LOOKAHEAD_DAYS = 120;
const MAX_RESULTS = 5;
const PHONE_LINE_RE = /^(?:Student Number|Phone Number|Parent Phone|Parent phone|Phone)\s*:\s*(.+)$/gim;
const INVITEE_EMAIL_RE = /^Invitee email\s*:\s*(\S+)/im;
const INVITEE_NAME_RE = /^Invitee name\s*:\s*(.+)$/im;

const str = (v) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());

// Last 10 digits, or "" if there are fewer than 10 digits.
export function phoneKey(value) {
  const digits = str(value).replace(/\D/g, "");
  return digits.length >= 10 ? digits.slice(-10) : "";
}

export function eventPhones(ev) {
  const out = new Set();
  const text = String(ev?.description || "");
  for (const m of text.matchAll(PHONE_LINE_RE)) {
    const key = phoneKey(m[1]);
    if (key) out.add(key);
  }
  return out;
}

export function eventEmails(ev) {
  const out = new Set();
  for (const a of ev?.attendees || []) {
    if (a?.email) out.add(String(a.email).toLowerCase());
  }
  const m = String(ev?.description || "").match(INVITEE_EMAIL_RE);
  if (m) out.add(m[1].toLowerCase());
  return out;
}

export function studentName(ev) {
  const m = String(ev?.description || "").match(INVITEE_NAME_RE);
  if (m && m[1].trim()) return m[1].trim().replace(/\s+/g, " ");
  // "Session 2: Jane Doe & Best Driving School" (or with a DMV prefix).
  const s = String(ev?.summary || "");
  const t = s.replace(/^Session\s+\d+:\s*/i, "").replace(/\s*&\s*Best Driving School\s*$/i, "");
  return t.replace(/^.*\bDMV\s*-\s*/i, "").trim().replace(/\s+/g, " ");
}

function sessionNumber(ev) {
  const m = String(ev?.summary || "").match(/^Session\s+(\d+)/i);
  return m ? Number(m[1]) : null;
}

function isUsable(ev) {
  return ev && ev.status !== "cancelled" && ev.start?.dateTime && ev.end?.dateTime;
}

// The event start as a local "YYYY-MM-DDTHH:mm:ss" string. We list events
// with timeZone America/Los_Angeles, so the dateTime already is local time
// with an offset; the first 19 characters are the local part.
function localStart(ev) {
  return String(ev.start.dateTime).slice(0, 19);
}

export function matchEvents(events, { phone, email }, nowMs) {
  const key = phoneKey(phone);
  const mail = str(email).toLowerCase();
  const upcoming = (events || []).filter((ev) => isUsable(ev) && Date.parse(ev.end.dateTime) > nowMs);

  let matchedBy = "none";
  let hits = [];
  if (key) {
    hits = upcoming.filter((ev) => eventPhones(ev).has(key));
    if (hits.length) matchedBy = "phone";
  }
  if (!hits.length && mail) {
    hits = upcoming.filter((ev) => eventEmails(ev).has(mail));
    if (hits.length) matchedBy = "email";
  }

  // The same lesson saved twice counts once.
  const seen = new Set();
  const appointments = [];
  for (const ev of hits.sort((a, b) => Date.parse(a.start.dateTime) - Date.parse(b.start.dateTime))) {
    const name = studentName(ev);
    const dedupe = `${name.toLowerCase()}|${ev.start.dateTime}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const local = localStart(ev);
    appointments.push({
      student_name: name,
      session: sessionNumber(ev),
      day: humanDate(local),
      time: humanTime(local),
      start: local,
    });
    if (appointments.length >= MAX_RESULTS) break;
  }
  return { matchedBy, appointments };
}

// Retell sends { call, name, args } by default, or only the args.
function extractArgs(body) {
  if (body && typeof body === "object" && body.args && typeof body.args === "object") return body.args;
  return body || {};
}

// deps.listUpcomingEvents(timeMinRfc3339, timeMaxRfc3339) -> events[]
export async function handleFindAppointment(body, deps, nowMs = Date.now()) {
  const args = extractArgs(body);
  const phone = str(args.phone);
  const email = str(args.email);
  if (!phoneKey(phone) && !email) {
    return {
      found: false,
      matched_by: "none",
      appointments: [],
      message: "No phone number or email to search with. Ask the caller for the email they booked with.",
    };
  }

  const timeMin = new Date(nowMs).toISOString();
  const timeMax = new Date(nowMs + LOOKAHEAD_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const events = await deps.listUpcomingEvents(timeMin, timeMax);
  const { matchedBy, appointments } = matchEvents(events, { phone, email }, nowMs);

  if (!appointments.length) {
    return {
      found: false,
      matched_by: "none",
      appointments: [],
      message: email
        ? "No upcoming lessons under that phone number or email. Say a representative will call or text to confirm."
        : "No upcoming lessons under the caller's phone number. Ask for the email they booked with.",
    };
  }
  const next = appointments[0];
  return {
    found: true,
    matched_by: matchedBy,
    appointments,
    message: `Next lesson: ${next.student_name}, ${next.day} at ${next.time}. Confirm the student's name with the caller before sharing dates.`,
  };
}
