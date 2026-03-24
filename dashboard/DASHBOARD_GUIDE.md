# Dashboard Guide — Standards & Conventions

**Read this before building any new dashboard section.**
This guide exists so every page looks and behaves consistently without needing cleanup afterward.

---

## 1. Directory Structure

Every section lives in its own subfolder:

```
dashboard/
├── assets/
│   └── style.css          ← single shared stylesheet — add new CSS here
├── data/
│   └── last_updated.json  ← written by cockpit skill
├── config.json            ← section registry (add entry here to appear in sidebar)
├── index.html             ← SPA shell — do not modify for new sections
├── server.py              ← static file server — do not modify
├── DASHBOARD_GUIDE.md     ← this file
│
├── summary/           ← Overview (greeting + cross-section insights)
├── meals-workouts/    ← Meal Plan (daily checklist)
├── sleep/             ← Sleep (Fitbit)
├── body-goals/        ← Body Goals (weight, calories, HR, photos)
├── calendar/          ← Calendar + watchouts
├── news/              ← In the News (geopolitics, Germany, Goch)
├── interests/         ← Interest Update (topic-based news)
├── cooking/           ← Cooking (2 weekly recipes)
├── connectors/        ← Static: MCP integration documentation
│
├── calendar/
│   ├── section.js         ← exports async render(container)
│   └── data/
│       └── events.json
│
├── sleep/
│   ├── section.js
│   └── data/
│       ├── last_night.json
│       └── history.csv
│
└── {your-section}/
    ├── section.js         ← required
    └── data/              ← JSON files go here, never inline data in JS
```

---

## 2. Registering a Section

Add one entry to `dashboard/config.json`:

```json
{ "id": "your-section", "label": "Display Name" }
```

The `id` must match the folder name. The section is loaded automatically via:
```javascript
import('../{id}/section.js')
```

---

## 3. section.js Pattern

Every `section.js` must export a single async `render(container)` function:

```javascript
export async function render(container) {
  // 1. Load data
  const [data] = await Promise.all([
    fetch('./your-section/data/something.json').then(r => r.json()),
  ]);

  // 2. Build HTML string
  container.innerHTML = `
    <div class="section-header">
      <h2 class="section-title">Section Title</h2>
    </div>
    ${/* cards */}
  `;

  // 3. Init charts or interactive elements AFTER innerHTML is set
  initCharts(data);
}
```

**Rules:**
- Never use `document.write` or manipulate DOM outside `container`.
- Always `await` data fetches before rendering.
- Always initialize Chart.js instances after setting `innerHTML`.
- Destroy existing Chart.js instances before recreating: `Chart.getChart(canvasId)?.destroy()`.
- If data is unavailable, render an empty state using the `.empty-state` pattern (see §6).

---

## 4. Color System

**Only use CSS variables. Never hardcode hex values in JS or inline styles.**

| Variable | Value | Use |
|----------|-------|-----|
| `var(--green-dark)` | `#1A6B45` | Primary brand color, headings, active states |
| `var(--green-mid)` | `#27AE60` | Chart lines, success indicators |
| `var(--green-light)` | `#EAF5EE` | Backgrounds, hover fills |
| `var(--bg)` | `#EDEBE8` | Page background |
| `var(--card-bg)` | `#FFFFFF` | Card backgrounds |
| `var(--border)` | `#DEDAD5` | Card borders |
| `var(--text-primary)` | — | Main text |
| `var(--text-muted)` | — | Secondary/helper text |

**Chart colors (use these exact values in Chart.js datasets):**

| Context | Color |
|---------|-------|
| Primary line / bar | `#1A6B45` |
| Secondary line | `#27AE60` |
| Deficit (cut) | `#1A6B45` |
| Surplus (bulk) | `#E67E22` |
| Warning / off-target | `#E74C3C` |
| Estimated / interpolated | `rgba(150,150,150,0.4)` |

---

## 5. Filter Buttons (30d / 90d / 120d / All)

All time-series sections must include filter buttons. Standard pattern:

```html
<div class="bg-filter-btns">
  <button class="bg-filter-btn active" onclick="window._bgSECTION('30')">30d</button>
  <button class="bg-filter-btn" onclick="window._bgSECTION('90')">90d</button>
  <button class="bg-filter-btn" onclick="window._bgSECTION('120')">120d</button>
  <button class="bg-filter-btn" onclick="window._bgSECTION('all')">All</button>
</div>
```

