// ─────────────────────────────────────────────────────────────
// functions/index.js — HTTP Cloud Function equivalent of a
// Next.js `app/api/bookings/route.ts` handler. Validates the
// request, creates a Google Calendar event for the booking, and
// returns the event id + link. All Google credentials stay here —
// none of this file's code ever reaches the browser.
// ─────────────────────────────────────────────────────────────

import { onRequest } from "firebase-functions/v2/https";
import { defineSecret } from "firebase-functions/params";
import cors from "cors";
import { z } from "zod";
import { createBookingEvent, listEventsInWindow, listUpcomingEvents } from "./src/googleCalendar.js";
import { handlePhoneBooking } from "./src/phoneBooking.js";
import { handleFindAppointment } from "./src/findAppointment.js";
import { handleCheckAvailability } from "./src/availability.js";
import { timingSafeEqual } from "node:crypto";
import {
  createCheckoutSession as createStripeCheckoutSession,
  constructWebhookEvent,
} from "./src/stripe.js";
import { getAdminFirestore } from "./src/adminFirestore.js";
import { isRateLimited } from "./src/rateLimit.js";

const corsHandler = cors({ origin: true });

// Bound here so Firebase knows to inject them as process.env vars at
// runtime. Set the real values with (never paste secrets into chat/code):
//   firebase functions:secrets:set GOOGLE_CLIENT_EMAIL
//   firebase functions:secrets:set GOOGLE_PRIVATE_KEY
//   firebase functions:secrets:set GOOGLE_CALENDAR_ID
//   firebase functions:secrets:set GOOGLE_IMPERSONATE_EMAIL
//   firebase functions:secrets:set STRIPE_SECRET_KEY
//   firebase functions:secrets:set STRIPE_WEBHOOK_SECRET
const GOOGLE_CLIENT_EMAIL = defineSecret("GOOGLE_CLIENT_EMAIL");
const GOOGLE_PRIVATE_KEY = defineSecret("GOOGLE_PRIVATE_KEY");
const GOOGLE_CALENDAR_ID = defineSecret("GOOGLE_CALENDAR_ID");
const GOOGLE_IMPERSONATE_EMAIL = defineSecret("GOOGLE_IMPERSONATE_EMAIL");
const STRIPE_SECRET_KEY = defineSecret("STRIPE_SECRET_KEY");
const STRIPE_WEBHOOK_SECRET = defineSecret("STRIPE_WEBHOOK_SECRET");
// Shared secret the Retell phone agent sends in the "x-booking-secret"
// header, so only our agent can book through phoneBooking.
//   firebase functions:secrets:set RETELL_BOOKING_SECRET
const RETELL_BOOKING_SECRET = defineSecret("RETELL_BOOKING_SECRET");

// One request = one calendar event = one session of a booking. A 4-hour
// package (2 sessions) means the frontend calls this route twice.
const bookingSchema = z.object({
  sessionNumber: z.number().int().positive(),
  studentName: z.string().min(1),
  studentEmail: z.string().email(),
  parentName: z.string().optional(),
  dob: z.string().min(1),
  address: z.string().min(1),
  city: z.string().min(1),
  state: z.string().min(1),
  zip: z.string().min(1),
  country: z.string().min(1),
  phone: z.string().min(1),
  parentPhone: z.string().optional(),
  packageTitle: z.string().min(1),
  packageType: z.string().max(40).optional(), // "TRAINING" | "DMV" | "MOCK TEST" | "COMBO"
  price: z.number().nonnegative(),
  // Which DMV office the road test is at (DMV/Combo/Mock packages only).
  dmvLocation: z.string().max(100).optional(),
  // Free-text note from the customer (e.g. a scheduling conflict).
  notes: z.string().max(1000).optional(),
  appointmentDate: z.string().min(1), // human-readable, for the description text
  appointmentTime: z.string().min(1), // human-readable, for the description text
  paymentMethod: z.string().min(1),
  // Local datetimes, no "Z"/offset — see googleCalendar.js for why.
  startDateTime: z.string().min(1),
  endDateTime: z.string().min(1),
});

