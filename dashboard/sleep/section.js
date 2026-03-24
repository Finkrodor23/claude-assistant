// Cockpit — Sleep section

async function fetchJSON(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return res.json();
}

async function fetchCSV(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${path} → HTTP ${res.status}`);
  return res.text();
}

function parseCSV(text) {
  const lines = text.trim().split('\n');
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map(h => h.trim());
  return lines.slice(1)
    .filter(l => l.trim())
    .map(line => {
      const vals = line.split(',');
      return Object.fromEntries(headers.map((h, i) => [h, vals[i]?.trim() ?? '']));
    });
}

function fmtDuration(mins) {
  const m = parseInt(mins) || 0;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return `${h}h ${rem.toString().padStart(2, '0')}m`;
}

function efficiencyBadge(pct) {
  const n = parseFloat(pct);
  if (!n) return '<span class="badge badge-gray">—</span>';
  if (n >= 90) return `<span class="badge badge-green">${n.toFixed(0)}%</span>`;
  if (n >= 80) return `<span class="badge badge-yellow">${n.toFixed(0)}%</span>`;
  return `<span class="badge badge-red">${n.toFixed(0)}%</span>`;
}

function calcEfficiency(sleepMins, inBedMins) {
  const s = parseFloat(sleepMins);
  const b = parseFloat(inBedMins);
  if (!s || !b || b === 0) return null;
  return Math.round((s / b) * 1000) / 10; // one decimal
}

function durationBadge(mins) {
  const m = parseInt(mins) || 0;
  if (m >= 420) return '<span class="badge badge-green">Good</span>';
  if (m >= 360) return '<span class="badge badge-yellow">Short</span>';
  return '<span class="badge badge-red">Poor</span>';
}

function fmtTime(ts) {
  if (!ts) return '—';
  // ISO "2026-03-22T00:20:00.000" → "12:20 AM" ; bare "00:20" → "12:20 AM"
  const m = ts.match(/T?(\d{2}):(\d{2})/);
  if (!m) return ts.slice(0, 5);
  const h = parseInt(m[1], 10);
  const min = m[2];
  const hour12 = h === 0 ? 12 : h > 12 ? h - 12 : h;
  const period = h >= 12 ? 'PM' : 'AM';
  return `${hour12}:${min} ${period}`;
}

// ── Chart state ────────────────────────────────────────────
let _chartInstance = null;
let _history = [];
let _chartState = { period: 'month', year: 2026, month: 2, week: 'this' }; // month 0-indexed

const MONTH_NAMES = ['January','February','March','April','May','June',
                     'July','August','September','October','November','December'];
const MONTH_SHORT = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function getChartData() {
  const { period, year, month, week } = _chartState;

  if (period === 'year') {
    return Array.from({length: 12}, (_, m) => {
      const entries = _history.filter(d => {
        const [y, mo] = d.date.split('-').map(Number);
        return y === year && mo === m + 1 && parseInt(d.total_sleep_minutes) > 0;
      });
      if (!entries.length) return { label: MONTH_SHORT[m], duration: null, efficiency: null };
      const avgDur = entries.reduce((s, d) => s + parseInt(d.total_sleep_minutes), 0) / entries.length;
      const avgEff = entries.reduce((s, d) => {
        const e = calcEfficiency(d.total_sleep_minutes, d.total_time_in_bed_minutes);
        return e !== null ? s + e : s;
      }, 0) / entries.filter(d => calcEfficiency(d.total_sleep_minutes, d.total_time_in_bed_minutes) !== null).length;
      return {
        label: MONTH_SHORT[m],
        duration: Math.round(avgDur * 10) / 10,
        efficiency: isNaN(avgEff) ? null : Math.round(avgEff * 10) / 10,
      };
    });
  }

  if (period === 'month') {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    return Array.from({length: daysInMonth}, (_, i) => {
      const day     = i + 1;
      const dateStr = `${year}-${String(month + 1).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
      const entry   = _history.find(d => d.date === dateStr);
      const dur     = entry ? parseInt(entry.total_sleep_minutes) || null : null;
      const eff     = entry ? calcEfficiency(entry.total_sleep_minutes, entry.total_time_in_bed_minutes) : null;
      return { label: String(day), duration: dur, efficiency: eff };
    });
  }

  if (period === 'week') {
    const today = new Date();
    const dow = today.getDay();
    const mondayOffset = dow === 0 ? -6 : 1 - dow;
    const thisMonday = new Date(today);
    thisMonday.setDate(today.getDate() + mondayOffset);
    const startDate = new Date(thisMonday);
    if (week === 'last') startDate.setDate(thisMonday.getDate() - 7);

    return ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map((label, i) => {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      const dateStr = d.toISOString().slice(0, 10);
      const entry   = _history.find(e => e.date === dateStr);
      const dur     = entry ? parseInt(entry.total_sleep_minutes) || null : null;
      const eff     = entry ? calcEfficiency(entry.total_sleep_minutes, entry.total_time_in_bed_minutes) : null;
      return { label, duration: dur, efficiency: eff };
    });
  }

  return [];
}

