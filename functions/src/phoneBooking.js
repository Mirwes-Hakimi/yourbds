// ─────────────────────────────────────────────────────────────
// phoneBooking.js — logic behind the `phoneBooking` Cloud Function,
// which the Retell AI phone agent calls as a Custom Function when a
// caller wants to book a lesson.
//
// We have more than one instructor, so two lessons at the same time
// are fine. Retell's own Google Calendar "check availability" tool
// treats the whole calendar as one person and refuses any overlap.
// This check instead COUNTS the lessons already on the calendar during
// the requested slot (website bookings included, since they land on the
// same calendar) and only books if fewer than `maxConcurrent` are there.
//
// Everything here except `handlePhoneBooking`'s injected deps is pure,
// so it can be unit tested without Google credentials.
// ─────────────────────────────────────────────────────────────

export const TIME_ZONE = "America/Los_Angeles";
export const DEFAULT_MAX_CONCURRENT = 2; // number of instructors
export const DEFAULT_DURATION_MINUTES = 120; // one standard session
// Instructors need about 30 minutes to drive between students, so a lesson
// only counts as free time once 30 minutes have passed since it ended (and
// 30 minutes before it starts). Two lessons 8-10 AM mean the next ones can
// start at 10:30 AM.
export const TRAVEL_BUFFER_MINUTES = 30;
const MAX_DAYS_AHEAD = 180;

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;

// "2027-01-02T12:00" or "2027-01-02T12:00:00" -> parts, or null.
export function parseLocal(local) {
  const m = LOCAL_RE.exec(String(local || "").trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s] = m;
  const parts = { y: +y, mo: +mo, d: +d, h: +h, mi: +mi, s: s ? +s : 0 };
  // Reject impossible dates like 2027-02-30 by round-tripping.
  const t = new Date(Date.UTC(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s));
  if (
    t.getUTCFullYear() !== parts.y ||
    t.getUTCMonth() !== parts.mo - 1 ||
    t.getUTCDate() !== parts.d ||
    t.getUTCHours() !== parts.h ||
    t.getUTCMinutes() !== parts.mi
  ) {
    return null;
  }
  return parts;
}

const pad = (n) => String(n).padStart(2, "0");

function formatLocal(p) {
  return `${p.y}-${pad(p.mo)}-${pad(p.d)}T${pad(p.h)}:${pad(p.mi)}:${pad(p.s)}`;
}

// Adds minutes to a local wall-clock time (no time zone involved).
export function addMinutesLocal(local, minutes) {
  const p = parseLocal(local);
  if (!p) throw new Error(`Bad local datetime: ${local}`);
  const t = new Date(Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) + minutes * 60000);
  return formatLocal({
    y: t.getUTCFullYear(),
    mo: t.getUTCMonth() + 1,
    d: t.getUTCDate(),
    h: t.getUTCHours(),
    mi: t.getUTCMinutes(),
    s: t.getUTCSeconds(),
  });
}

// Offset of `zone` from UTC at instant `ms`, in minutes (e.g. -480 for PST).
function zoneOffsetMinutes(ms, zone) {
  const name = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    timeZoneName: "longOffset",
  })
    .formatToParts(new Date(ms))
    .find((x) => x.type === "timeZoneName").value; // "GMT-08:00" or "GMT"
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  if (!m) return 0;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (+m[2] * 60 + +(m[3] || 0));
}

// Local Los Angeles wall-clock time -> UTC milliseconds.
export function localToUtcMs(local, zone = TIME_ZONE) {
  const p = parseLocal(local);
  if (!p) throw new Error(`Bad local datetime: ${local}`);
  const naive = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  // Two passes so times near a DST switch resolve to the right offset.
  let ms = naive - zoneOffsetMinutes(naive, zone) * 60000;
  ms = naive - zoneOffsetMinutes(ms, zone) * 60000;
  return ms;
}

// Local Los Angeles time -> RFC 3339 with offset, e.g. "2027-01-02T12:00:00-08:00".
export function localToRfc3339(local, zone = TIME_ZONE) {
  const ms = localToUtcMs(local, zone);
  const off = zoneOffsetMinutes(ms, zone);
  const sign = off < 0 ? "-" : "+";
  const abs = Math.abs(off);
  const p = parseLocal(local);
  return `${formatLocal(p)}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

// Counts calendar events that overlap [startMs, endMs). Skips cancelled
// events, all-day events and events marked "free" (transparent), since
// those don't take an instructor.
// The lessons on the calendar as [startMs, endMs] pairs. Skips cancelled,
// all-day and "free" (transparent) events, since those don't take an
// instructor. The same lesson saved twice (same title, ignoring case and
// spacing, with the same start and end) counts once, so a duplicate website
// booking doesn't block a free instructor.
export function lessonIntervals(events) {
  const seen = new Set();
  const out = [];
  for (const ev of events || []) {
    if (!ev || ev.status === "cancelled") continue;
    if (ev.transparency === "transparent") continue;
    const s = ev.start?.dateTime;
    const e = ev.end?.dateTime;
    if (!s || !e) continue; // all-day event
    const evStart = Date.parse(s);
    const evEnd = Date.parse(e);
    if (Number.isNaN(evStart) || Number.isNaN(evEnd)) continue;
    const title = String(ev.summary || "").toLowerCase().replace(/\s+/g, " ").trim();
    const key = `${title}|${evStart}|${evEnd}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([evStart, evEnd]);
  }
  return out;
}

