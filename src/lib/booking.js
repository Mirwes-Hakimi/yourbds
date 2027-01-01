// ─────────────────────────────────────────────────────────────
// booking.js — shared between BookingPage.jsx (submitting a new
// booking) and BookingSuccess.jsx (finishing a booking after online
// payment) — calendar sync, confirmation emails, and the date/time
// formatting both pages need identically.
// ─────────────────────────────────────────────────────────────

import emailjs from "@emailjs/browser";
import {
  EMAILJS_SERVICE_ID,
  EMAILJS_TEMPLATE_ID,
  EMAILJS_PUBLIC_KEY,
  SCHOOL_NOTIFY_EMAIL,
} from "../emailjs.config";

export const STUDENT_STATE = "California";
export const STUDENT_COUNTRY = "United States";
export const PAYMENT_METHOD_LABEL_LATER = "Pay at session (no payment collected at booking)";
export const PAYMENT_METHOD_LABEL_ONLINE = "Paid online at booking";

// Rejects with `message` if `promise` hasn't settled within `ms` — so a
// slow/stuck network call can never leave a button/page stuck forever.
export const withTimeout = (promise, ms, message) =>
  Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);

// Format a "HH:MM" 24-hour string as "8:00 AM" for display
export const formatTime12 = (timeStr) => {
  if (!timeStr) return "TBD";
  const [hh, mm] = timeStr.split(":");
  const d = new Date();
  d.setHours(parseInt(hh, 10));
  d.setMinutes(parseInt(mm, 10));
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
};

// Turns a booking's sessions into "Session 1: Mon Apr 14, 10:00 AM to 12:00 PM" lines
export const buildSessionsText = (sessions) =>
  sessions
    .map((s, i) => {
      const dateLabel = s.date ? new Date(s.date + "T00:00:00").toDateString() : "TBD";
      return `Session ${i + 1}: ${dateLabel}, ${formatTime12(s.startTime)} to ${formatTime12(s.endTime)}`;
    })
    .join("\n");

// Asks the checkAvailability Cloud Function whether an instructor is free
// for each session, counting 30 minutes of travel time before and after
// every lesson already on the calendar. Returns the 0-based indexes of the
// sessions that are NOT available, or null if the check couldn't run (not
// configured, network error, timeout). On null the form books as before,
// so a hiccup here never stops a customer from booking.
//
// The URL comes from VITE_AVAILABILITY_FUNCTION_URL, or else is derived
// from VITE_CALENDAR_FUNCTION_URL (same project and region, so only the
// function name differs).
// Works with both address styles Firebase gives a function:
//   https://us-central1-PROJECT.cloudfunctions.net/createBooking
//   https://createbooking-HASH-uc.a.run.app   (what the live site uses)
// Both functions share the same project, region and HASH, so only the name
// part changes.
export const deriveAvailabilityUrl = (calendarUrl) => {
  const url = String(calendarUrl || "").trim().replace(/\/+$/, "");
  if (/\/createBooking$/.test(url)) return url.replace(/\/createBooking$/, "/checkAvailability");
  if (/^https:\/\/createbooking-[a-z0-9-]+\.a\.run\.app$/i.test(url)) {
    return url.replace(/^https:\/\/createbooking-/i, "https://checkavailability-");
  }
  return "";
};

const availabilityUrl = () => {
  const url =
    import.meta.env.VITE_AVAILABILITY_FUNCTION_URL ||
    deriveAvailabilityUrl(import.meta.env.VITE_CALENDAR_FUNCTION_URL);
  if (!url) console.error("Availability check URL is not set, showing all times.");
  return url;
};

// For the booking form's time list: asks which of `starts` ("HH:MM") on
// `date` ("YYYY-MM-DD") have an instructor free for `duration` minutes,
// travel time included, reading the live Google Calendar. Returns an object
// like { "10:00": false, "10:30": true }, or null if the check couldn't run
// (then the form shows every time, as before).
export const fetchDayAvailability = async (date, duration, starts) => {
  const functionUrl = availabilityUrl();
  if (!functionUrl || !date || starts.length === 0) return null;
  try {
    const response = await withTimeout(
      fetch(functionUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date, duration, starts }),
      }),
      15000,
      "Availability check timed out"
    );
    if (!response.ok) throw new Error(`Availability check failed (${response.status})`);
    const body = await response.json();
    if (!body?.ok || !Array.isArray(body.slots)) throw new Error("Bad availability response");
    return Object.fromEntries(body.slots.map((s) => [s.start, s.available !== false]));
  } catch (err) {
    console.error("Could not load open times, showing all times:", err);
    return null;
  }
};

