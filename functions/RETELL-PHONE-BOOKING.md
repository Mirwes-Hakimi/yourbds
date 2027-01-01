# Phone booking for the Retell agent (two lessons at once)

The `phoneBooking` Cloud Function lets the Retell phone agent book a lesson
onto the same Google Calendar the website uses. Before booking it counts the
lessons already on the calendar during that time (website bookings included)
and only books if fewer than `MAX_CONCURRENT_LESSONS` (2, one per instructor)
are there. If both instructors are taken it answers "full" and the agent
offers another time.

Travel time: instructors need about 30 minutes to drive between students, so
the count includes any lesson that ends less than 30 minutes before the
requested lesson or starts less than 30 minutes after it
(`TRAVEL_BUFFER_MINUTES` in `src/phoneBooking.js`). Two lessons 8-10 AM mean
the next booking can start at 10:30 AM.

The website uses the same rule: before the booking form saves, it calls the
`checkAvailability` Cloud Function (`src/availability.js`), which answers
yes or no for each session. If a session is taken, the customer is asked to
pick another time. If the check can't run (not deployed yet, network error),
the form books as before. The form finds the function by swapping
`createBooking` for `checkAvailability` in `VITE_CALENDAR_FUNCTION_URL` (both the cloudfunctions.net and the a.run.app address styles), or
you can set `VITE_AVAILABILITY_FUNCTION_URL`.

The booking form also uses it to show open times: when a customer picks a
date, it asks `checkAvailability` (day mode: `{ date, duration, starts }`)
which quick-pick times are free, reading the live calendar, and marks the
taken ones "Not available" in red. If every time that day is taken, it says
so under the date. It reads again after 2 minutes, or when a custom time is
typed. After deploying it, turn on
public access for it in Cloud Run, the same way as the other functions.

Logic: `src/phoneBooking.js`. Tests: `npm test` inside `functions/`.

## 1. Set the shared secret (once)

Pick a long random string, then:

```
firebase functions:secrets:set RETELL_BOOKING_SECRET
```

## 2. Deploy

```
cd functions
npm install
npm test
npm run deploy
```

The deploy output prints the URL, something like
`https://us-central1-<project>.cloudfunctions.net/phoneBooking`.

## 3. Add it to the Retell agent

In the Conversation Flow agent, add a **Function** node > **Custom Function**:

- Name: `book_lesson`
- Description: Book a driving lesson on the school calendar after the caller has given their details and chosen a time.
- Method: POST, URL: the `phoneBooking` URL from step 2
- Headers: `x-booking-secret` = the secret from step 1
- Parameters (JSON schema):

```json
{
  "type": "object",
  "properties": {
    "student_name": { "type": "string", "description": "Student's full name" },
    "student_email": { "type": "string", "description": "Email the caller spelled out" },
    "phone": { "type": "string", "description": "Caller's phone number" },
    "parent_name": { "type": "string", "description": "Parent or guardian name, if a teen" },
    "date_of_birth": { "type": "string", "description": "Student's date of birth" },
    "address": { "type": "string", "description": "Pickup address" },
    "city": { "type": "string", "description": "City" },
    "package": { "type": "string", "description": "Package name, e.g. 6 Hours" },
    "price": { "type": "string", "description": "Package price from the price list" },
    "dmv_location": { "type": "string", "description": "DMV office, only for road test packages" },
    "start": { "type": "string", "description": "Lesson start in Los Angeles time, format YYYY-MM-DDTHH:mm:ss, e.g. 2027-01-02T12:00:00" },
    "duration_minutes": { "type": "number", "description": "Session length in minutes, 120 for a normal session" }
  },
  "required": ["student_name", "student_email", "phone", "start"]
}
```

Connect the Welcome node's "wants to book" transition to this Function node.
After it, add a Conversation node that reads the result:

- `booked: true` -> read back the day and time and say the invite is on its way.
- `reason: "full"` -> say that time is taken and offer another time, then try again.
- anything else -> say a representative will call back to schedule.

## Notes

- Books session 1 only. Later sessions of a package are scheduled as now.
- Two calls in the same second could both see "one lesson" and both book, so
  three at once is possible in a rare race. Fine at current call volume.
- The same lesson saved twice (same title, same start and end) counts once.
- Change `MAX_CONCURRENT_LESSONS` in `index.js` when you add an instructor.

## Appointment lookup by phone, then email (findAppointment)

Deploy:

```
firebase deploy --only functions:findAppointment
```

Then turn on public access for `findappointment` in Cloud Run, the same way as `phoneBooking`.
It uses the same `RETELL_BOOKING_SECRET` and the same `x-booking-secret` header.

Retell Custom Function:

- Name: `find_appointment_by_phone`
- POST to the `findAppointment` URL, header `x-booking-secret` = the same secret
- Parameters: `phone` (string, the caller's number, use {{user_number}}) and `email` (string, optional)
- Response: `found`, `matched_by` ("phone", "email" or "none"), up to 5 `appointments`
  (`student_name`, `session`, `day`, `time`, `start`) and a `message` for the agent.

It compares the last 10 digits of the caller's number with the "Student Number",
"Phone Number" and "Parent Phone" lines of each lesson in the next 120 days, then
tries the email. It never changes the calendar.