- Replace `SECTION` with your section abbreviation (e.g. `_bgW` for body-goals weight).
- The active button gets class `bg-filter-btn active`.
- All charts in the section must respect the same filter — use a shared `let _filter` variable.
- The filter function rebuilds only the affected charts; it does not re-render the whole section.

---

## 6. Card & Empty State HTML

```html
<!-- Standard card -->
<div class="card" style="margin-bottom:10px">
  <div class="card-title">Title</div>
  <!-- content -->
</div>

<!-- Empty state (no data) -->
<div class="card" style="margin-bottom:10px">
  <div class="card-title">Title</div>
  <div class="empty-state">
    <div class="empty-state-title">Nothing here yet</div>
    <div class="empty-state-body">Instructions for populating data.</div>
  </div>
</div>
```

---

## 7. Charts (Chart.js 4.4.0)

Always include:

```javascript
// Destroy before recreate
Chart.getChart('myCanvasId')?.destroy();

new Chart(document.getElementById('myCanvasId'), {
  type: 'line',
  data: { ... },
  options: {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        mode: 'index',
        intersect: false,
      },
    },
    scales: {
      x: {
        grid: { color: 'rgba(0,0,0,0.05)' },
        ticks: { color: '#888', maxTicksLimit: 8 },
      },
      y: {
        grid: { color: 'rgba(0,0,0,0.05)' },
        ticks: { color: '#888' },
      },
    },
  },
});
```

**Phase bands** — if the section has a `phases.json`, add the `phaseBands` inline plugin:

```javascript
const phaseBands = {
  id: 'phaseBands',
  beforeDraw(chart) {
    const { ctx, chartArea: { left, right, top, bottom }, scales: { x } } = chart;
    phases.forEach(phase => {
      const x0 = x.getPixelForValue(/* startIndex */);
      const x1 = x.getPixelForValue(/* endIndex */);
      ctx.save();
      ctx.fillStyle = phase.type === 'cut' ? 'rgba(26,107,69,0.05)' : 'rgba(230,126,34,0.05)';
      ctx.fillRect(x0, top, x1 - x0, bottom - top);
      ctx.restore();
    });
  },
};
```

---

## 8. Creating a New Skill

For every new dashboard section, create a matching skill that updates its data.

**Location:** `~/.claude/skills/cockpit-{section-id}/SKILL.md`

**Skill template:**

```markdown
# cockpit-{section-id}

Updates the {Section Name} section of the Cockpit dashboard.

---

## Steps

### 1. Get today's date
[standard date fetch]

### 2. Fetch data
[Fitbit / M365 / API calls]

### 3. Write data files
[merge into JSON/CSV in dashboard/{section-id}/data/]

### 4. Confirm
One line: "{Section} updated · [date] · [key metric]"
```

**Integration — add to `/cockpit`:**
1. Open `~/.claude/skills/cockpit/SKILL.md`.
2. Add an Agent call in Step 2 (bump the count in the heading).
3. Add a confirm line in Step 4.

---

## 9. CLAUDE.md Registration

After creating a section and skill, add a row to the Dashboard table in `CLAUDE.md`:

```markdown
| {Section Label} | `dashboard/{id}/data/*.json` | `cockpit-{id}` |
```

---

## 10. Checklist for New Pages

- [ ] Folder `dashboard/{id}/` created with `section.js` and `data/` subfolder
- [ ] Entry added to `dashboard/config.json`
- [ ] `section.js` exports `async render(container)`
- [ ] Only CSS variables used for colors — no hardcoded hex
- [ ] Filter buttons (30d / 90d / 120d / All) added for any time-series charts
- [ ] Charts use Chart.js 4.4.0 pattern with `destroy()` guard
- [ ] CSS added to `dashboard/assets/style.css` (not inline `<style>`)
- [ ] Skill created at `~/.claude/skills/cockpit-{id}/SKILL.md`
- [ ] Skill integrated into `~/.claude/skills/cockpit/SKILL.md`
- [ ] Row added to CLAUDE.md Dashboard table
