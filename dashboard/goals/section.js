// Cockpit — Yearly Goals
// Reads: goals/data/goals.json + goals/data/review.json

const GOALS_LS_KEY    = 'cockpit_goals_2026';
const GOALS_NOTES_KEY = 'cockpit_goals_notes_2026';

function loadState() {
  try { return JSON.parse(localStorage.getItem(GOALS_LS_KEY) ?? '{}'); }
  catch { return {}; }
}
function saveState(state) {
  localStorage.setItem(GOALS_LS_KEY, JSON.stringify(state));
}
function loadNotes() {
  try { return JSON.parse(localStorage.getItem(GOALS_NOTES_KEY) ?? '{}'); }
  catch { return {}; }
}
function saveNotes(notes) {
  localStorage.setItem(GOALS_NOTES_KEY, JSON.stringify(notes));
}

async function fetchJSON(p) {
  const r = await fetch(p);
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
}

function allIds(obj) {
  const ids = [];
  for (const kr of obj.keyResults ?? []) {
    ids.push(kr.id);
    for (const sub of kr.items ?? []) ids.push(sub.id);
  }
  return ids;
}

const STATUS_COLOR = { 'on-track': '#27AE60', 'at-risk': '#B7860B', 'behind': '#C0392B' };
const STATUS_LABEL = { 'on-track': 'On track', 'at-risk': 'At risk', 'behind': 'Behind' };

export async function render(container) {
  let goals = null, review = null;
  try { goals  = await fetchJSON('./goals/data/goals.json');  } catch {}
  try { review = await fetchJSON('./goals/data/review.json'); } catch {}

  if (!goals) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-header-left"><div class="section-title">Yearly Goals</div></div>
      </div>
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-title">No goals data</div>
          <div class="empty-state-body">Run <code>/cockpit-yearly-goals</code> to generate.</div>
        </div>
      </div>`;
    return;
  }

  const state = loadState();
  const notes = loadNotes();
  const year  = goals.year ?? new Date().getFullYear();

  // Build review lookup by objective id
  const reviewMap = {};
  for (const o of review?.objectives ?? []) reviewMap[o.id] = o;

  let totalKRs = 0, doneKRs = 0;
  for (const obj of goals.objectives ?? []) {
    const ids = allIds(obj);
    totalKRs += ids.length;
    doneKRs  += ids.filter(id => state[id]).length;
  }
  const overallPct = totalKRs > 0 ? Math.round(doneKRs / totalKRs * 100) : 0;

  const calloutsBanner = '';

  // This week's focus
  const focusCard = review?.thisWeekFocus?.length ? `
    <div class="card goals-focus-card">
      <div class="goals-focus-title">This week's focus</div>
      ${review.thisWeekFocus.map(f => `<div class="goals-focus-item">${f}</div>`).join('')}
    </div>` : '';

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Yearly Goals · ${year}</div>
        <div class="section-subtitle">${doneKRs} of ${totalKRs} key results complete · ${overallPct}%</div>
      </div>
    </div>

    <div class="goals-progress-bar-wrap">
      <div class="goals-progress-bar"><div class="goals-progress-fill" style="width:${overallPct}%"></div></div>
      <span class="goals-progress-label">${overallPct}%</span>
    </div>

    ${calloutsBanner}
    ${focusCard}

    <div class="goals-obj-list">
      ${(goals.objectives ?? []).map(obj => renderObjective(obj, state, notes, reviewMap[obj.id])).join('')}
    </div>
  `;

  // Wire checkboxes
  container.querySelectorAll('.goals-checkbox').forEach(cb => {
    cb.addEventListener('change', () => {
      const id = cb.dataset.id;
      const s  = loadState();
      s[id] = cb.checked;
      saveState(s);
      cb.closest('label').classList.toggle('goals-kr-done', cb.checked);
      recomputeObjective(container, cb.closest('.goals-obj-card'), goals, s);
      recomputeOverall(container, goals, s);
    });
  });

  // Wire note buttons
  container.querySelectorAll('.goals-note-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const id   = btn.dataset.noteid;
      const area = container.querySelector(`.goals-note-area[data-notearea="${id}"]`);
      if (area) {
        const isOpen = area.classList.toggle('goals-note-open');
        if (isOpen) area.querySelector('textarea')?.focus();
      }
    });
  });

  // Wire note textareas
  container.querySelectorAll('.goals-note-input').forEach(ta => {
    ta.addEventListener('input', () => {
      const id = ta.dataset.noteid;
      const n  = loadNotes();
      if (ta.value.trim()) n[id] = ta.value; else delete n[id];
      saveNotes(n);
      const btn = container.querySelector(`.goals-note-btn[data-noteid="${id}"]`);
      if (btn) btn.classList.toggle('goals-note-btn-active', ta.value.trim().length > 0);
    });
  });
}