function buildChart() {
  const canvas = document.getElementById('sleep-history-chart');
  if (!canvas || typeof Chart === 'undefined') return;

  if (_chartInstance) { _chartInstance.destroy(); _chartInstance = null; }

  const points    = getChartData();
  const labels    = points.map(p => p.label);
  const durations = points.map(p => p.duration !== null ? Math.round(p.duration / 60 * 10) / 10 : null);
  const efficiencies = points.map(p => p.efficiency);

  const barColors = durations.map(h => h === null ? '#EDEBE8' : h >= 7 ? '#7DCBA0' : '#C8C4BE');

  _chartInstance = new Chart(canvas, {
    data: {
      labels,
      datasets: [
        // Duration bars
        {
          type: 'bar',
          label: 'Duration',
          data: durations,
          backgroundColor: barColors,
          borderWidth: 0,
          borderRadius: 0,
          yAxisID: 'yDur',
          order: 2,
        },
        // 7h target line
        {
          type: 'line',
          label: 'Target',
          data: labels.map(() => 7),
          borderColor: '#C0392B',
          borderWidth: 1.5,
          borderDash: [5, 4],
          pointRadius: 0,
          pointHoverRadius: 0,
          fill: false,
          tension: 0,
          yAxisID: 'yDur',
          order: 0,
        },
        // Efficiency line
        {
          type: 'line',
          label: 'Efficiency',
          data: efficiencies,
          borderColor: '#6B6966',
          backgroundColor: '#6B6966',
          pointBackgroundColor: efficiencies.map(e => e === null ? 'transparent' : '#6B6966'),
          pointBorderColor:     efficiencies.map(e => e === null ? 'transparent' : '#6B6966'),
          pointRadius: 1.5,
          pointHoverRadius: 3,
          borderWidth: 1.5,
          fill: false,
          tension: 0.3,
          spanGaps: false,
          yAxisID: 'yEff',
          order: 1,
        },
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#FFFFFF',
          borderColor: '#DEDAD5',
          borderWidth: 1,
          titleColor: '#111111',
          bodyColor: '#8A8682',
          titleFont: { family: 'IBM Plex Sans', size: 11, weight: '600' },
          bodyFont:  { family: 'IBM Plex Sans', size: 11 },
          filter: item => item.datasetIndex !== 1, // hide target from tooltip
          callbacks: {
            label: ctx => {
              if (ctx.datasetIndex === 0) return ctx.raw !== null ? `Duration: ${ctx.raw}h` : 'No data';
              if (ctx.datasetIndex === 2) return ctx.raw !== null ? `Efficiency: ${ctx.raw}%` : '';
              return '';
            }
          }
        }
      },
      scales: {
        yDur: {
          position: 'left',
          min: 0,
          max: 10,
          grid: { color: '#F0EDE9', drawBorder: false },
          title: {
            display: true,
            text: 'Duration (h)',
            font: { family: 'IBM Plex Sans', size: 10, weight: '600' },
            color: '#B5B1AC',
          },
          ticks: {
            font: { family: 'IBM Plex Sans', size: 10 },
            color: '#B5B1AC',
            callback: v => v + 'h',
            stepSize: 2,
          },
          border: { display: false }
        },
        yEff: {
          position: 'right',
          min: 50,
          max: 100,
          grid: { display: false },
          title: {
            display: true,
            text: 'Efficiency (%)',
            font: { family: 'IBM Plex Sans', size: 10, weight: '600' },
            color: '#1A6B45',
          },
          ticks: {
            font: { family: 'IBM Plex Sans', size: 10 },
            color: '#1A6B45',
            callback: v => v + '%',
            stepSize: 10,
          },
          border: { display: false }
        },
        x: {
          grid: { display: false },
          ticks: {
            font: { family: 'IBM Plex Sans', size: 9 },
            color: '#B5B1AC',
            maxRotation: 0,
            autoSkip: true,
            maxTicksLimit: _chartState.period === 'month' ? 15 : 12,
          },
          border: { display: false }
        }
      }
    }
  });
}

