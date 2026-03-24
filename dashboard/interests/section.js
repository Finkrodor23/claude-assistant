// Cockpit — Interest Update section

async function fetchJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return res.json();
}

export async function render(container) {
  let data = null;
  try {
    data = await fetchJSON('./interests/data/updates.json');
  } catch {}

  const hasItems = data && Array.isArray(data.items) && data.items.length > 0;

  if (!hasItems) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-header-left">
          <div class="section-title">Interest Update</div>
          <div class="section-subtitle">No data yet</div>
        </div>
      </div>
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-title">No updates loaded</div>
          <div class="empty-state-body">Run <code>/interests</code> in Claude Code to fetch the latest news.</div>
        </div>
      </div>`;
    return;
  }

  const items       = data.items;
  const withUpdates = items.filter(i => i.has_update);
  const noUpdates   = items.filter(i => !i.has_update);
  const windowH     = data.window_hours ?? 48;
  const generated   = data.generated_at ? formatTime(data.generated_at) : null;

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Interest Update</div>
        <div class="section-subtitle">
          ${generated ? `Updated ${generated} · ` : ''}${windowH}h window · ${withUpdates.length} update${withUpdates.length !== 1 ? 's' : ''} found
        </div>
      </div>
    </div>
    ${withUpdates.length > 0
      ? `<div class="int-grid">${withUpdates.map(renderCard).join('')}</div>`
      : `<div class="card"><div class="empty-state"><div class="empty-state-title">No updates in last ${windowH}h</div></div></div>`
    }
    ${noUpdates.length > 0 ? renderNoUpdates(noUpdates) : ''}
  `;
}

function renderCard(item) {
  const age = item.age_hours != null
    ? (item.age_hours < 1 ? '< 1h ago' : `${Math.round(item.age_hours)}h ago`)
    : '';

  const sourceHtml = item.url
    ? `<a href="${item.url}" class="int-source-link" target="_blank" rel="noopener">${item.source ?? 'Source'} ↗</a>`
    : (item.source ? `<span class="int-source">${item.source}</span>` : '');

  return `
    <div class="card int-card">
      <div class="int-card-header">
        <div class="int-label">${item.label}</div>
        ${age ? `<span class="int-age-badge">${age}</span>` : ''}
      </div>
      <div class="int-summary">${item.summary ?? ''}</div>
      ${sourceHtml ? `<div class="int-card-footer">${sourceHtml}</div>` : ''}
    </div>`;
}

function renderNoUpdates(items) {
  return `
    <div class="card" style="margin-top:10px">
      <div class="card-title">No updates in window</div>
      <div class="int-no-updates-list">
        ${items.map(i => `<span class="int-no-update-tag">${i.label}</span>`).join('')}
      </div>
    </div>`;
}

function formatTime(ts) {
  try {
    return new Date(ts).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
  } catch { return ts; }
}