export const findUnavailableSessions = async (sessions) => {
  const functionUrl = availabilityUrl();
  if (!functionUrl) return null;

  try {
    const response = await withTimeout(
      fetch(functionUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessions: sessions.map((s) => ({
            start: `${s.date}T${s.startTime}`,
            end: `${s.date}T${s.endTime}`,
          })),
        }),
      }),
      15000,
      "Availability check timed out"
    );
    if (!response.ok) throw new Error(`Availability check failed (${response.status})`);
    const body = await response.json();
    if (!body?.ok || !Array.isArray(body.sessions)) throw new Error("Bad availability response");
    return body.sessions
      .map((s, i) => (s.available === false ? i : -1))
      .filter((i) => i >= 0);
  } catch (err) {
    console.error("Availability check could not run, booking anyway:", err);
    return null;
  }
};

// Creates one Google Calendar event (via the createBooking Cloud Function)
// for a single session. Best effort — a failure here never blocks the
// booking itself, since Firestore is already the source of truth by the
// time this runs.
export const syncSessionToCalendar = async (session, sessionNumber, bookingInfo) => {
  const functionUrl = import.meta.env.VITE_CALENDAR_FUNCTION_URL;
  if (!functionUrl) {
    console.error("VITE_CALENDAR_FUNCTION_URL is not set — skipping calendar sync.");
    return { status: "error" };
  }

  const payload = {
    sessionNumber,
    studentName: bookingInfo.studentName,
    studentEmail: bookingInfo.studentEmail,
    parentName: bookingInfo.parentName || undefined,
    dob: bookingInfo.dob,
    address: bookingInfo.address,
    city: bookingInfo.city,
    state: STUDENT_STATE,
    zip: bookingInfo.zip,
    country: STUDENT_COUNTRY,
    phone: bookingInfo.phone,
    parentPhone: bookingInfo.parentPhone || undefined,
    packageTitle: bookingInfo.packageTitle,
    // Lets the calendar function tailor the event notes (e.g. no training
    // break policy on a DMV road test day).
    packageType: bookingInfo.packageType || undefined,
    price: bookingInfo.price,
    // Which DMV the road test is at — shown in the calendar event title.
    dmvLocation: bookingInfo.dmvLocation || undefined,
    // Anything else the customer wants the instructor/school to know
    // (e.g. a scheduling conflict, a note about the address, etc.).
    notes: bookingInfo.notes || undefined,
    appointmentDate: session.date,
    appointmentTime: formatTime12(session.startTime),
    paymentMethod: bookingInfo.paymentMethod,
    // Local datetime, no offset — the function pairs this with an IANA
    // timeZone so Google resolves PDT/PST correctly for this exact date.
    startDateTime: `${session.date}T${session.startTime}:00`,
    endDateTime: `${session.date}T${session.endTime}:00`,
  };

  try {
    const response = await withTimeout(
      fetch(functionUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
      // 25s, not 15s — a cold-started Cloud Function can genuinely take this
      // long, and a too-tight timeout here was one cause of sessions being
      // marked "failed" even though the calendar event was created moments
      // later. This doesn't cancel the underlying request either way (see
      // withTimeout above) — it only affects how soon the UI gives up on it.
      25000,
      "Calendar sync timed out"
    );

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `Calendar sync failed (${response.status})`);
    }

    const { htmlLink } = await response.json();
    return { status: "success", htmlLink };
  } catch (err) {
    console.error(`Calendar sync failed for session ${sessionNumber}:`, err);
    return { status: "error" };
  }
};

// Sends the booking confirmation email to both the customer and the
// school — best effort, failures are just logged (never blocks the UI).
export const sendBookingEmails = async ({ toEmail, ...emailFields }) => {
  const [customerResult, schoolResult] = await Promise.allSettled([
    emailjs.send(
      EMAILJS_SERVICE_ID,
      EMAILJS_TEMPLATE_ID,
      { ...emailFields, to_email: toEmail },
      EMAILJS_PUBLIC_KEY
    ),
    emailjs.send(
      EMAILJS_SERVICE_ID,
      EMAILJS_TEMPLATE_ID,
      { ...emailFields, to_email: SCHOOL_NOTIFY_EMAIL },
      EMAILJS_PUBLIC_KEY
    ),
  ]);

  if (customerResult.status === "rejected") {
    console.error("Customer confirmation email failed:", customerResult.reason);
  }
  if (schoolResult.status === "rejected") {
    console.error("School notification email failed:", schoolResult.reason);
  }
};
