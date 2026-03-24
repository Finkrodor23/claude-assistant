---
name: cockpit-interests
description: Update the Interests section of the Cockpit dashboard — reads interests.csv, searches for news from the last 24-48 hours, and writes updates.json.
argument-hint: "[leave blank to run update]"
---

Updates the Interests section of the Cockpit dashboard.

Read personal interests from `dashboard/interests/interests.csv` and search for news from the last 24–48 hours. Write results to `dashboard/interests/data/updates.json`.

---

## Steps

### 1. Read the interests list

Read `dashboard/interests/interests.csv`. Parse all rows — columns are `key`, `label`, `notes`.
- `notes` may contain source hints (specific sites, developer blogs, publications to check first).

### 2. Determine the search window

Check `generated_at` in the existing `dashboard/interests/data/updates.json`:
- If last run was **< 6 hours ago**: skip and say "Already up to date."
- If last run was **6–24 hours ago**: use a **24h window**.
- If last run was **> 24 hours ago or null**: use a **48h window**.

### 3. Search for each interest

For each row, search the web for updates published within the window:
- Primary query: `"[label]" news OR update OR announcement`
- If `notes` contains source names (e.g. "PC Gamer", "Steam"), search those first.
- Guidance by category:
  - **Games** (Anno 117, The Guild, Divinity, Medieval Dynasty, Manor Lords, Among the Wild, Enderal, TES VI, Asterfel, Mandrake): check PC Gamer, Rock Paper Shotgun, IGN, Steam news, developer blogs.
  - **D&D**: check D&D Beyond, EN World, Wizards of the Coast.
  - **TV/Film** (Harry Potter): check Variety, The Hollywood Reporter, Deadline.
  - **Travel/Lifestyle** (Azores, SUV Camper Van): check travel blogs, manufacturer sites, Reddit r/overlanding.
  - **Local** (Skiing Denver end of season): check resort sites (Breckenridge, Vail, Keystone, A-Basin), OnTheSnow.

### 4. Build one item per interest

```json
{
  "key": "anno_117",
  "label": "Anno 117: Pax Romana",
  "has_update": true,
  "summary": "2–3 sentence summary of what changed or was announced. Be specific — version numbers, quotes, release dates if available.",
  "source": "PC Gamer",
  "url": "https://...",
  "age_hours": 6
}
```

- `has_update`: true only if something was published within the window. Do not fabricate.
- `summary`: 2–3 sentences, specific and informative. No marketing fluff.
- `age_hours`: integer hours since publication. Null if unknown.
- For no-update items: `has_update: false`, null/omit the rest.

### 5. Write the output file

Sort: items with `has_update: true` first (ascending `age_hours`), then `has_update: false`.

Write to `dashboard/interests/data/updates.json`:

```json
{
  "generated_at": "<ISO 8601 timestamp, local time>",
  "window_hours": 48,
  "items": [...]
}
```

### 6. Confirm

One line: `"Interests updated · [N] checked · [X] had news in last [window]h."`

---

## Rules

- **Strict window**: if the most recent article is older than the window, mark `has_update: false`.
- **No repetition**: if the same article appeared in the previous run, do not re-report it.
- **Quality over quantity**: one good update beats three vague mentions.
- **Be honest**: most items will have no update on any given day. That's fine.
