---
name: cockpit-sleep
description: Update the Sleep section of the Cockpit dashboard — fetches last night's data from Fitbit, writes last_night.json and appends to history.csv.
argument-hint: "[date in YYYY-MM-DD, or leave blank for today]"
---

Updates the Sleep section of the Cockpit dashboard.

---

## Steps

### 1. Fetch sleep data

Call `mcp__fitbit__get_sleep_data` with target_date = argument or `"today"`.

### 2. Write last_night.json

Write to `dashboard/sleep/data/last_night.json`:

```json
{
  "date": "YYYY-MM-DD",
  "total_sleep_minutes": 0,
  "total_time_in_bed_minutes": 0,
  "efficiency_pct": 0,
  "sleep_score": null,
  "bedtime": null,
  "wake_time": null,
  "stages": {
    "deep_minutes": 0,
    "light_minutes": 0,
    "rem_minutes": 0,
    "wake_minutes": 0
  }
}
```

Map from Fitbit response: `total_sleep_minutes`, `total_time_in_bed_minutes`, `efficiency_pct` from the first sleep record, `stages` from summary.stages.

### 3. Append to history.csv

File: `dashboard/sleep/data/history.csv`
Columns: `date,total_sleep_minutes,total_time_in_bed_minutes,efficiency_pct,deep_minutes,light_minutes,rem_minutes,wake_minutes,sleep_score,bedtime,wake_time`

- Read existing CSV. If the date row already exists, skip (no duplicate).
- Otherwise append one new row.
- If the file doesn't exist, create it with headers first.

### 4. Confirm

One line: `"Sleep updated · [date] · [Xh Ym] sleep · [eff]% efficiency"`
