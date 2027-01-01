
import React, { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { doc, setDoc, updateDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../firestore";
import { useAuth } from "../components/AuthContext";
import {
  STUDENT_STATE,
  STUDENT_COUNTRY,
  PAYMENT_METHOD_LABEL_LATER,
  withTimeout,
  formatTime12,
  buildSessionsText,
  syncSessionToCalendar,
  sendBookingEmails,
  findUnavailableSessions,
  fetchDayAvailability,
} from "../lib/booking";
import { getAttribution } from "../lib/attribution";
import { trackAppointmentScheduled } from "../lib/adPixel";
import { trackGoogleAdsConversion } from "../lib/googleAdsPixel";
import styles from "../styles/BookingPage.module.css";
import SEOHead from "../components/SEOHead";
import ZelleInfo from "../components/ZelleInfo";
import { DMV_TEST_LOCATION_SUGGESTIONS } from "../data/dmvOffices";
import { BUSINESS } from "../siteConfig";
import { PROMO_NAME, discountFor } from "../data/packages";

// Marks the dropdown's "Custom time..." option — never saved as a real
// startTime, just a signal to switch that session into manual-entry mode.
const CUSTOM_TIME_VALUE = "__custom__";

// Choices for the optional "How did you hear about us?" question.
const HEARD_FROM_OPTIONS = [
  "Google search",
  "Google Maps",
  "Yelp",
  "Instagram",
  "Facebook",
  "TikTok",
  "ChatGPT or another AI assistant",
  "Friend or family",
  "Other",
];

export default function BookingPage() {
  const { state, search } = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const selectedPackage = state?.selectedPackage || {};
  const selectedCity = state?.selectedCity || "";
  const price = state?.price || "";

  const isDMV = selectedPackage.type === "DMV";

  // Packages that involve a DMV road test ask "which DMV?" so it shows in
  // the calendar event title (e.g. "Session 1: El Cerrito DMV - Name & ...").
  // It's required when the DMV test is part of the package (DMV, Combo) and
  // optional for the Mock Test, where it just helps us practice nearby.
  const requiresDmvLocation = ["DMV", "COMBO"].includes(selectedPackage.type);
  const asksDmvLocation = requiresDmvLocation || selectedPackage.type === "MOCK TEST";

  const [formData, setFormData] = useState({              /// all form values in one object
    firstName: "",                                        // student first name
    lastName: "",                                         /// student last name
    email: "",                                            // parent / student email
    phone: "+1",                                          // student's own number
    parentPhone: "",                                      // optional — parent/guardian's number
    dob: "",
    address: "",                                          // home address (street)
    zip: "",                                              // ZIP code — needed for the calendar invite's address
    parentName: "",                                       // optional — shown on the calendar invite if provided
    dmvLocation: "",                                      // which DMV office the road test is at (DMV/Combo/Mock packages)
    notes: "",                                            // optional — anything else the customer wants us to know
    heardFrom: "",                                        // optional — how they found us
    agreedToTerms: false,                                 // terms checkbox
    sessions: [],                                         // array to store session data
  });

  // "later" (pay at session, today's default) or "now" (Stripe Checkout)
  const [paymentChoice, setPaymentChoice] = useState("later");
  const [creatingCheckout, setCreatingCheckout] = useState(false);
  const paymentCanceled = new URLSearchParams(search).get("canceled") === "1";

  // This page only works with a package/city/price carried in via
  // navigation state (set when clicking "Book Now" on a package card).
  // Landing here directly — a reload, a bookmark, "Back to Booking" from
  // an error screen — has none of that, and would otherwise fail later
  // with a confusing Firestore error instead of a clear one now.
  useEffect(() => {
    if (!selectedPackage.title) {
      navigate("/packages");
    }
  }, [selectedPackage.title, navigate]);

  // Signing up is optional — if the customer happens to be logged in,
  // save them a step by pre-filling their email.
  useEffect(() => {
    if (user?.email) {
      setFormData((prev) => (prev.email ? prev : { ...prev, email: user.email }));
    }
  }, [user]);

  const sessionCount = selectedPackage.sessions || 1;     // how many sessions this package has
  const sessionNumbers = Array.from(                     // [1, 2, ..., sessionCount]
    { length: sessionCount },
    (_, i) => i + 1
  );

  // Helper: add minutes to a "HH:MM" time string
  const addMinutesToTime = (timeStr, minutesToAdd) => {
    if (!timeStr) return "";                              // if empty, return empty
    const [hh, mm] = timeStr.split(":");                  // split "HH:MM" into parts
    const date = new Date();                              // create Date object
    date.setHours(parseInt(hh, 10));                      // set hours
    date.setMinutes(parseInt(mm, 10) + minutesToAdd);     // add minutes
    const newH = String(date.getHours()).padStart(2, "0");// format hours 2 digits
    const newM = String(date.getMinutes()).padStart(2, "0");// format minutes 2 digits
    return `${newH}:${newM}`;                             // return "HH:MM" string
  };

  // Session start time: a quick-pick dropdown of common times (every 30
  // minutes, like before) PLUS a "Custom time..." option that reveals a
  // free time picker for anything else (e.g. 3:15 to 5:15). Bounded by the
  // school's real business hours from siteConfig.js — NOT hardcoded here,
  // so this can never silently drift out of sync with the posted hours
  // again (it previously said 6 PM while the site said 7 PM).
  const sessionDuration = selectedPackage.sessionDurationMinutes || 120;
  const timeToMinutes = (hhmm) => {
    const [h, m] = hhmm.split(":").map(Number);
    return h * 60 + m;
  };
  const businessHours = BUSINESS.hours?.[0];
  const BUSINESS_START_MIN = businessHours ? timeToMinutes(businessHours.opens) : 8 * 60;
  const BUSINESS_END_MIN = businessHours ? timeToMinutes(businessHours.closes) : 18 * 60;

  // "HH:MM" helper — used for the time input's min/max attributes below.
  const minutesToTimeStr = (totalMinutes) =>
    `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;

  const earliestStart = minutesToTimeStr(BUSINESS_START_MIN);
  // Latest a session can start and still end by closing time.
  const latestStart = minutesToTimeStr(Math.max(BUSINESS_START_MIN, BUSINESS_END_MIN - sessionDuration));

  // Quick-pick times, stepped every 30 minutes, sized to this package's
  // session length, kept within business hours.
  const QUICK_PICK_STEP_MIN = 30;
  const quickPickTimes = [];
  for (
    let start = BUSINESS_START_MIN;
    start + sessionDuration <= BUSINESS_END_MIN;
    start += QUICK_PICK_STEP_MIN
  ) {
    const startTime = minutesToTimeStr(start);
    const endTime = addMinutesToTime(startTime, sessionDuration);
    quickPickTimes.push({
      startTime,
      label: `${formatTime12(startTime)} - ${formatTime12(endTime)}`,
    });
  }

  // Tracks, per session index, whether that session is in "Custom time"
  // manual-entry mode rather than showing one of the quick-pick times.
  const [customTimeSessions, setCustomTimeSessions] = useState({});

  // Live open times, per date, read from the Google Calendar through the
  // checkAvailability function (two instructors, 30 minutes of travel time
  // between lessons). { [date]: { status, slots: { "HH:MM": bool }, at } }.
  // status is "loading", "ready", or "error" (then every time is shown, as
  // before, and the check at "Book" still runs).
  const [dayAvailability, setDayAvailability] = useState({});
  const AVAILABILITY_MAX_AGE_MS = 2 * 60 * 1000; // re-read after 2 minutes

  const loadDayAvailability = async (date, extraStarts = []) => {
    if (!date) return;
    const starts = Array.from(
      new Set([...quickPickTimes.map((t) => t.startTime), ...extraStarts.filter(Boolean)])
    );
    setDayAvailability((prev) => ({
      ...prev,
      [date]: { ...(prev[date] || {}), status: "loading" },
    }));
    const slots = await fetchDayAvailability(date, sessionDuration, starts);
    setDayAvailability((prev) => ({
      ...prev,
      [date]: slots
        ? { status: "ready", slots, at: Date.now() }
        : { status: "error", slots: {}, at: Date.now() },
    }));
  };

  // Re-read a date's open times if we have none yet, they're older than
  // 2 minutes, or a custom time on it hasn't been checked.
  const refreshDayIfNeeded = (date, customStart) => {
    if (!date) return;
    const entry = dayAvailability[date];
    if (entry?.status === "loading") return;
    const stale = !entry || Date.now() - (entry.at || 0) > AVAILABILITY_MAX_AGE_MS;
    const missingCustom = customStart && entry?.status === "ready" && !(customStart in entry.slots);
    if (stale || missingCustom) loadDayAvailability(date, customStart ? [customStart] : []);
  };

  // Load open times whenever a session's date (or custom time) changes.
  const sessionDatesKey = (formData.sessions || [])
    .map((s, i) => `${s?.date || ""}|${customTimeSessions[i] ? s?.startTime || "" : ""}`)
    .join(",");
  useEffect(() => {
    (formData.sessions || []).forEach((s, i) =>
      refreshDayIfNeeded(s?.date, customTimeSessions[i] ? s?.startTime : "")
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionDatesKey]);

  // true / false when known, undefined while loading or if the check failed.
  const isTimeOpen = (date, startTime) => {
    const entry = dayAvailability[date];
    if (!entry || entry.status !== "ready" || !startTime) return undefined;
    return entry.slots[startTime];
  };
  const isDateFull = (date) => {
    const entry = dayAvailability[date];
    if (!entry || entry.status !== "ready") return false;
    return quickPickTimes.length > 0 && quickPickTimes.every((t) => entry.slots[t.startTime] === false);
  };

  // Update general (non-session) field values
  const handleFieldChange = (e) => {
    const { name, value, type, checked } = e.target;      // get info about input
    const fieldValue = type === "checkbox" ? checked : value; // checkbox uses checked
    setFormData((prev) => ({                              // update formData state
      ...prev,
      [name]: fieldValue,
    }));
  };

  // Generic function to update session-specific fields
  const handleSessionChange = (sessionIndex, field, value) => {
    setFormData((prev) => {
      const sessions = prev.sessions ? [...prev.sessions] : []; // copy existing sessions
      if (!sessions[sessionIndex]) {                        // if session obj missing
        sessions[sessionIndex] = {};                        // create empty object
      }
      sessions[sessionIndex][field] = value;                // set field value
      return {
        ...prev,
        sessions,                                           // store updated sessions
      };
    });
  };

  // When user selects a start time for a session
  const handleSessionStartChange = (sessionIndex, startTime) => {
    // Save start time
    handleSessionChange(sessionIndex, "startTime", startTime);

    // Calculate end time as +110 minutes (2:30 -> 4:20 example)
const duration = selectedPackage.sessionDurationMinutes || 120;
const endTime = addMinutesToTime(startTime, duration);

    // Save end time automatically
    handleSessionChange(sessionIndex, "endTime", endTime);
  };



  function calculateAge(dob) {
    const birth = new Date(dob);
    const today = new Date();
    let age = today.getFullYear() - birth.getFullYear();
    const monthDiff = today.getMonth() - birth.getMonth();

    if (
      monthDiff < 0 ||
      (monthDiff === 0 && today.getDate() < birth.getDate())
    ) {
      age--;
    }

    return age;
  }


  const [submitting, setSubmitting] = useState(false);

  // Stable document ID for THIS page load, generated once (not per submit
  // attempt). If a customer's first save times out on a slow connection and
  // they click submit again, this makes the retry overwrite the same
  // Firestore document instead of creating a second one — the original
  // save may still land after our own 20s timeout gives up on it, so
  // without this a slow connection could leave several identical bookings
  // behind. A page reload (not just a retry click) generates a fresh id,
  // which is correct — that's a genuinely new attempt.
  const [bookingDraftId] = useState(
    () => (typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`)
  );

  // Set once the booking is saved — swaps the form out for a confirmation
  // panel. `sessions` holds one entry per session, each tracking its own
  // Google Calendar sync status (pending -> success | error) as it resolves.
  const [bookingResult, setBookingResult] = useState(null);

  // Builds the fields syncSessionToCalendar (from ../lib/booking) needs —
  // shared shape so BookingSuccess.jsx can build the same object from a
  // Firestore doc after online payment completes.
  const buildBookingInfo = (paymentMethodLabel) => ({
    studentName: `${formData.firstName} ${formData.lastName}`,
    studentEmail: formData.email,
    parentName: formData.parentName,
    dob: formData.dob,
    address: formData.address,
    city: selectedCity,
    zip: formData.zip,
    phone: formData.phone,
    parentPhone: formData.parentPhone,
    packageTitle: selectedPackage.title,
    packageType: selectedPackage.type,
    price,
    paymentMethod: paymentMethodLabel,
    dmvLocation: formData.dmvLocation.trim(),
    notes: formData.notes.trim(),
  });

  const handleSubmit = async (e) => {
    e.preventDefault();

    // The phone field starts pre-filled with "+1", so the browser's plain
    // "required" check always passes. Count the actual digits instead:
    // a "+1" number needs 11 digits (the 1 plus 10); anything else
    // (e.g. a number typed without +1, or an international one) needs 10+.
    const phone = formData.phone.trim();
    const phoneDigits = phone.replace(/\D/g, "");
    const phoneOk = phone.startsWith("+1")
      ? phoneDigits.length === 11
      : phoneDigits.length >= 10;
    if (!phoneOk) {
      alert("Please enter the student's phone number (10 digits).");
      return;
    }

    if (requiresDmvLocation && !formData.dmvLocation.trim()) {
      alert("Please tell us which DMV you're taking your road test at.");
      return;
    }

    if (!formData.dob) {
      alert("Please enter date of birth.");
      return;
    }

    if (!formData.zip.trim()) {
      alert("Please enter your ZIP code.");
      return;
    }

    if (calculateAge(formData.dob) < 15) {
      alert("Students must be at least 15 years old to book a session.");
      return;
    }

    const now = new Date();

    for (let i = 0; i < formData.sessions.length; i++) {
      const session = formData.sessions[i];

      if (!session?.date || !session?.startTime) {
        alert(`Please complete date and time for Session ${i + 1}.`);
        return;
      }

      const selectedDateTime = new Date(`${session.date}T${session.startTime}`);

      if (selectedDateTime <= now) {
        alert(`Session ${i + 1} cannot be in the past.`);
        return;
      }

      // The time picker now accepts any minute (e.g. 10:20), not just fixed
      // slots, so check the exact start AND that the session ends by 6 PM —
      // checking only the start hour (as before) would let e.g. a 5:50 PM
      // start for a 2-hour session through, ending at 7:50 PM.
      const startMinutes = selectedDateTime.getHours() * 60 + selectedDateTime.getMinutes();
      if (startMinutes < BUSINESS_START_MIN || startMinutes + sessionDuration > BUSINESS_END_MIN) {
        alert(
          `Session ${i + 1} must start between ${formatTime12(earliestStart)} and ${formatTime12(latestStart)} so it finishes by 6:00 PM.`
        );
        return;
      }
    }

    if (!formData.agreedToTerms) {
      alert("Please acknowledge the Terms and Conditions.");
      return;
    }

    const isPayNow = paymentChoice === "now";

    try {
      setSubmitting(true);

      // ── Step 0: Make sure an instructor is free for every session ──
      // Counts lessons already on the calendar, plus 30 minutes of travel
      // time before and after each one (instructors drive between students).
      // If the check can't run, it returns null and we book as before.
      const unavailable = await findUnavailableSessions(formData.sessions);
      if (unavailable && unavailable.length > 0) {
        const list = unavailable
          .map((i) => `Session ${i + 1} (${formData.sessions[i].date} at ${formatTime12(formData.sessions[i].startTime)})`)
          .join(", ");
        throw new Error(
          `Sorry, our instructors are booked at that time: ${list}. ` +
            "We leave 30 minutes between lessons for travel. Please pick another time."
        );
      }

      // ── Step 1: Save the booking to Firestore ──
      // Signing up is optional, so guests (user === null) can book too —
      // userId is just null for them instead of crashing on user.uid.
      // Wrapped in a timeout so a stalled connection can't leave the
      // button stuck on "Saving..." forever.
      //
      // For "pay now", the booking is saved as pending_payment and the
      // browser immediately redirects to Stripe Checkout — calendar sync
      // and confirmation emails are deferred to BookingSuccess.jsx, which
      // only runs them once Stripe's webhook has confirmed the payment
      // really went through (never trust the redirect alone for that).
      const bookingRef = doc(db, "bookings", bookingDraftId);
      await withTimeout(
        setDoc(bookingRef, {
          userId: user?.uid || null,
          userEmail: user?.email || formData.email,
          package: selectedPackage.title,
          packageType: selectedPackage.type,
          city: selectedCity,
          price,
          firstName: formData.firstName,
          lastName: formData.lastName,
          email: formData.email,
          phone: formData.phone,
          parentPhone: formData.parentPhone || null,
          dob: formData.dob,
          address: formData.address,
          zip: formData.zip,
          parentName: formData.parentName || null,
          dmvLocation: formData.dmvLocation.trim() || null,
          notes: formData.notes.trim() || null,
          sessions: formData.sessions,
          status: "pending",
          paymentStatus: isPayNow ? "pending_payment" : "due_at_session",
          // Where this customer came from (Google Ads, ChatGPT ads, etc.) —
          // captured from the landing URL, see src/lib/attribution.js.
          ...getAttribution(),
          heardFrom: formData.heardFrom || null,
          createdAt: serverTimestamp(),
        }),
        20000,
        "Saving your booking is taking longer than expected. Please check your connection and try again."
      );

      if (isPayNow) {
        const checkoutUrl = import.meta.env.VITE_STRIPE_CHECKOUT_FUNCTION_URL;
        if (!checkoutUrl) {
          throw new Error("Online payment isn't set up yet, please choose \"Pay Later\" instead.");
        }

        setCreatingCheckout(true);
        const response = await withTimeout(
          fetch(checkoutUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              bookingId: bookingDraftId,
              packageTitle: selectedPackage.title,
              priceUsd: Number(price),
              studentEmail: formData.email,
              successUrl: `${window.location.origin}/booking-success?bookingId=${bookingDraftId}`,
              cancelUrl: `${window.location.origin}/booking?canceled=1`,
            }),
          }),
          15000,
          "Starting checkout is taking longer than expected. Please try again."
        );

        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(body.error || "Could not start checkout.");
        }

        const { url } = await response.json();
        window.location.href = url; // full-page redirect to Stripe's hosted checkout
        return; // leaving the page — nothing below this matters
      }

      // ── "Pay later" flow — unchanged from before ──
      // The booking is safely saved — unblock the UI and show the
      // confirmation panel right away. Email delivery and calendar sync
      // both happen next, but neither should hold up the confirmation —
      // they update the panel in place as they resolve.
      setSubmitting(false);
      setBookingResult({
        paymentStatus: "due_at_session",
        sessions: formData.sessions.map((s, i) => ({
          sessionNumber: i + 1,
          date: s.date,
          time: formatTime12(s.startTime),
          status: "pending",
        })),
      });
      trackAppointmentScheduled(); // OpenAI Ads Manager conversion
      trackGoogleAdsConversion(Number(price)); // Google Ads conversion

      // Sync each session to Google Calendar — best effort, in the
      // background; updates bookingResult as each resolves so the
      // confirmation panel can show a live success/error state per session.
      //
      // IMPORTANT: that live update only lives in this browser tab's memory
      // — it used to be the ONLY record of whether a session ever made it
      // onto the calendar. If sync failed (or this tab closed before it
      // finished), nobody could tell afterward without checking the actual
      // calendar by hand. Once every session has settled, the result is
      // also written back onto the Firestore booking doc (below) so the
      // admin page can show it — see AdminPage.jsx's "On calendar" /
      // "Not on calendar" badges.
      const bookingInfo = buildBookingInfo(PAYMENT_METHOD_LABEL_LATER);
      const syncPromises = formData.sessions.map((session, i) =>
        syncSessionToCalendar(session, i + 1, bookingInfo).then((result) => {
          setBookingResult((prev) => {
            if (!prev) return prev; // user already navigated away
            const sessions = [...prev.sessions];
            sessions[i] = { ...sessions[i], status: result.status, htmlLink: result.htmlLink };
            return { ...prev, sessions };
          });
          return result;
        })
      );
      Promise.all(syncPromises).then((results) => {
        const syncedSessions = formData.sessions.map((session, i) => ({
          ...session,
          calendarStatus: results[i]?.status === "success" ? "synced" : "failed",
          calendarEventLink: results[i]?.htmlLink || null,
        }));
        updateDoc(bookingRef, { sessions: syncedSessions }).catch((err) =>
          console.error("Failed to record calendar sync status on the booking:", err)
        );
      });

      // Email the customer AND the school — best effort.
      await sendBookingEmails({
        toEmail: formData.email,
        student_name: `${formData.firstName} ${formData.lastName}`,
        package_title: selectedPackage.title,
        city: selectedCity,
        price,
        sessions_text: buildSessionsText(formData.sessions),
        payment_status_text: "Due at your session",
        notes_text: formData.notes.trim() || "None",
      });
    } catch (err) {
      console.error("Booking failed:", err);
      alert(err.message || "Something went wrong. Please try again.");
    } finally {
      setSubmitting(false);
      setCreatingCheckout(false);
    }
  };

  /// Get todays date in
  const todayStr = new Date().toISOString().split("T")[0];

  // ── Confirmation panel — shown once the booking is saved, replacing the form ──
  if (bookingResult) {
    return (
      <div className={styles.page}>
        <SEOHead title="Booking Confirmed | Best Driving School" description="Your driving lesson booking confirmation." path="/booking" noindex />
        <div className={styles.container}>
          <h2 className={styles.heading}>Booking Request Received!</h2>
          <p className={styles.summary}>
            {selectedPackage.title} in <strong>{selectedCity}</strong> &nbsp;·&nbsp; $
            {price} &nbsp;·&nbsp; a confirmation email is on its way to {formData.email}
          </p>
          <p className={styles.payLaterNote}>
            No payment is due now, you'll pay at your first session.
          </p>
          <p className={styles.summary}>
            ✓ Your booking is saved — no need to submit this form again. If you need to change
            anything, contact us and we'll update it for you.
          </p>

          {/* Optional: customers who'd rather pay ahead by Zelle */}
          <ZelleInfo amount={price} />

          <div className={styles.confirmSessions}>
            {bookingResult.sessions.map((s) => (
              <div key={s.sessionNumber} className={styles.confirmSessionRow}>
                <div>
                  <strong>Session {s.sessionNumber}</strong>
                  <span className={styles.confirmSessionWhen}>
                    {" "}— {s.date} at {s.time}
                  </span>
                </div>

                {s.status === "pending" && (
                  <span className={styles.confirmStatusPending}>Adding to calendar…</span>
                )}
                {s.status === "success" && (
                  <a
                    href={s.htmlLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={styles.confirmStatusSuccess}
                  >
                    ✓ Added to calendar
                  </a>
                )}
                {s.status === "error" && (
                  <span className={styles.confirmStatusError}>
                    Couldn't auto-add to calendar, we'll confirm this manually
                  </span>
                )}
              </div>
            ))}
          </div>

          <button
            type="button"
            className={styles.primaryBtn}
            onClick={() => navigate(user ? "/dashboard" : "/")}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.page}>
    <SEOHead title="Book a Driving Lesson | Best Driving School" description="Book a behind-the-wheel driving lesson or DMV road test package." path="/booking" noindex />
    <div className={styles.container}>
      {/* Top summary: package + city + price */}
      <h2 className={styles.heading}>Book: {selectedPackage.title}</h2>
      <p className={styles.summary}>
        City: <strong>{selectedCity}</strong> &nbsp;·&nbsp; Price:{" "}
        <strong>${price}</strong> &nbsp;·&nbsp; {PROMO_NAME} ${discountFor(selectedPackage)} discount applied
      </p>
      <p className={styles.payLaterNote}>
        No payment required to book, you'll pay at your first session, or pay online below.
      </p>

      {paymentCanceled && (
        <p className={styles.cancelNotice}>
          Payment was canceled. No confirmation was sent. Fill out the form again and choose
          "Pay Later" or try "Pay Now" once more.
        </p>
      )}

      {/* Main booking form */}
      <form onSubmit={handleSubmit} className={styles.form}>
        {/* Student info grid */}
        <div className={styles.formGrid}>
          <label className={styles.fieldLabel}>
            Student First Name:
            <input
              name="firstName"
              value={formData.firstName}
              onChange={handleFieldChange}
              required
            />
          </label>

          <label className={styles.fieldLabel}>
            Student Last Name:
            <input
              name="lastName"
              value={formData.lastName}
              onChange={handleFieldChange}
              required
            />
          </label>

          <label className={styles.fieldLabel}>
            Parent / Student Email:
            <input
              type="email"
              name="email"
              value={formData.email}
              onChange={handleFieldChange}
              required
            />
          </label>

          <label className={styles.fieldLabel}>
            Student Phone Number:
            <input
              type="tel"
              name="phone"
              value={formData.phone}
              onChange={handleFieldChange}
              placeholder="+1 510 555 0123"
              autoComplete="tel"
              required
            />
          </label>

          <label className={styles.fieldLabel}>
            Date of Birth:
            <input
              type="date"
              name="dob"
              value={formData.dob}
              onChange={handleFieldChange}
              required
            />
          </label>

          <label className={styles.fieldLabel}>
            Home Address:
            <input
              name="address"
              value={formData.address}
              onChange={handleFieldChange}
              required
            />
          </label>

          <label className={styles.fieldLabel}>
            ZIP Code:
            <input
              name="zip"
              value={formData.zip}
              onChange={handleFieldChange}
              inputMode="numeric"
              pattern="[0-9]{5}"
              title="5-digit ZIP code"
              autoComplete="postal-code"
              placeholder="94545"
              maxLength={5}
              required
            />
          </label>

          <label className={styles.fieldLabel}>
            Parent/Guardian Name (optional):
            <input
              name="parentName"
              value={formData.parentName}
              onChange={handleFieldChange}
            />
          </label>

          <label className={styles.fieldLabel}>
            Parent/Guardian Phone Number (optional):
            <input
              type="tel"
              name="parentPhone"
              value={formData.parentPhone}
              onChange={handleFieldChange}
              placeholder="+1 510 555 0123"
            />
          </label>
        </div>

        {/* Sessions area */}
        <h3 className={styles.subHeading}>Session Scheduling</h3>

        {isDMV && (
  <p className={styles.dmvNote}>
    This appointment includes a 50-minute warm-up practice before the DMV test.
  </p>
)}

        {/* Which DMV office the road test is at — free text with suggestions,
            so students can type an office that isn't in the list. */}
        {asksDmvLocation && (
          <label className={styles.fieldLabel}>
            Which DMV are you taking your road test at?
            {requiresDmvLocation ? "" : " (optional)"}
            <input
              name="dmvLocation"
              value={formData.dmvLocation}
              onChange={handleFieldChange}
              list="dmv-test-locations"
              placeholder="e.g. El Cerrito DMV"
              required={requiresDmvLocation}
            />
            <datalist id="dmv-test-locations">
              {DMV_TEST_LOCATION_SUGGESTIONS.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
        )}

        {sessionNumbers.map((num, idx) => {
          // Get session data if exists
          const session = formData.sessions?.[idx] || {};
          return (
            <div key={num} className={styles.sessionCard}>
              <h4>Session {num}</h4>

              <label className={styles.fieldLabel}>
                Date:
                <input
                  type="date"
                  value={session.date || ""}
                  onChange={(e) =>
                    handleSessionChange(idx, "date", e.target.value)
                  }
                  required
                  min={todayStr}
                />
              </label>
              {session.date && isDateFull(session.date) && (
                <p className={styles.notAvailableNote}>
                  Not available: every time on this date is booked. Please pick another date.
                </p>
              )}
              {session.date && dayAvailability[session.date]?.status === "loading" && (
                <p className={styles.sessionEndNote}>Checking open times…</p>
              )}

              <label className={styles.fieldLabel}>
                Time:
                {customTimeSessions[idx] ? (
                  <input
                    type="time"
                    value={session.startTime || ""}
                    onChange={(e) =>
                      handleSessionStartChange(idx, e.target.value)
                    }
                    min={earliestStart}
                    max={latestStart}
                    required
                  />
                ) : (
                  <select
                    value={session.startTime || ""}
                    onFocus={() => refreshDayIfNeeded(session.date)}
                    onChange={(e) => {
                      if (e.target.value === CUSTOM_TIME_VALUE) {
                        // Switch to manual entry — don't save the sentinel
                        // value itself as a startTime.
                        setCustomTimeSessions((prev) => ({ ...prev, [idx]: true }));
                        return;
                      }
                      handleSessionStartChange(idx, e.target.value);
                    }}
                    required
                  >
                    <option value="" disabled>Select a time</option>
                    {quickPickTimes.map((slot) => {
                      const taken = isTimeOpen(session.date, slot.startTime) === false;
                      return (
                        <option
                          key={slot.startTime}
                          value={slot.startTime}
                          disabled={taken}
                          className={taken ? styles.optionTaken : undefined}
                          style={taken ? { color: "#ef4444" } : undefined}
                        >
                          {taken ? `${slot.label} · Not available` : slot.label}
                        </option>
                      );
                    })}
                    <option value={CUSTOM_TIME_VALUE}>Custom time…</option>
                  </select>
                )}
              </label>
              {customTimeSessions[idx] && (
                <button
                  type="button"
                  className={styles.useQuickPickBtn}
                  onClick={() => {
                    setCustomTimeSessions((prev) => ({ ...prev, [idx]: false }));
                    handleSessionChange(idx, "startTime", "");
                    handleSessionChange(idx, "endTime", "");
                  }}
                >
                  ← Choose from quick times instead
                </button>
              )}
              {session.startTime && isTimeOpen(session.date, session.startTime) === false && (
                <p className={styles.notAvailableNote}>
                  Not available: our instructors are booked then (we leave 30 minutes between
                  lessons for travel). Please pick another time.
                </p>
              )}
              {session.startTime && session.endTime && (
                <p className={styles.sessionEndNote}>
                  Ends at {formatTime12(session.endTime)}
                </p>
              )}
            </div>
          );
        })}

        {/* Payment choice */}
        <h3 className={styles.subHeading}>Payment</h3>
        <div className={styles.paymentChoiceGroup}>
          <label
            className={`${styles.paymentChoiceCard} ${paymentChoice === "later" ? styles.paymentChoiceCardSelected : ""}`}
          >
            <input
              type="radio"
              name="paymentChoice"
              value="later"
              checked={paymentChoice === "later"}
              onChange={() => setPaymentChoice("later")}
            />
            <div>
              <strong>Pay Later</strong>
              <span>No payment now, pay at your first session (or send a Zelle payment after booking).</span>
            </div>
          </label>

          <label
            className={`${styles.paymentChoiceCard} ${paymentChoice === "now" ? styles.paymentChoiceCardSelected : ""}`}
          >
            <input
              type="radio"
              name="paymentChoice"
              value="now"
              checked={paymentChoice === "now"}
              onChange={() => setPaymentChoice("now")}
            />
            <div>
              <strong>Pay Now</strong>
              <span>Pay ${price} online by card, you'll be redirected to a secure checkout page.</span>
            </div>
          </label>
        </div>

        {/* Optional notes — a different time than what's listed, an address
            detail, anything else the customer wants us to know before their
            session. Shown to the school in the booking email, the admin
            page, and the Google Calendar event notes. */}
        <label className={styles.fieldLabel}>
          Anything else we should know? (optional)
          <textarea
            name="notes"
            value={formData.notes}
            onChange={handleFieldChange}
            placeholder="e.g. I need a different time than what's listed, a gate code, etc."
            rows={3}
            maxLength={1000}
          />
        </label>

        <label className={styles.fieldLabel}>
          How did you hear about us? (optional)
          <select name="heardFrom" value={formData.heardFrom} onChange={handleFieldChange}>
            <option value="">Select one</option>
            {HEARD_FROM_OPTIONS.map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </label>

        {/* Terms and conditions */}
        <label className={styles.termsRow}>
          <input
            type="checkbox"
            name="agreedToTerms"
            checked={formData.agreedToTerms}
            onChange={handleFieldChange}
            required
          />
          <span>
            I agree to the{" "}
            <a href="/terms-and-conditions" target="_blank" rel="noopener noreferrer">
              Terms and Conditions
            </a>
            .
          </span>
        </label>

        {/* Submit — "Pay Later" saves the booking; "Pay Now" redirects to Stripe */}
        <div className={styles.buttonRow}>
          <button type="submit" className={styles.primaryBtn} disabled={submitting}>
            {creatingCheckout
              ? "Redirecting to checkout..."
              : submitting
              ? "Submitting..."
              : paymentChoice === "now"
              ? "Continue to Payment"
              : "Submit Booking Request"}
          </button>
        </div>
      </form>
    </div>
    </div>
  );
}
