---
name: cockpit
description: Full Cockpit dashboard refresh — runs calendar, interests, and sleep sections in sequence and writes a last_updated timestamp.
argument-hint: "[leave blank to run full refresh]"
---

Runs all Cockpit dashboard sections in sequence. Each section writes its own data file; the browser dashboard reflects the results on next refresh.

---

## Sections to run (in order)

Run each sub-pipeline fully before starting the next.

### 1. Calendar

Follow the full pipeline in `.claude/skills/cockpit-calendar/SKILL.md`.
Writes: `dashboard/calendar/data/events.json`

### 2. Interests

Follow the full pipeline in `.claude/skills/cockpit-interests/SKILL.md`.
Writes: `dashboard/interests/data/updates.json`

### 3. Sleep (if Fitbit MCP available)

- Call `mcp__fitbit__get_sleep_data` for today.
- Write result to `dashboard/sleep/data/last_night.json`.
- Append a row to `dashboard/sleep/data/history.csv` if the date is not already present.

---

## After all sections complete

Write a timestamp file:
`dashboard/data/last_updated.json`
```json
{ "timestamp": "<HH:MM on Day, Month DD>" }
```

Confirm in one line per section:
```
✓ Calendar — [N] watchouts today
✓ Interests — [X] of [N] had news
✓ Sleep — [date], [Xh Ym]
```

---

## Adding new sections

When new sections are added to the dashboard, add their pipeline here as a numbered step with the same pattern: reference the skill file, state the output file written.
