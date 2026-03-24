---
name: cockpit-calendar
description: Update the Calendar section of the Cockpit dashboard — fetches today and tomorrow from Google Calendar and M365, detects watchouts (conflicts, PT sessions, flights, zero-buffer gaps), calculates travel times, and writes events.json.
argument-hint: "[scheduling request or leave blank to run dashboard update]"
---

Updates the Calendar section of the Cockpit dashboard (Watchouts Radar for today and tomorrow).

When invoked **without arguments**: run the dashboard update pipeline below.
When invoked **with a scheduling request** (e.g. `schedule a call with X Thursday 3pm`, `what's free next week?`): treat it as a calendar management request instead — check availability first, confirm before creating/changing anything.

---

## Dashboard Update Pipeline

Write results to: `dashboard/calendar/data/events.json` (relative to repo root).

> **Always start from live data.** Do not read the existing `events.json` during the pipeline. Every run fetches fresh data.

### Step 1 — Fetch events for today and tomorrow (Mountain Time)

Run all four calls in parallel (two Google, two M365):

- **Google Calendar**: call `mcp__google-calendar__get_events` with the full today+tomorrow time range. Use calendar_id `"primary"`, then also the secondary calendar from `GOOGLE_SECONDARY_CALENDAR_ID` env var (if set).
- **M365 — make two separate calls to avoid token overflows**:
  - Call 1: `afterDateTime` = today 00:00 MT, `beforeDateTime` = today 23:59 MT, `limit=50`
  - Call 2: `afterDateTime` = tomorrow 00:00 MT, `beforeDateTime` = tomorrow 23:59 MT, `limit=50`

### Step 2 — Detect watchouts per day

For each day (today, tomorrow):

**A. Conflicts** (M365 busy events only)
- Exclude: `isCancelled=true`, subject starts with "Declined:", `isAllDay=true`, `showAs="free"`.
- Flag when two `showAs="busy"` or organizer-confirmed events overlap.
- Severity `"high"` if organizer of either; `"warn"` otherwise.

**B. PT sessions** (Google Calendar — events with "PT" in the title)
- Call `mcp__google-calendar__get_travel_time` with origin from `locations.csv` key `"home"`, destination from the calendar event's location field (fallback: `locations.csv` key `"pt_gym"`), departure_time = 30 min before PT start.
- Leave-by = PT start − travel_minutes − 5 min buffer.
- Type: `"pt"`, severity: `"info"`. Title: `"PT @ Armbrust · HH:MM MT"`.
- Add transfer: `{ time: leave_by, action: "Leave home → Armbrust (PT HH:MM)", detail: "NN min · [route]", type: "pt" }`.

**C. Flights** (title contains "depart", "land", "flight", or ✈)
- Departure: call `mcp__google-calendar__get_airport_transfer_recommendation`. Type: `"flight"`, severity: `"warn"`.
- Add transfer entry with leave-by time.
- Arrival: type `"flight"`, severity `"info"`, no transfer.

**D. Back-to-back / zero-buffer** (both calendars)
- Flag when a busy event ends at the same minute another starts and one requires travel. Severity `"warn"`.

### Step 3 — Next Best Actions (up to 4)

- **Uber** tile for each transfer from home.
- **Sync** tile when a Google event has no M365 counterpart.
- **Decline** tile when a tentative event overlaps a confirmed busy event.
- Any other clear action (pack bags, book return flight, send agenda).

### Step 4 — Write and confirm

```json
{
  "generated_at": "<ISO 8601 timestamp in MT>",
  "days": [
    {
      "date": "YYYY-MM-DD",
      "label": "Today",
      "watchouts": [{ "type": "conflict|pt|flight", "severity": "high|warn|info", "title": "...", "detail": "...", "time": "HH:MM" }],
      "transfers": [{ "time": "HH:MM", "action": "...", "detail": "...", "type": "pt|flight|other" }]
    },
    { "date": "YYYY-MM-DD", "label": "Tomorrow", "watchouts": [], "transfers": [] }
  ],
  "next_best_actions": [{ "type": "uber|sync_event|decline|other", "icon": "...", "label": "...", "detail": "...", "day": "today|tomorrow" }]
}
```

Write using the Write tool. Confirm in one line: `"Calendar updated · [N] watchouts today · [N] tomorrow."`

---

## General Calendar Rules

- Always check availability before proposing times.
- Default duration: 30 min. Default timezone: Mountain Time.
- Confirm title, time, duration, attendees before creating/modifying.
- Free blocks: return slots ≥ 30 min, grouped by day.