export const createBooking = onRequest(
  {
    secrets: [
      GOOGLE_CLIENT_EMAIL,
      GOOGLE_PRIVATE_KEY,
      GOOGLE_CALENDAR_ID,
      GOOGLE_IMPERSONATE_EMAIL,
    ],
  },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed" });
        return;
      }

      const ip = req.headers["x-forwarded-for"] || req.ip || "unknown";
      if (isRateLimited(String(ip))) {
        res.status(429).json({ error: "Too many requests. Please try again later." });
        return;
      }

      const parsed = bookingSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid booking data", details: parsed.error.flatten() });
        return;
      }

      try {
        const { eventId, htmlLink } = await createBookingEvent(parsed.data);
        res.status(200).json({ eventId, htmlLink });
      } catch (err) {
        // Never log the private key or the full booking payload — just
        // enough to diagnose the failure (Google's error + who it was for).
        // Plain console.error, not the firebase-functions `logger` module —
        // Cloud Functions captures console output automatically, and the
        // `logger` import was found to hang during local testing.
        console.error("Google Calendar event creation failed", {
          message: err?.message,
          code: err?.code,
          errors: err?.errors,
          studentEmail: parsed.data.studentEmail,
          sessionNumber: parsed.data.sessionNumber,
        });
        res.status(500).json({ error: "Could not create the calendar event." });
      }
    });
  }
);

// ─────────────────────────────────────────────────────────────
// Stripe: "Pay Now" online payment
//
// createCheckoutSession — called from the booking form when the
// customer picks "Pay Now". Creates a Stripe-hosted Checkout page for
// the booking's total price and returns its URL; the browser redirects
// there directly. No card details ever touch our own servers.
//
// stripeWebhook — called by Stripe itself (never the browser) once a
// Checkout Session actually completes. This is the source of truth for
// "did the customer really pay" — the browser redirect back to our
// success page is not trusted on its own, since a user could reload or
// share that URL without having paid. On a verified
// `checkout.session.completed` event, marks the matching Firestore
// booking as paid.
// ─────────────────────────────────────────────────────────────

const checkoutSessionSchema = z.object({
  bookingId: z.string().min(1),
  packageTitle: z.string().min(1),
  priceUsd: z.number().positive(),
  studentEmail: z.string().email(),
  successUrl: z.string().url(),
  cancelUrl: z.string().url(),
});

export const createCheckoutSession = onRequest(
  { secrets: [STRIPE_SECRET_KEY] },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed" });
        return;
      }

      const ip = req.headers["x-forwarded-for"] || req.ip || "unknown";
      if (isRateLimited(String(ip))) {
        res.status(429).json({ error: "Too many requests. Please try again later." });
        return;
      }

      const parsed = checkoutSessionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "Invalid checkout data", details: parsed.error.flatten() });
        return;
      }

      try {
        const { url } = await createStripeCheckoutSession(parsed.data);
        res.status(200).json({ url });
      } catch (err) {
        console.error("Stripe checkout session creation failed", {
          message: err?.message,
          bookingId: parsed.data.bookingId,
        });
        res.status(500).json({ error: "Could not start checkout." });
      }
    });
  }
);

// No `corsHandler` here on purpose — this endpoint is only ever called
// server-to-server by Stripe, never by a browser.
export const stripeWebhook = onRequest(
  { secrets: [STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET] },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method not allowed");
      return;
    }

    let event;
    try {
      event = await constructWebhookEvent(req.rawBody, req.headers["stripe-signature"]);
    } catch (err) {
      console.error("Stripe webhook signature verification failed", { message: err?.message });
      res.status(400).send("Invalid signature");
      return;
    }

    if (event.type === "checkout.session.completed") {
      const bookingId = event.data.object.metadata?.bookingId;
      if (bookingId) {
        try {
          const db = await getAdminFirestore();
          await db.collection("bookings").doc(bookingId).update({
            paymentStatus: "paid",
            paidAt: new Date(),
          });
        } catch (err) {
          console.error("Failed to mark booking paid after Stripe webhook", {
            message: err?.message,
            bookingId,
          });
          // Still 200 below — Stripe would otherwise retry indefinitely for
          // an error that's on our side, not something retrying fixes.
        }
      }
    }

    res.status(200).send();
  }
);