// Student name from a lesson title like "Session 2: Jasmine Shewl & Best
// Driving School" -> "jasmine shewl". Empty if the title has no name.
export function studentKey(summary) {
  return String(summary || "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^session\s*\d+\s*:\s*/, "")
    .replace(/\s*&\s*best driving school.*$/, "")
    .trim();
}

// One student's lessons booked back to back (the next starts less than the
// travel time after the last ends, e.g. Session 1 1-3 PM and Session 2 3-5 PM)
// are one instructor's stretch with no driving in between, so they're joined
// into one block. Returns [startMs, endMs] pairs.
function joinSameStudentBackToBack(events, bufferMs) {
  const byStudent = new Map();
  const seen = new Set();
  const out = [];
  for (const ev of events || []) {
    if (!ev || ev.status === "cancelled" || ev.transparency === "transparent") continue;
    const s = Date.parse(ev.start?.dateTime || "");
    const e = Date.parse(ev.end?.dateTime || "");
    if (Number.isNaN(s) || Number.isNaN(e)) continue;
    const name = studentKey(ev.summary);
    const key = `${name}|${s}|${e}`;
    if (seen.has(key)) continue; // same lesson saved twice
    seen.add(key);
    if (!name) { out.push([s, e]); continue; }
    if (!byStudent.has(name)) byStudent.set(name, []);
    byStudent.get(name).push([s, e]);
  }
  for (const list of byStudent.values()) {
    list.sort((a, b) => a[0] - b[0]);
    let cur = null;
    for (const iv of list) {
      if (cur && iv[0] <= cur[1] + bufferMs - 1 && iv[0] >= cur[0]) {
        cur[1] = Math.max(cur[1], iv[1]);
      } else {
        if (cur) out.push(cur);
        cur = [...iv];
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

// Counts lessons that overlap [startMs, endMs).
export function countOverlapping(events, startMs, endMs) {
  return lessonIntervals(events).filter(([s, e]) => s < endMs && e > startMs).length;
}

// How many instructors are busy at the busiest moment of a new lesson
// [startMs, endMs), when each lesson keeps its instructor until `bufferMs`
// after it ends (travel time to the next student). The new lesson needs the
// same travel time after it, so it is checked as [startMs, endMs + bufferMs).
//
// This counts lessons busy at the SAME moment, not every lesson in the
// window: a lesson that ends at 12:30 and another that starts at 1:00 can be
// one instructor's back-to-back day, so together they only take one.
// (With any number of instructors, a time works exactly when this is below
// the number of instructors.)
export function busyInstructorsAtPeak(events, startMs, endMs, bufferMs) {
  const winStart = startMs;
  const winEnd = endMs + bufferMs;
  const points = [];
  for (const [s, e] of joinSameStudentBackToBack(events, bufferMs)) {
    const a = Math.max(s, winStart);
    const b = Math.min(e + bufferMs, winEnd);
    if (a < b) {
      points.push([a, 1]);
      points.push([b, -1]);
    }
  }
  // At the same moment, count ends before starts (half-open intervals).
  points.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let now = 0;
  let peak = 0;
  for (const [, d] of points) {
    now += d;
    if (now > peak) peak = now;
  }
  return peak;
}

// Instructors busy at the busiest moment of [startLocal, endLocal), travel
// time included. `listEventsInWindow(timeMinRfc3339, timeMaxRfc3339)` reads
// the calendar.
export async function countBusyInstructors(startLocal, endLocal, listEventsInWindow, buffer = TRAVEL_BUFFER_MINUTES) {
  const windowStart = addMinutesLocal(startLocal, -buffer);
  const windowEnd = addMinutesLocal(endLocal, buffer);
  const events = await listEventsInWindow(localToRfc3339(windowStart), localToRfc3339(windowEnd));
  return busyInstructorsAtPeak(events, localToUtcMs(startLocal), localToUtcMs(endLocal), buffer * 60000);
}

// Retell sends custom function calls as { call, name, args } by default,
// or just the args when "args only" is chosen. Accept both.
export function extractArgs(body) {
  if (body && typeof body === "object" && body.args && typeof body.args === "object") {
    return body.args;
  }
  return body || {};
}

const str = (v) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim());

// Validates the agent's arguments. Returns { ok, value } or { ok:false, error }.
export function validateArgs(args, nowMs = Date.now()) {
  const studentName = str(args.student_name);
  const studentEmail = str(args.student_email).toLowerCase();
  const phone = str(args.phone);
  const start = str(args.start);
  const duration = Number(args.duration_minutes || DEFAULT_DURATION_MINUTES);

  if (!studentName) return { ok: false, error: "Missing the student's name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(studentEmail)) {
    return { ok: false, error: "Missing or invalid email address." };
  }
  if (!phone) return { ok: false, error: "Missing a phone number." };
  if (!parseLocal(start)) {
    return { ok: false, error: "Start time must look like 2027-01-02T12:00:00 (Los Angeles time)." };
  }
  if (!Number.isFinite(duration) || duration < 30 || duration > 360) {
    return { ok: false, error: "Duration must be between 30 and 360 minutes." };
  }
  const startMs = localToUtcMs(start);
  if (startMs <= nowMs) return { ok: false, error: "That time has already passed." };
  if (startMs > nowMs + MAX_DAYS_AHEAD * 86400000) {
    return { ok: false, error: "That date is too far ahead to book by phone." };
  }

  const parsedPrice = Number(String(args.price ?? "").replace(/[^0-9.]/g, ""));
  return {
    ok: true,
    value: {
      studentName,
      studentEmail,
      phone,
      parentName: str(args.parent_name),
      parentPhone: str(args.parent_phone),
      dob: str(args.date_of_birth) || "Not provided",
      address: str(args.address) || "Not provided",
      city: str(args.city) || "Not provided",
      packageTitle: str(args.package) || "Phone booking",
      packageType: str(args.package_type) || undefined,
      price: Number.isFinite(parsedPrice) ? parsedPrice : 0,
      dmvLocation: str(args.dmv_location) || undefined,
      notes: str(args.notes) || undefined,
      start,
      duration,
    },
  };
}

export function humanDate(local) {
  const p = parseLocal(local);
  const d = new Date(Date.UTC(p.y, p.mo - 1, p.d));
  return d.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function humanTime(local) {
  const p = parseLocal(local);
  const h12 = p.h % 12 === 0 ? 12 : p.h % 12;
  const ampm = p.h < 12 ? "AM" : "PM";
  return p.mi ? `${h12}:${pad(p.mi)} ${ampm}` : `${h12} ${ampm}`;
}

// Main flow. `deps` are injected so this can be tested without Google:
//   listEventsInWindow(timeMinRfc3339, timeMaxRfc3339) -> events[]
//   createBookingEvent(booking) -> { eventId }
export async function handlePhoneBooking(body, deps) {
  const maxConcurrent = deps.maxConcurrent || DEFAULT_MAX_CONCURRENT;
  const checked = validateArgs(extractArgs(body), deps.nowMs ?? Date.now());
  if (!checked.ok) {
    return { booked: false, reason: "invalid", message: checked.error };
  }
  const v = checked.value;
  const end = addMinutesLocal(v.start, v.duration);

  // Look 30 minutes past each side of the requested lesson, so a lesson
  // that ends less than 30 minutes before it, or starts less than 30 minutes
  // after it, still takes that instructor.
  const buffer = deps.bufferMinutes ?? TRAVEL_BUFFER_MINUTES;
  const already = await countBusyInstructors(v.start, end, deps.listEventsInWindow, buffer);
  if (already >= maxConcurrent) {
    return {
      booked: false,
      reason: "full",
      lessons_at_that_time: already,
      message: `All ${maxConcurrent} instructors are busy then, counting ${buffer} minutes of travel time before and after each lesson. Offer the caller another time, at least ${buffer} minutes after the lessons around it end.`,
    };
  }

  const appointmentDate = humanDate(v.start);
  const appointmentTime = humanTime(v.start);
  const { eventId } = await deps.createBookingEvent({
    sessionNumber: 1,
    studentName: v.studentName,
    studentEmail: v.studentEmail,
    parentName: v.parentName,
    dob: v.dob,
    address: v.address,
    city: v.city,
    state: "California",
    zip: "Not provided",
    country: "United States",
    phone: v.phone,
    parentPhone: v.parentPhone,
    packageTitle: v.packageTitle,
    packageType: v.packageType,
    price: v.price,
    dmvLocation: v.dmvLocation,
    notes: v.notes,
    appointmentDate,
    appointmentTime,
    paymentMethod: "Pay at session (booked by phone)",
    startDateTime: v.start,
    endDateTime: end,
  });

  return {
    booked: true,
    event_id: eventId,
    message: `Booked for ${appointmentDate} at ${appointmentTime}. The student will get a calendar invite by email.`,
  };
}