function updateSubSelector() {
  const { period, year, month, week } = _chartState;
  const el = document.getElementById('sleep-sub-selector');
  if (!el) return;

  if (period === 'year') {
    el.innerHTML = [2025, 2026].map(y =>
      `<button class="chart-sub-btn${year === y ? ' active' : ''}" onclick="window._sleepSetYear(${y})">${y}</button>`
    ).join('');
  } else if (period === 'month') {
    const yearBtns = [2025, 2026].map(y =>
      `<button class="chart-sub-btn${year === y ? ' active' : ''}" onclick="window._sleepSetYear(${y})">${y}</button>`
    ).join('');
    const monthBtns = MONTH_NAMES.map((name, i) =>
      `<button class="chart-sub-btn${month === i ? ' active' : ''}" onclick="window._sleepSetMonth(${i})">${name.slice(0,3)}</button>`
    ).join('');
    el.innerHTML = `<div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center">${yearBtns}<span style="width:1px;height:16px;background:var(--border);margin:0 2px"></span>${monthBtns}</div>`;
  } else if (period === 'week') {
    el.innerHTML = ['this','last'].map(w =>
      `<button class="chart-sub-btn${week === w ? ' active' : ''}" onclick="window._sleepSetWeek('${w}')">${w === 'this' ? 'This week' : 'Last week'}</button>`
    ).join('');
  }
}

function refreshChart() {
  updateSubSelector();
  buildChart();
}

window._sleepSetPeriod = (p) => {
  _chartState.period = p;
  document.querySelectorAll('.chart-period-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.period === p);
  });
  refreshChart();
};
window._sleepSetYear  = (y) => { _chartState.year = y;  refreshChart(); };
window._sleepSetMonth = (m) => { _chartState.month = m; refreshChart(); };
window._sleepSetWeek  = (w) => { _chartState.week = w;  refreshChart(); };


// ── Render ─────────────────────────────────────────────────