// ─────────────────────────────────────────────────────────────
// phoneBooking — called server-to-server by the Retell AI phone agent
// (as a Custom Function) when a caller books a lesson. Counts the
// lessons already on the calendar at that time and books only if fewer
// than MAX_CONCURRENT_LESSONS (one per instructor) are there. See
// src/phoneBooking.js for the logic.
//
// No `corsHandler`: browsers never call this, only Retell does.
// ─────────────────────────────────────────────────────────────

const MAX_CONCURRENT_LESSONS = 2; // raise when you add an instructor

function secretMatches(given, expected) {
  const a = Buffer.from(String(given || ""));
  const b = Buffer.from(String(expected || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export const phoneBooking = onRequest(
  {
    secrets: [
      GOOGLE_CLIENT_EMAIL,
      GOOGLE_PRIVATE_KEY,
      GOOGLE_CALENDAR_ID,
      GOOGLE_IMPERSONATE_EMAIL,
      RETELL_BOOKING_SECRET,
    ],
  },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }
    if (!secretMatches(req.headers["x-booking-secret"], process.env.RETELL_BOOKING_SECRET)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      const result = await handlePhoneBooking(req.body, {
        listEventsInWindow,
        createBookingEvent,
        maxConcurrent: MAX_CONCURRENT_LESSONS,
      });
      // Always 200 with a readable message, so the agent can tell the
      // caller what happened (booked, full, or what's missing).
      res.status(200).json(result);
    } catch (err) {
      console.error("Phone booking failed", { message: err?.message, code: err?.code });
      res.status(200).json({
        booked: false,
        reason: "error",
        message: "The booking system had a problem. Tell the caller a representative will call them back to schedule.",
      });
    }
  }
);

// Lets the Retell phone agent look up a caller's upcoming lessons, by the
// number they are calling from first, then by email. Same shared secret
// header as phoneBooking. Read only: it never changes the calendar.
export const findAppointment = onRequest(
  {
    secrets: [
      GOOGLE_CLIENT_EMAIL,
      GOOGLE_PRIVATE_KEY,
      GOOGLE_CALENDAR_ID,
      GOOGLE_IMPERSONATE_EMAIL,
      RETELL_BOOKING_SECRET,
    ],
  },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }
    if (!secretMatches(req.headers["x-booking-secret"], process.env.RETELL_BOOKING_SECRET)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      const result = await handleFindAppointment(req.body, { listUpcomingEvents });
      res.status(200).json(result);
    } catch (err) {
      console.error("Appointment lookup failed", { message: err?.message, code: err?.code });
      res.status(200).json({
        found: false,
        matched_by: "error",
        appointments: [],
        message: "The lookup had a problem. Tell the caller a representative will call or text to confirm.",
      });
    }
  }
);

// ─────────────────────────────────────────────────────────────
// checkAvailability — called by the website's booking form before it saves
// a booking. Answers, for each session, whether an instructor is free then,
// counting 30 minutes of travel time before and after every lesson (same
// rule as phoneBooking). Read only, and it returns only yes/no per session,
// so it needs no secret. See src/availability.js.
// ─────────────────────────────────────────────────────────────
// The booking form asks once per date a customer picks, so allow plenty.
const AVAILABILITY_REQUESTS_PER_10_MIN = 60;

export const checkAvailability = onRequest(
  {
    secrets: [
      GOOGLE_CLIENT_EMAIL,
      GOOGLE_PRIVATE_KEY,
      GOOGLE_CALENDAR_ID,
      GOOGLE_IMPERSONATE_EMAIL,
    ],
  },
  (req, res) => {
    corsHandler(req, res, async () => {
      if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed" });
        return;
      }
      const ip = req.headers["x-forwarded-for"] || req.ip || "unknown";
      if (isRateLimited(String(ip), AVAILABILITY_REQUESTS_PER_10_MIN)) {
        res.status(429).json({ error: "Too many requests. Please try again later." });
        return;
      }
      try {
        const result = await handleCheckAvailability(req.body, {
          listEventsInWindow,
          maxConcurrent: MAX_CONCURRENT_LESSONS,
        });
        res.status(result.ok ? 200 : 400).json(result);
      } catch (err) {
        console.error("Availability check failed", { message: err?.message, code: err?.code });
        res.status(500).json({ ok: false, error: "Could not check availability." });
      }
    });
  }
);
