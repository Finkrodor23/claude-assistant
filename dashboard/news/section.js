// Cockpit — In the News
// Data: news/data/updates.json

async function fetchJSON(p) {
  const r = await fetch(p);
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
}

const CATEGORY_COLORS = {
  'Geopolitics':   '#C0392B',
  'Germany':       '#2980B9',
  'Local':         '#27AE60',
  'Niederrhein':   '#27AE60',
  'Economics':     '#8E44AD',
  'Sports':        '#E67E22',
  'Tech':          '#1A6B45',
  'default':       '#6B6966',
};

function categoryColor(cat) {
  return CATEGORY_COLORS[cat] ?? CATEGORY_COLORS.default;
}

function renderCard(item) {
  const age = item.age_hours != null
    ? (item.age_hours < 1 ? '< 1h ago' : item.age_hours < 24 ? `${Math.round(item.age_hours)}h ago` : `${Math.round(item.age_hours / 24)}d ago`)
    : '';
  const clr = categoryColor(item.category);
  const src = item.url
    ? `<a href="${item.url}" class="news-source-link" target="_blank" rel="noopener">${item.source ?? 'Source'} ↗</a>`
    : (item.source ? `<span class="news-source">${item.source}</span>` : '');

  return `
    <div class="card news-card">
      <div class="news-card-header">
        <span class="news-cat-badge" style="background:${clr}20;color:${clr};border:1px solid ${clr}40">${item.category ?? 'News'}</span>
        ${age ? `<span class="news-age">${age}</span>` : ''}
      </div>
      <div class="news-headline">${item.headline}</div>
      <div class="news-summary">${item.summary ?? ''}</div>
      ${src ? `<div class="news-footer">${src}</div>` : ''}
    </div>`;
}

export async function render(container) {
  let data = null;
  try { data = await fetchJSON('./news/data/updates.json'); } catch {}

  if (!data || data._empty || !Array.isArray(data.items) || !data.items.length) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-header-left">
          <div class="section-title">In the News</div>
          <div class="section-subtitle">No articles loaded</div>
        </div>
      </div>
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-title">No news fetched yet</div>
          <div class="empty-state-body">Run <code>/cockpit-news</code> to load the latest articles.</div>
        </div>
      </div>`;
    return;
  }

  const generated = data.generated
    ? new Date(data.generated).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
    : null;

  // Group by category
  const byCat = {};
  data.items.forEach(it => {
    const c = it.category ?? 'News';
    if (!byCat[c]) byCat[c] = [];
    byCat[c].push(it);
  });

  const sections = Object.entries(byCat).map(([cat, items]) => `
    <div class="news-category-section">
      <div class="news-cat-label" style="color:${categoryColor(cat)}">${cat}</div>
      <div class="news-grid">${items.map(renderCard).join('')}</div>
    </div>`).join('');

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">In the News</div>
        <div class="section-subtitle">${generated ? `Updated ${generated} · ` : ''}${data.items.length} articles</div>
      </div>
    </div>
    ${sections}
  `;
}