export async function render(container) {
  let lastNight = null;

  try { lastNight = await fetchJSON('./sleep/data/last_night.json'); } catch {}
  try {
    const csv = await fetchCSV('./sleep/data/history.csv');
    _history = parseCSV(csv);
  } catch {}

  const _now = new Date();
  _chartState = { period: 'month', year: _now.getFullYear(), month: _now.getMonth(), week: 'this' };

  const ln = lastNight ?? {};
  const calcEff = calcEfficiency(ln.total_sleep_minutes, ln.total_time_in_bed_minutes);
  const effDisplay = calcEff !== null ? calcEff.toFixed(1) : (ln.efficiency_pct ?? null);

  // ── 4 metric tiles ───────────────────────────────────────
  const metricTiles = `
    <div class="sleep-metrics-grid">
      <div class="card sleep-metric-card">
        <div class="card-title">Duration</div>
        <div class="card-value">${fmtDuration(ln.total_sleep_minutes)}</div>
        <div class="card-sub">${fmtDuration(ln.total_time_in_bed_minutes)} in bed &nbsp;${durationBadge(ln.total_sleep_minutes)}</div>
      </div>
      <div class="card sleep-metric-card">
        <div class="card-title">Efficiency</div>
        <div class="card-value">${effDisplay ?? '—'}<span class="card-value-unit">${effDisplay !== null ? '%' : ''}</span></div>
        <div class="card-sub">sleep / time in bed &nbsp;${efficiencyBadge(effDisplay)}</div>
      </div>
      <div class="card sleep-metric-card">
        <div class="card-title">Bedtime</div>
        <div class="card-value" style="font-size:24px">${fmtTime(ln.bedtime)}</div>
        <div class="card-sub">${ln.date ?? '—'}</div>
      </div>
      <div class="card sleep-metric-card">
        <div class="card-title">Wake Time</div>
        <div class="card-value" style="font-size:24px">${fmtTime(ln.wake_time)}</div>
        <div class="card-sub">${ln.date ?? '—'}</div>
      </div>
    </div>`;

  // ── History chart tile ───────────────────────────────────
  const chartTile = `
    <div class="card sleep-chart-card">
      <div class="sleep-chart-controls">
        <div class="chart-period-btns">
          <button class="chart-period-btn" data-period="year"  onclick="window._sleepSetPeriod('year')">Year</button>
          <button class="chart-period-btn active" data-period="month" onclick="window._sleepSetPeriod('month')">Month</button>
          <button class="chart-period-btn" data-period="week"  onclick="window._sleepSetPeriod('week')">Week</button>
        </div>
        <div id="sleep-sub-selector" class="chart-sub-btns"></div>
      </div>
      <div class="chart-legend">
        <span class="chart-legend-item"><span class="chart-legend-bar" style="background:#7DCBA0"></span>≥7h</span>
        <span class="chart-legend-item"><span class="chart-legend-bar" style="background:#C8C4BE"></span>&lt;7h</span>
        <span class="chart-legend-item"><span class="chart-legend-line" style="background:#C0392B;opacity:0.6"></span>7h target</span>
        <span class="chart-legend-item"><span class="chart-legend-dot" style="background:#6B6966"></span>Efficiency</span>
      </div>
      <div class="chart-wrapper" style="height:220px;margin-top:4px">
        <canvas id="sleep-history-chart"></canvas>
      </div>
    </div>`;

  // ── Manual log ───────────────────────────────────────────
  const logForm = `
    <div class="card" id="sleep-log-form">
      <div class="card-title">Manual Log Entry</div>
      <div class="divider"></div>
      <div class="form-row" style="margin-bottom:12px">
        <div class="form-group">
          <label class="form-label">Date</label>
          <input class="form-input" type="date" id="sl-date" value="${new Date().toISOString().slice(0, 10)}">
        </div>
        <div class="form-group">
          <label class="form-label">Total Sleep (minutes)</label>
          <input class="form-input" type="number" id="sl-duration" placeholder="e.g. 420">
        </div>
        <div class="form-group">
          <label class="form-label">Time in Bed (minutes)</label>
          <input class="form-input" type="number" id="sl-inbed" placeholder="e.g. 450">
        </div>
        <div class="form-group">
          <label class="form-label">Bedtime <span style="font-weight:400;text-transform:none;letter-spacing:0">(optional)</span></label>
          <input class="form-input" type="time" id="sl-bedtime">
        </div>
        <div class="form-group">
          <label class="form-label">Wake Time <span style="font-weight:400;text-transform:none;letter-spacing:0">(optional)</span></label>
          <input class="form-input" type="time" id="sl-waketime">
        </div>
      </div>
      <button class="btn btn-primary" onclick="window._sleepLogSubmit()">Save Entry</button>
      <div id="sl-feedback" style="margin-top:10px;font-size:12px;color:var(--text-muted)"></div>
      <div id="sl-result"></div>
    </div>`;

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Sleep</div>
        <div class="section-subtitle">Last night · ${ln.date ?? '—'}</div>
      </div>
    </div>

    <div class="sleep-row1">
      ${chartTile}
      ${metricTiles}
    </div>

    ${logForm}`;

  updateSubSelector();
  buildChart();

  window._sleepLogSubmit = () => {
    const date     = document.getElementById('sl-date').value;
    const duration = document.getElementById('sl-duration').value;
    const inbed    = document.getElementById('sl-inbed').value;
    const bedtime  = document.getElementById('sl-bedtime').value;
    const waketime = document.getElementById('sl-waketime').value;
    const fb       = document.getElementById('sl-feedback');
    const result   = document.getElementById('sl-result');

    if (!date || !duration) {
      fb.style.color = 'var(--red)';
      fb.textContent = 'Date and duration are required.';
      result.innerHTML = '';
      return;
    }

    const sleepM = parseInt(duration);
    const inBedM = parseInt(inbed) || sleepM;
    const eff    = Math.round((sleepM / inBedM) * 1000) / 10;

    const entry = {
      date,
      total_sleep_minutes: sleepM,
      total_time_in_bed_minutes: inBedM,
      efficiency_pct: eff,
      sleep_score: null,
      bedtime: bedtime || null,
      wake_time: waketime || null,
      stages: { deep_minutes: 0, light_minutes: 0, rem_minutes: 0, wake_minutes: 0 }
    };

    const json = JSON.stringify(entry, null, 2);

    // Back up to localStorage
    try {
      const pending = JSON.parse(localStorage.getItem('cockpit_sleep_pending') || '[]');
      pending.push(entry);
      localStorage.setItem('cockpit_sleep_pending', JSON.stringify(pending));
    } catch {}

    fb.style.color = 'var(--green-mid)';
    fb.textContent = `Entry prepared for ${date} — copy JSON below and save via Claude Code.`;

    const jsonId = `sl-json-${Date.now()}`;
    result.innerHTML = `
      <div class="sleep-log-result">
        <div class="sleep-log-result-title">Entry ready — save it in Claude Code</div>
        <div class="sleep-log-result-instruction">
          In Claude Code, type <code>save sleep entry</code> and paste the JSON below:
        </div>
        <pre class="sleep-log-json" id="${jsonId}">${json}</pre>
        <button class="btn btn-ghost btn-sm" onclick="
          navigator.clipboard.writeText(document.getElementById('${jsonId}').textContent)
            .then(() => this.textContent = 'Copied!')
            .catch(() => this.textContent = 'Select and copy manually');
        ">Copy JSON</button>
      </div>`;
  };
}
