// Cockpit — Calendar section (Watchouts Radar)

let _locationChartInstance = null;

export async function render(container) {
  let data = null;
  let conditions = null;

  try {
    const res = await fetch('./calendar/data/events.json');
    if (res.ok) {
      const raw = await res.json();
      if (raw && !Array.isArray(raw)) data = raw;
    }
  } catch { /* silent */ }

  try {
    const res = await fetch('./location/data/conditions.json');
    if (res.ok) conditions = await res.json();
  } catch { /* silent */ }

  const todayLabel = new Date().toLocaleDateString('en-US', {
    weekday: 'long', month: 'long', day: 'numeric'
  });

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Calendar</div>
        <div class="section-subtitle">${todayLabel} · Watchouts Radar</div>
      </div>
    </div>
    ${renderLocationTile(conditions)}
    ${renderBody(data)}
  `;

  // Build hourly temp chart after DOM is ready
  if (conditions?.weather?.hourly_forecast?.length > 0) {
    buildLocationChart(conditions.weather.hourly_forecast);
  }

  // Render Lucide icons in NBA tiles
  if (typeof lucide !== 'undefined') lucide.createIcons();
}

/* ── Location tile ─────────────────────────────────────── */

function renderLocationTile(c) {
  const noData = !c || !c.weather || !c.location;
  if (noData) {
    return `
      <div class="card" style="margin-bottom:10px">
        <div class="card-title">Location</div>
        <div class="cal-section-empty">No location data · Run /cockpit to populate.</div>
      </div>`;
  }

  const { location, weather, air_quality: aq, pollen_forecast } = c;
  const todayPollen = (pollen_forecast?.[0]?.pollen_types ?? [])
    .filter(p => ['Tree', 'Grass', 'Weed'].includes(p.type));

  // Prefer Celsius; fall back to converting from F if C fields absent
  const tempC = weather.temperature_c ?? Math.round((weather.temperature_f - 32) * 5 / 9);
  const tempF = weather.temperature_f ?? Math.round(tempC * 9 / 5 + 32);
  const feelC = weather.feels_like_c ?? Math.round((weather.feels_like_f - 32) * 5 / 9);
  const feelF = weather.feels_like_f ?? Math.round(feelC * 9 / 5 + 32);
  const hourly = weather.hourly_forecast ?? [];

  return `
    <div class="card" style="margin-bottom:10px">
      <div class="card-title">Location</div>
      <div class="loc-grid">

        <div class="loc-section">
          <div class="loc-city">${location.display ?? `${location.lat?.toFixed(2)}, ${location.lng?.toFixed(2)}`}</div>
          <div class="loc-temp">${tempC}<span class="loc-temp-unit">°C</span><span class="loc-temp-secondary"> (${tempF}°F)</span></div>
          <div class="loc-condition">${weather.condition}</div>
          <div class="loc-meta">Feels ${feelC}°C (${feelF}°F) · ${weather.humidity_pct}% humidity · ${weather.wind_mph} mph wind</div>
          ${hourly.length > 0 ? `
          <div style="margin-top:10px;height:72px;position:relative">
            <canvas id="loc-temp-chart"></canvas>
          </div>` : ''}
        </div>

        <div class="loc-section">
          <div class="loc-city">Air Quality</div>
          ${aq?.aqi != null ? `
          <div class="loc-aqi-value">${aq.aqi}</div>
          <div class="loc-aqi-label"><span class="badge ${aqiBadge(aq.aqi)}">${aq.aqi_label ?? '—'}</span></div>
          ${aq.dominant_pollutant ? `<div class="loc-pollutant">Dominant: ${aq.dominant_pollutant}</div>` : ''}
          ` : `<div class="cal-section-empty">No AQ data</div>`}
        </div>

        <div class="loc-section">
          <div class="loc-city">Pollen · Today</div>
          ${todayPollen.length === 0
            ? `<div class="cal-section-empty">No pollen data</div>`
            : todayPollen.map(p => `
              <div class="loc-pollen-row">
                <span class="loc-pollen-name">${p.type}</span>
                <span class="badge ${pollenBadge(p.index_value)}">${p.index_label ?? '—'}</span>
              </div>`).join('')}
        </div>

      </div>
    </div>`;
}

const _crosshairPlugin = {
  id: 'crosshair',
  afterDraw(chart) {
    const { ctx, chartArea, tooltip } = chart;
    if (!tooltip._active || !tooltip._active.length) return;
    const x = tooltip._active[0].element.x;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x, chartArea.top);
    ctx.lineTo(x, chartArea.bottom);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(107,105,102,0.3)';
    ctx.setLineDash([3, 3]);
    ctx.stroke();
    ctx.restore();
  }
};

function buildLocationChart(hourly) {
  if (!hourly || hourly.length === 0) return;
  const canvas = document.getElementById('loc-temp-chart');
  if (!canvas || typeof Chart === 'undefined') return;

  if (_locationChartInstance) { _locationChartInstance.destroy(); _locationChartInstance = null; }

  const labels  = hourly.map(h => h.hour);
  const temps   = hourly.map(h => h.temp_c);
  const minTemp = Math.floor(Math.min(...temps)) - 5;
  const maxTemp = Math.ceil(Math.max(...temps)) + 5;

  _locationChartInstance = new Chart(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        data: temps,
        borderColor: '#6B6966',
        backgroundColor: 'rgba(107,105,102,0.08)',
        borderWidth: 1.5,
        pointRadius: 2,
        pointHoverRadius: 5,
        fill: true,
        tension: 0.3,
      }]
    },
    plugins: [_crosshairPlugin],
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#fff',
          borderColor: '#DEDAD5',
          borderWidth: 1,
          titleColor: '#111',
          bodyColor: '#8A8682',
          titleFont: { family: 'IBM Plex Sans', size: 10, weight: '600' },
          bodyFont:  { family: 'IBM Plex Sans', size: 10 },
          displayColors: false,
          callbacks: {
            title: items => items[0] ? (hourly[items[0].dataIndex]?.hour ?? '') : '',
            label: ctx => {
              const h = hourly[ctx.dataIndex];
              return `${h.temp_c}°C (${h.temp_f}°F)`;
            }
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { font: { family: 'IBM Plex Sans', size: 8 }, color: '#B5B1AC', maxRotation: 0 },
          border: { display: false }
        },
        y: {
          min: minTemp,
          max: maxTemp,
          grid: { color: '#F0EDE9', drawBorder: false },
          ticks: {
            font: { family: 'IBM Plex Sans', size: 8 }, color: '#B5B1AC',
            callback: v => v + '°C'
          },
          border: { display: false }
        }
      }
    }
  });
}

function aqiBadge(aqi) {
  const n = parseInt(aqi, 10);
  if (isNaN(n))    return 'badge-gray';
  if (n <= 50)     return 'badge-green';
  if (n <= 100)    return 'badge-yellow';
  return 'badge-red';
}

function pollenBadge(value) {
  if (value === null || value === undefined) return 'badge-gray';
  if (value <= 1)  return 'badge-green';
  if (value <= 2)  return 'badge-yellow';
  return 'badge-red';
}

/* ── Body ──────────────────────────────────────────────── */

function renderBody(data) {
  if (!data || !Array.isArray(data.days) || data.days.length === 0) {
    return `
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-title">No calendar data</div>
          <div class="empty-state-body">Run <code>/calendar cockpit</code> to populate watchouts.</div>
        </div>
      </div>`;
  }

  const days = data.days.slice(0, 2);
  const actions = Array.isArray(data.next_best_actions) ? data.next_best_actions : [];

  return `
    <div class="grid-2">
      ${days.map(d => renderWatchoutsCard(d)).join('')}
    </div>
    <div class="grid-2" style="margin-top:10px">
      ${days.map(d => renderTransfersCard(d)).join('')}
    </div>
    ${actions.length > 0 ? `
    <div class="grid-2" style="margin-top:10px">
      ${renderNBACard(actions, 'today', days[0]?.label ?? 'Today')}
      ${renderNBACard(actions, 'tomorrow', days[1]?.label ?? 'Tomorrow')}
    </div>` : ''}
  `;
}

/* ── Watchouts card ────────────────────────────────────── */

function renderWatchoutsCard(day) {
  const watchouts = day.watchouts ?? [];
  return `
    <div class="card">
      <div class="cal-day-header">
        <div class="card-title" style="margin:0">${day.label}</div>
        <div class="cal-date-chip">${formatDate(day.date)}</div>
      </div>
      ${watchouts.length === 0
        ? `<div class="cal-all-clear"><span class="badge badge-green">All clear</span></div>`
        : watchouts.map(renderWatchout).join('')}
    </div>`;
}

function renderWatchout(w) {
  const { badgeClass, typeLabel } = badgeFor(w);
  return `
    <div class="cal-watchout">
      <div class="cal-watchout-top">
        <span class="badge ${badgeClass}">${typeLabel}</span>
        ${w.time ? `<span class="cal-time">${w.time}</span>` : ''}
      </div>
      <div class="cal-watchout-title">${w.title}</div>
      ${w.detail ? `<div class="cal-watchout-detail">${w.detail}</div>` : ''}
    </div>`;
}

function badgeFor(w) {
  switch (w.type) {
    case 'conflict': return { badgeClass: 'badge-red',    typeLabel: 'Conflict' };
    case 'pt':       return { badgeClass: 'badge-green',  typeLabel: 'PT' };
    case 'flight':   return { badgeClass: 'badge-yellow', typeLabel: 'Flight' };
    default:         return { badgeClass: 'badge-gray',   typeLabel: w.type ?? 'Transfer' };
  }
}

/* ── Transfers card (one per day) ─────────────────────── */

function renderTransfersCard(day) {
  const transfers = day.transfers ?? [];
  const inner = transfers.length === 0
    ? `<div class="cal-section-empty">No transfers</div>`
    : `
      <div class="cal-timeline">
        ${transfers.map((t, i) => renderTransferItem(t, i === transfers.length - 1)).join('')}
      </div>
      <div class="cal-traffic-note">● Traffic estimated at departure time</div>`;

  return `
    <div class="card">
      <div class="card-title">${day.label}</div>
      ${inner}
    </div>`;
}

function renderTransferItem(t, isLast) {
  const dotColor = t.traffic === 'green'  ? 'var(--green-dark)'
                 : t.traffic === 'yellow' ? 'var(--yellow)'
                 : t.traffic === 'red'    ? 'var(--red)'
                 : 'var(--text-muted)';
  const tag = timeTag(t.time, t.duration);
  return `
    <div class="cal-tl-item">
      <div class="cal-tl-marker">
        <div class="cal-tl-dot" style="background:${dotColor}"></div>
        ${!isLast ? '<div class="cal-tl-line"></div>' : ''}
      </div>
      <div class="cal-tl-body">
        <div class="cal-tl-action">${t.action}${tag}</div>
        ${t.detail ? `<div class="cal-tl-detail">${t.detail}</div>` : ''}
      </div>
    </div>`;
}

/* ── NBA card (one per day) ────────────────────────────── */

function renderNBACard(actions, dayKey, label) {
  const items = actions.filter(a => a.day === dayKey);
  const inner = items.length === 0
    ? `<div class="cal-section-empty">No actions</div>`
    : items.map(renderNBATile).join('');

  return `
    <div class="card">
      <div class="card-title">${label}</div>
      <div class="cal-nba-group">${inner}</div>
    </div>`;
}

function nbaIcon(name) {
  const fallback = 'arrow-right';
  const icon = name ?? fallback;
  return `<i data-lucide="${icon}" class="cal-nba-lucide-icon"></i>`;
}

function renderNBATile(a) {
  const tag = timeTag(a.time, a.duration);
  const hasPrompt = !!a.prompt;
  const clickAttr = hasPrompt
    ? `onclick="window._sendToInbox(${JSON.stringify(a.prompt)}, ${JSON.stringify(a.label)})" title="Send to Claude inbox"`
    : '';
  return `
    <div class="cal-nba-tile${hasPrompt ? ' cal-nba-tile-clickable' : ''}" ${clickAttr}>
      <div class="cal-nba-icon">${nbaIcon(a.icon)}</div>
      <div class="cal-nba-content">
        <div class="cal-nba-label">${a.label}${tag}</div>
        <div class="cal-nba-detail">${a.detail}</div>
      </div>
    </div>`;
}

/* ── Helpers ───────────────────────────────────────────── */

function timeTag(time, duration) {
  if (!time && !duration) return '';
  const parts = [time, duration].filter(Boolean).join(', ');
  return ` <span class="cal-time-tag">(${parts})</span>`;
}

function formatDate(dateStr) {
  try {
    const d = new Date(dateStr + 'T12:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  } catch { return dateStr; }
}
