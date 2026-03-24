// Cockpit — Meal Plan
// Data: meals-workouts/data/today.json

const STORAGE_KEY_PREFIX = 'cockpit_meal_checked_';

async function fetchJSON(p) {
  const r = await fetch(p);
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
}

function storageKey(date) { return STORAGE_KEY_PREFIX + date; }

function loadChecked(date) {
  try { return JSON.parse(localStorage.getItem(storageKey(date)) ?? '{}'); }
  catch { return {}; }
}

function saveChecked(date, state) {
  localStorage.setItem(storageKey(date), JSON.stringify(state));
}

function macroTag(protein, carbs, fat) {
  const parts = [];
  if (protein != null) parts.push(`<span class="mp-macro mp-p">P ${protein}g</span>`);
  if (carbs   != null) parts.push(`<span class="mp-macro mp-c">C ${carbs}g</span>`);
  if (fat     != null) parts.push(`<span class="mp-macro mp-f">F ${fat}g</span>`);
  return parts.join('');
}

function renderItem(item, idx, checked) {
  const id = `mp-item-${idx}`;
  const isChecked = checked[idx] ?? false;
  return `
    <label class="mp-item${isChecked ? ' mp-done' : ''}" for="${id}">
      <input type="checkbox" id="${id}" class="mp-checkbox" data-idx="${idx}" ${isChecked ? 'checked' : ''} />
      <div class="mp-item-body">
        <div class="mp-item-top">
          <span class="mp-time">${item.time ?? ''}</span>
          <span class="mp-name">${item.name}</span>
          <span class="mp-kcal">${item.calories} kcal</span>
        </div>
        ${item.description ? `<div class="mp-desc">${item.description}</div>` : ''}
        <div class="mp-macros">${macroTag(item.protein, item.carbs, item.fat)}</div>
      </div>
    </label>`;
}

function renderDinnerItem(dinner, checked) {
  if (!dinner) return '';
  const isChecked = checked['dinner'] ?? false;
  const macros = [
    dinner.protein != null ? `<span class="mp-macro mp-p">P ${dinner.protein}g</span>` : '',
    dinner.carbs   != null ? `<span class="mp-macro mp-c">C ${dinner.carbs}g</span>`   : '',
    dinner.fat     != null ? `<span class="mp-macro mp-f">F ${dinner.fat}g</span>`     : '',
  ].join('');
  return `
    <label class="mp-item mp-item-dinner${isChecked ? ' mp-done' : ''}" for="mp-dinner">
      <input type="checkbox" id="mp-dinner" class="mp-checkbox" data-idx="dinner" ${isChecked ? 'checked' : ''} />
      <div class="mp-item-body">
        <div class="mp-item-top">
          <span class="mp-time">${dinner.time ?? '~20:00'}</span>
          <span class="mp-name">${dinner.restaurant} — ${dinner.dish}</span>
          <span class="mp-kcal">${dinner.estimatedCalories} kcal</span>
        </div>
        ${dinner.note ? `<div class="mp-desc">${dinner.note}</div>` : ''}
        ${macros ? `<div class="mp-macros">${macros}</div>` : ''}
      </div>
    </label>`;
}

function updateCounter(data, checked) {
  // Filter out "Dinner*" items — those are represented by the dinner object
  const items = (data.items ?? []).filter(it => !it.name?.toLowerCase().startsWith('dinner'));
  const eaten = items.filter((_, i) => checked[i]).reduce((s, it) => s + (it.calories ?? 0), 0);
  const dinnerCal = data.dinner?.estimatedCalories ?? 0;
  const total = data.targetIntake ?? 0;
  const remaining = total - eaten - (checked['dinner'] ? dinnerCal : 0);

  const el = document.getElementById('mp-counter');
  if (el) {
    const totalEaten = eaten + (checked['dinner'] ? dinnerCal : 0);
    const pct = Math.min(100, Math.round(totalEaten / total * 100));
    el.innerHTML = `
      <div class="mp-counter-row">
        <span>${totalEaten} kcal eaten</span>
        <span style="color:var(--text-muted)">${remaining > 0 ? remaining + ' remaining' : 'Target reached'}</span>
        <span style="color:var(--text-muted)">${total} target</span>
      </div>
      <div class="mp-progress-bar"><div class="mp-progress-fill" style="width:${pct}%"></div></div>`;
  }
}

export async function render(container) {
  let data = null;
  try { data = await fetchJSON('./meals-workouts/data/today.json'); } catch {}

  if (!data || data._empty) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-header-left">
          <div class="section-title">Meal Plan</div>
          <div class="section-subtitle">No plan for today</div>
        </div>
      </div>
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-title">No meal plan generated yet</div>
          <div class="empty-state-body">Run <code>/cockpit-mealplan</code> to generate today's plan.</div>
        </div>
      </div>`;
    return;
  }

  // Filter out any "Dinner*" items — dinner is rendered from the dinner object
  const items = (data.items ?? []).filter(it => !it.name?.toLowerCase().startsWith('dinner'));
  const checked = loadChecked(data.date);
  const dayType = data.isWorkoutDay ? 'Workout day' : 'Rest day';
  const isWed = data.isWednesdayLunch ? ' · Wed lunch provided' : '';

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Meal Plan</div>
        <div class="section-subtitle">${data.date} · ${dayType}${isWed} · ${data.location ?? 'Denver'}</div>
      </div>
    </div>

    <div class="card mp-audit-card">
      <div class="mp-audit-row">
        <span>TDEE assumption</span><strong>${data.tdee?.toLocaleString() ?? '—'} kcal</strong>
      </div>
      <div class="mp-audit-row">
        <span>Max deficit</span><strong>${data.deficit?.toLocaleString() ?? '—'} kcal</strong>
      </div>
      <div class="mp-audit-row mp-audit-target">
        <span>Target intake</span><strong>${data.targetIntake?.toLocaleString() ?? '—'} kcal</strong>
      </div>
    </div>

    <div class="card" style="margin-bottom:10px;padding:0;overflow:hidden">
      <div class="mp-list">
        ${items.map((it, i) => renderItem(it, i, checked)).join('')}
        ${data.isWednesdayLunch ? `
        <label class="mp-item mp-wednesday${checked['wed_lunch'] ? ' mp-done' : ''}" for="mp-wed-lunch">
          <input type="checkbox" id="mp-wed-lunch" class="mp-checkbox" data-idx="wed_lunch" ${checked['wed_lunch'] ? 'checked' : ''} />
          <div class="mp-item-body">
            <div class="mp-item-top">
              <span class="mp-time">12:00</span>
              <span class="mp-name">Wednesday office lunch</span>
              <span class="mp-kcal">~900 kcal</span>
            </div>
            <div class="mp-desc">Catered office lunch — log actual when known</div>
          </div>
        </label>` : ''}
        ${renderDinnerItem(data.dinner, checked)}
      </div>
    </div>

    <div id="mp-counter" class="card" style="margin-bottom:10px;padding:10px 14px"></div>
  `;

  updateCounter(data, checked);

  container.querySelectorAll('.mp-checkbox').forEach(cb => {
    cb.addEventListener('change', () => {
      const raw = cb.dataset.idx;
      const key = (raw === 'dinner' || raw === 'wed_lunch') ? raw : Number(raw);
      checked[key] = cb.checked;
      saveChecked(data.date, checked);
      const label = cb.closest('label');
      if (label) label.classList.toggle('mp-done', cb.checked);
      updateCounter(data, checked);
    });
  });
}
