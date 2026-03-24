// Cockpit — Overview
// Layout: briefing + section bullets on left, meal plan checklist on right

const MP_KEY_PREFIX = 'cockpit_meal_checked_';
function mpLoadChecked(date) {
  try { return JSON.parse(localStorage.getItem(MP_KEY_PREFIX + date) ?? '{}'); }
  catch { return {}; }
}
function mpSaveChecked(date, state) {
  localStorage.setItem(MP_KEY_PREFIX + date, JSON.stringify(state));
}

async function fetchJSON(p) {
  const r = await fetch(p);
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
}

const STATUS_DOT = { ok: '#27AE60', warn: '#E67E22', error: '#E74C3C' };

// Convert a prose text to a bullet list by splitting on sentence boundaries
function toBullets(text) {
  if (!text) return '';
  // Split on '. ' followed by capital letter, or on '; '
  const sentences = text
    .split(/(?<=\.)\s+(?=[A-Z])|;\s+/)
    .map(s => s.trim())
    .filter(s => s.length > 2);
  if (sentences.length <= 1) return `<div class="ov-section-text">${text}</div>`;
  return `<ul class="ov-bullets">${sentences.map(s => `<li>${s}</li>`).join('')}</ul>`;
}

function renderSection(label, text, status, extra = '') {
  const dot = STATUS_DOT[status] ?? STATUS_DOT.ok;
  return `
    <div class="ov-section-block">
      <div class="ov-section-label"><span class="ov-status-dot" style="background:${dot}"></span>${label}</div>
      ${toBullets(text)}
      ${extra}
    </div>`;
}

function renderNBA(events) {
  const nbas = events?.next_best_actions;
  if (!nbas?.length) return '';
  return `<div class="ov-nba-list">${nbas.map(a => `
    <div class="ov-nba-item" role="button" tabindex="0"
         onclick="window._sendToInbox && window._sendToInbox(${JSON.stringify(a.prompt)}, ${JSON.stringify(a.label)})">
      <span class="ov-nba-label">${a.label}</span>
      <span class="ov-nba-detail">${a.detail}</span>
    </div>`).join('')}</div>`;
}

function renderMealPlan(data, checked) {
  if (!data || data._empty) return `
    <div class="ov-section-label" style="padding:14px 18px">
      <span class="ov-status-dot" style="background:${STATUS_DOT.warn}"></span>MEAL PLAN
    </div>
    <div style="padding:0 18px 14px;font-size:13px;color:var(--text-muted)">No plan — run <code>/cockpit-mealplan</code>.</div>`;

  const items = (data.items ?? []).filter(it => !it.name?.toLowerCase().startsWith('dinner'));
  const dinnerCal = data.dinner?.estimatedCalories ?? 0;
  const total = data.targetIntake ?? 0;
  const dayType = data.isWorkoutDay ? 'Workout day' : 'Rest day';

  const macroStr = it => [
    it.protein != null ? `P ${it.protein}g` : '',
    it.carbs   != null ? `C ${it.carbs}g`   : '',
    it.fat     != null ? `F ${it.fat}g`      : '',
  ].filter(Boolean).join(' · ');

  const itemsHtml = items.map((it, i) => {
    const isChecked = checked[i] ?? false;
    const m = macroStr(it);
    return `<label class="ov-mp-item${isChecked ? ' ov-mp-done' : ''}" for="ov-mp-${i}">
      <input type="checkbox" id="ov-mp-${i}" class="ov-mp-checkbox" data-idx="${i}" ${isChecked ? 'checked' : ''} />
      <div class="ov-mp-body">
        <div class="ov-mp-top">
          <span class="ov-mp-time">${it.time ?? ''}</span>
          <span class="ov-mp-name">${it.name}</span>
          <span class="ov-mp-kcal">${it.calories} kcal</span>
        </div>
        ${it.description ? `<div class="ov-mp-desc">${it.description}</div>` : ''}
        ${m ? `<div class="ov-mp-macros">${m}</div>` : ''}
      </div>
    </label>`;
  }).join('');

  const dinnerHtml = data.dinner ? (() => {
    const d = data.dinner;
    const isChecked = checked['dinner'] ?? false;
    return `<label class="ov-mp-item ov-mp-dinner${isChecked ? ' ov-mp-done' : ''}" for="ov-mp-dinner">
      <input type="checkbox" id="ov-mp-dinner" class="ov-mp-checkbox" data-idx="dinner" ${isChecked ? 'checked' : ''} />
      <div class="ov-mp-body">
        <div class="ov-mp-top">
          <span class="ov-mp-time">${d.time ?? '~20:00'}</span>
          <span class="ov-mp-name">${d.restaurant} — ${d.dish}</span>
          <span class="ov-mp-kcal">${dinnerCal} kcal</span>
        </div>
        ${d.note ? `<div class="ov-mp-desc">${d.note}</div>` : ''}
      </div>
    </label>`;
  })() : '';

  const totalEaten = items.filter((_, i) => checked[i]).reduce((s, it) => s + (it.calories ?? 0), 0)
                   + (checked['dinner'] ? dinnerCal : 0);
  const remaining = total - totalEaten;
  const pct = Math.min(100, Math.round(totalEaten / total * 100));

  return `
    <div class="ov-section-label" style="padding:14px 18px 8px">
      <span class="ov-status-dot" style="background:${STATUS_DOT.ok}"></span>MEAL PLAN
      <span class="ov-section-meta">${dayType} · ${total.toLocaleString()} kcal · TDEE ${data.tdee?.toLocaleString()} − ${data.deficit}</span>
    </div>
    <div class="ov-mp-list" style="margin:0 18px 10px">${itemsHtml}${dinnerHtml}</div>
    <div id="ov-mp-counter" class="ov-mp-counter" style="padding:0 18px 14px">
      <div class="ov-mp-counter-row">
        <span>${totalEaten} kcal eaten</span>
        <span style="color:var(--text-muted)">${remaining > 0 ? remaining + ' remaining' : 'Target reached'}</span>
      </div>
      <div class="mp-progress-bar"><div class="mp-progress-fill" style="width:${pct}%"></div></div>
    </div>`;
}