function renderObjective(obj, state, notes, reviewEntry) {
  const ids  = allIds(obj);
  const done = ids.filter(id => state[id]).length;
  const pct  = ids.length > 0 ? Math.round(done / ids.length * 100) : 0;
  const status = reviewEntry?.status ?? null;
  const color  = STATUS_COLOR[status] ?? '#8A8682';
  const badge  = status ? `<span class="goals-obj-status-badge" style="color:${color};border-color:${color}">${STATUS_LABEL[status]}</span>` : '';

  return `
    <div class="card goals-obj-card" data-obj="${obj.id}">
      <div class="goals-obj-header">
        <div class="goals-obj-id">${obj.id}</div>
        <div class="goals-obj-title">${obj.title}</div>
        <div style="display:flex;align-items:center;gap:8px">
          ${badge}
          <div class="goals-obj-progress-text">${done}/${ids.length}</div>
        </div>
      </div>
      ${obj.intent ? `<div class="goals-obj-intent">${obj.intent}</div>` : ''}
      <div class="goals-obj-bar"><div class="goals-obj-fill" style="width:${pct}%"></div></div>
      ${reviewEntry?.note ? `<div class="goals-ai-note"><span class="goals-ai-label">AI</span>${reviewEntry.note}</div>` : ''}
      <div class="goals-kr-list">
        ${(obj.keyResults ?? []).map(kr => renderKR(kr, state, notes, false)).join('')}
      </div>
    </div>`;
}

function renderKR(kr, state, notes, isSub) {
  const checked  = state[kr.id] ?? false;
  const note     = notes[kr.id] ?? '';
  const hasNote  = note.trim().length > 0;
  const hasItems = (kr.items ?? []).length > 0;

  const subHtml = hasItems
    ? `<div class="goals-sub-list">${kr.items.map(sub => renderKR(sub, state, notes, true)).join('')}</div>`
    : '';

  return `
    <div class="goals-kr-wrap${isSub ? ' goals-kr-wrap-sub' : ''}">
      <div class="goals-kr-row">
        <label class="goals-kr${isSub ? ' goals-kr-sub' : ''}${checked ? ' goals-kr-done' : ''}" for="gkr-${kr.id}">
          <input type="checkbox" id="gkr-${kr.id}" class="goals-checkbox" data-id="${kr.id}" ${checked ? 'checked' : ''}>
          <span class="goals-kr-text">${kr.text}</span>
        </label>
        <button class="goals-note-btn${hasNote ? ' goals-note-btn-active' : ''}" data-noteid="${kr.id}" title="${hasNote ? 'Edit note' : 'Add note'}">💬</button>
      </div>
      <div class="goals-note-area${hasNote ? ' goals-note-open' : ''}" data-notearea="${kr.id}">
        <textarea class="goals-note-input" data-noteid="${kr.id}" placeholder="Add a note…" rows="2">${note}</textarea>
      </div>
      ${subHtml}
    </div>`;
}

function recomputeObjective(container, card, goals, state) {
  if (!card) return;
  const obj = goals.objectives?.find(o => o.id === card.dataset.obj);
  if (!obj) return;
  const ids  = allIds(obj);
  const done = ids.filter(id => state[id]).length;
  const pct  = ids.length > 0 ? Math.round(done / ids.length * 100) : 0;
  const fill = card.querySelector('.goals-obj-fill');
  if (fill) fill.style.width = pct + '%';
  const txt = card.querySelector('.goals-obj-progress-text');
  if (txt) txt.textContent = `${done}/${ids.length}`;
}

function recomputeOverall(container, goals, state) {
  let total = 0, done = 0;
  for (const obj of goals.objectives ?? []) {
    const ids = allIds(obj);
    total += ids.length;
    done  += ids.filter(id => state[id]).length;
  }
  const pct = total > 0 ? Math.round(done / total * 100) : 0;
  const fill = container.querySelector('.goals-progress-fill');
  if (fill) fill.style.width = pct + '%';
  const label = container.querySelector('.goals-progress-label');
  if (label) label.textContent = pct + '%';
  const sub = container.querySelector('.section-subtitle');
  if (sub) sub.textContent = `${done} of ${total} key results complete · ${pct}%`;
}