export async function render(container) {
  let data = null, mealData = null, calData = null, lastUpdated = null;
  try { data       = await fetchJSON('./summary/data/overview.json');     } catch {}
  try { mealData   = await fetchJSON('./meals-workouts/data/today.json'); } catch {}
  try { calData    = await fetchJSON('./calendar/data/events.json');      } catch {}
  try { const lu   = await fetchJSON('./data/last_updated.json'); lastUpdated = lu.timestamp; } catch {}

  if (!data || data._empty) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-header-left"><div class="section-title">Overview</div></div>
      </div>
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-title">Run /cockpit to generate the overview</div>
        </div>
      </div>`;
    return;
  }

  const insights = data.insights ?? [];
  const mpDate   = mealData?.date;
  const checked  = mpDate ? mpLoadChecked(mpDate) : {};

  // Calendar block with NBA actions
  const calInsight = insights.find(i => i.section === 'calendar');
  const calendarBlock = calInsight
    ? renderSection('CALENDAR', calInsight.text, calInsight.status, renderNBA(calData))
    : '';

  const otherBlocks = insights
    .filter(i => i.section !== 'calendar' && i.section !== 'meals-workouts')
    .map(i => renderSection(i.label.toUpperCase(), i.text, i.status))
    .join('');

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Overview</div>
        <div class="section-subtitle">${data.date ?? ''} ${lastUpdated ? '· Updated ' + lastUpdated : ''}</div>
      </div>
    </div>

    <div class="ov-layout">
      <div class="ov-col-left">
        <div class="card ov-body">
          ${data.greeting ? `<div class="ov-section-block ov-briefing-block">
            <div class="ov-briefing">${data.greeting}</div>
            ${data.note ? `<div class="ov-brief-note">${data.note}</div>` : ''}
          </div>` : ''}
          ${calendarBlock}
          ${otherBlocks}
        </div>
      </div>
      <div class="ov-col-right">
        <div class="card ov-mp-card">
          ${renderMealPlan(mealData, checked)}
        </div>
      </div>
    </div>`;

  // Wire meal plan checkboxes
  if (mpDate) {
    container.querySelectorAll('.ov-mp-checkbox').forEach(cb => {
      cb.addEventListener('change', () => {
        const raw = cb.dataset.idx;
        const key = (raw === 'dinner' || raw === 'wed_lunch') ? raw : Number(raw);
        checked[key] = cb.checked;
        mpSaveChecked(mpDate, checked);
        cb.closest('label').classList.toggle('ov-mp-done', cb.checked);

        const items = (mealData?.items ?? []).filter(it => !it.name?.toLowerCase().startsWith('dinner'));
        const dinnerCal = mealData?.dinner?.estimatedCalories ?? 0;
        const total = mealData?.targetIntake ?? 0;
        const totalEaten = items.filter((_, i) => checked[i]).reduce((s, it) => s + (it.calories ?? 0), 0)
                         + (checked['dinner'] ? dinnerCal : 0);
        const remaining = total - totalEaten;
        const pct = Math.min(100, Math.round(totalEaten / total * 100));
        const counter = document.getElementById('ov-mp-counter');
        if (counter) counter.innerHTML = `
          <div class="ov-mp-counter-row">
            <span>${totalEaten} kcal eaten</span>
            <span style="color:var(--text-muted)">${remaining > 0 ? remaining + ' remaining' : 'Target reached'}</span>
          </div>
          <div class="mp-progress-bar"><div class="mp-progress-fill" style="width:${pct}%"></div></div>`;
      });
    });
  }
}
