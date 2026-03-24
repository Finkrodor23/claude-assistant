// Cockpit — Body Goals
// Data: body-goals/data/{weight-log,fitbit-calories,fitbit-heart-rate,config,phases,photos}.json

/* ── Fetch ──────────────────────────────────────────────────────────────────── */
async function fetchJSON(p) {
  const r = await fetch(p);
  if (!r.ok) throw new Error(`${p} → ${r.status}`);
  return r.json();
}

/* ── Math ───────────────────────────────────────────────────────────────────── */
function mean(arr) {
  const v = arr.filter(x => x != null && !isNaN(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
function rollingAvg(arr, w) {
  return arr.map((_, i) => {
    const s = arr.slice(Math.max(0, i - w + 1), i + 1).filter(x => x != null);
    return s.length ? Math.round(mean(s) * 10) / 10 : null;
  });
}
function linReg(pts) {
  const n = pts.length; if (n < 2) return null;
  const sx = pts.reduce((s, p) => s + p.x, 0), sy = pts.reduce((s, p) => s + p.y, 0);
  const sxy = pts.reduce((s, p) => s + p.x * p.y, 0), sx2 = pts.reduce((s, p) => s + p.x * p.x, 0);
  const slope = (n * sxy - sx * sy) / (n * sx2 - sx * sx);
  return { slope, intercept: (sy - slope * sx) / n };
}
function isoToDate(s) { return new Date(s + 'T12:00:00'); }
function toIso(d) { return d.toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((isoToDate(b) - isoToDate(a)) / 86400000); }
function getDates(a, b) {
  const out = [], d = isoToDate(a), e = isoToDate(b);
  while (d <= e) { out.push(toIso(new Date(d))); d.setDate(d.getDate() + 1); }
  return out;
}
function fmtKg(v) { return v != null ? (+v).toFixed(1) + ' kg' : '—'; }
function sgn(v) { return v >= 0 ? '+' : ''; }
function lastOf(arr) { return arr[arr.length - 1]; }
function findLastIdx(arr, fn) {
  for (let i = arr.length - 1; i >= 0; i--) if (fn(arr[i])) return i;
  return -1;
}

/* ── Interpolation detection ────────────────────────────────────────────────
   If entries already have isReal flags (written by cockpit-body-goals skill),
   use them directly. Legacy fallback: slope-inflection detection.
   ─────────────────────────────────────────────────────────────────────────── */
function detectReal(entries) {
  if (!entries.length) return [];
  if (entries[0].isReal !== undefined) return entries; // already tagged
  // Legacy fallback: slope-inflection
  if (entries.length < 3) return entries.map(e => ({ ...e, isReal: true }));
  const TOL = 0.06;
  const out = [{ ...entries[0], isReal: true }];
  for (let i = 1; i < entries.length - 1; i++) {
    const db = Math.round((entries[i].weightKg - entries[i-1].weightKg) * 100) / 100;
    const da = Math.round((entries[i+1].weightKg - entries[i].weightKg) * 100) / 100;
    out.push({ ...entries[i], isReal: Math.abs(db - da) > TOL });
  }
  out.push({ ...entries[entries.length - 1], isReal: true });
  return out;
}

/* ── Estimated body fat (Deurenberg formula) ────────────────────────────────
   BF% = 1.2 × BMI + 0.23 × age - 10.8 × sex(1=m) - 5.4
   ─────────────────────────────────────────────────────────────────────────── */
function estimateBF(weightKg, config, dateStr) {
  if (!config?.heightCm || !config?.dob) return null;
  const h = config.heightCm / 100;
  const bmi = weightKg / (h * h);
  const born = new Date(config.dob);
  const atDate = new Date((dateStr ?? toIso(new Date())) + 'T12:00:00');
  const age = (atDate - born) / (365.25 * 864e5);
  const sex = config.sex === 'm' ? 1 : 0;
  return Math.round((1.2 * bmi + 0.23 * age - 10.8 * sex - 5.4) * 10) / 10;
}

/* ── Phase helpers ──────────────────────────────────────────────────────────── */
const PHASE_CLR = {
  cut:         { bg: 'rgba(26,107,69,0.09)',  border: '#1A6B45', text: '#1A6B45' },
  bulk:        { bg: 'rgba(39,174,96,0.09)',  border: '#27AE60', text: '#1A6B45' },
  maintenance: { bg: 'rgba(181,177,172,0.09)', border: '#B5B1AC', text: '#8A8682' },
};
function pc(type) { return PHASE_CLR[type] ?? PHASE_CLR.maintenance; }
function phaseAt(phases, date) {
  return phases.find(p => date >= p.startDate && (p.endDate ? date <= p.endDate : true)) ?? null;
}
function phaseTarget(type, tdee) {
  return type === 'cut' ? tdee - 400 : type === 'bulk' ? tdee + 300 : tdee;
}

/* ── Surplus / Deficit via real weigh-in windows ────────────────────────────
   estimated_intake = TDEE + (Δweight_kg × 7700) / days
   surplus = Δweight_kg × 7700 / days
   Only calculated between real weigh-ins to avoid interpolation artifacts.
   ─────────────────────────────────────────────────────────────────────────── */
function calcSurplus(weightLog, calData) {
  const calByDate = Object.fromEntries(calData.map(c => [c.date, c.calories_out]));
  const real = weightLog.filter(e => e.isReal);
  const out = {};
  for (let i = 1; i < real.length; i++) {
    const p = real[i-1], c = real[i];
    const days = daysBetween(p.date, c.date);
    if (!days) continue;
    const dates = getDates(p.date, c.date).slice(1);
    const tdees = dates.map(d => calByDate[d]).filter(v => v != null);
    if (!tdees.length) continue;
    const avgTDEE = mean(tdees);
    const surplus = Math.round((c.weightKg - p.weightKg) * 7700 / days);
    dates.forEach(d => { out[d] = { surplus, avgTDEE: Math.round(avgTDEE) }; });
  }

  // Fill gaps: dates with calorie data but no real weigh-in window.
  // MOCK FALLBACK: linear interpolation between surrounding known surplus values.
  // Labeled isMock:true so they can be distinguished or filtered later.
  const known = Object.entries(out).sort((a, b) => a[0] < b[0] ? -1 : 1);
  if (known.length >= 2) {
    calData.filter(c => c.calories_out && !out[c.date]).forEach(c => {
      const d = c.date;
      const before = known.filter(([k]) => k < d);
      const after  = known.filter(([k]) => k > d);
      if (before.length && after.length) {
        const [bd, bv] = before[before.length - 1];
        const [ad, av] = after[0];
        const t = daysBetween(bd, d) / daysBetween(bd, ad);
        out[d] = { surplus: Math.round(bv.surplus + (av.surplus - bv.surplus) * t), avgTDEE: c.calories_out, isMock: true };
      } else if (before.length) {
        out[d] = { ...before[before.length-1][1], avgTDEE: c.calories_out, isMock: true };
      } else if (after.length) {
        out[d] = { ...after[0][1], avgTDEE: c.calories_out, isMock: true };
      }
    });
  }
  return out;
}

/* ── Chart plugins ──────────────────────────────────────────────────────────── */
const _xhair = {
  id: 'xhair',
  afterDraw(chart) {
    const { ctx, chartArea, tooltip } = chart;
    if (!tooltip._active?.length) return;
    const x = tooltip._active[0].element.x;
    ctx.save();
    ctx.beginPath(); ctx.moveTo(x, chartArea.top); ctx.lineTo(x, chartArea.bottom);
    ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(107,105,102,0.25)';
    ctx.setLineDash([3, 3]); ctx.stroke(); ctx.restore();
  }
};

function phaseBands(phases, labels) {
  return {
    id: 'phaseBands',
    beforeDraw(chart) {
      const { ctx, chartArea, scales } = chart;
      if (!scales.x) return;
      ctx.save();
      phases.forEach(p => {
        const today = toIso(new Date());
        const s = p.startDate, e = p.endDate ?? today;
        const i1 = labels.findIndex(l => l >= s);
        const i2 = findLastIdx(labels, l => l <= e);
        if (i1 < 0 || i2 < 0 || i1 > i2) return;
        ctx.fillStyle = pc(p.type).bg;
        const x1 = scales.x.getPixelForValue(i1);
        const x2 = scales.x.getPixelForValue(i2);
        ctx.fillRect(x1, chartArea.top, x2 - x1, chartArea.height);
      });
      ctx.restore();
    }
  };
}

const TT_BASE = {
  backgroundColor: '#fff', borderColor: '#DEDAD5', borderWidth: 1,
  titleColor: '#111', bodyColor: '#8A8682',
  titleFont: { family: 'IBM Plex Sans', size: 10, weight: '600' },
  bodyFont:  { family: 'IBM Plex Sans', size: 10 },
  displayColors: false,
};
const AXIS_BASE = {
  x: { grid: { display: false }, ticks: { font: { family: 'IBM Plex Sans', size: 8 }, color: '#B5B1AC', maxRotation: 0 }, border: { display: false } },
  y: { grid: { color: '#F0EDE9' }, ticks: { font: { family: 'IBM Plex Sans', size: 9 }, color: '#B5B1AC' }, border: { display: false } },
};
function fmtAxisDate(label) {
  return isoToDate(label).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/* ══════════════════════════════════════════════════════════════════════════════
   2.1  PHASE TIMELINE
   ══════════════════════════════════════════════════════════════════════════════ */
function renderTimeline(phases) {
  if (!phases.length) return '';
  const today = toIso(new Date());
  const allStart = phases.reduce((m, p) => p.startDate < m ? p.startDate : m, phases[0].startDate);
  const total = daysBetween(allStart, today) + 1;
  const segs = phases.map(p => {
    const e = p.endDate ?? today;
    const days = daysBetween(p.startDate, e) + 1;
    const pct = (days / total * 100).toFixed(1);
    const clr = pc(p.type);
    const active = !p.endDate;
    return `<div class="bg-phase-seg" style="width:${pct}%;background:${active ? clr.border : clr.bg};border:1px solid ${clr.border}" title="${p.label}: ${p.startDate}→${e}">
      <span class="bg-phase-seg-label" style="color:${active ? '#fff' : clr.text}">${p.label} · ${days}d</span>
    </div>`;
  }).join('');
  return `<div class="card" style="margin-bottom:10px">
    <div class="card-title">Phase Timeline</div>
    <div class="bg-timeline">${segs}</div>
  </div>`;
}

/* ══════════════════════════════════════════════════════════════════════════════
   2.2  WEIGHT CHART
   ══════════════════════════════════════════════════════════════════════════════ */
// Shared filter drives weight, calorie, and surplus/deficit charts simultaneously
let _filter = '90';
function filterCutoff(f) {
  const days = f === '30' ? 30 : f === '90' ? 90 : f === '120' ? 120 : null;
  return days ? toIso(new Date(Date.now() - days*864e5)) : null;
}

let _wInst = null;

function buildWeightChart(wLog, phases, cfg) {
  const canvas = document.getElementById('bg-w-chart');
  if (!canvas) return;
  if (_wInst) { _wInst.destroy(); _wInst = null; }

  const today = toIso(new Date());
  const cutoff = filterCutoff(_filter);
  const vis = cutoff ? wLog.filter(e => e.date >= cutoff) : wLog;
  if (!vis.length) return;

  const labels = vis.map(e => e.date);

  // Point sizes: real = 3px, interpolated = 0 (hidden)
  const pRadius = vis.map(e => e.isReal ? 3 : 0);
  const pColor  = vis.map(() => '#6B6966');

  // Trendline (linear regression on real points only, scoped to active phase)
  const active = phases.find(p => !p.endDate);
  const trendData = labels.map(() => null);
  if (active) {
    const phaseEnd = active.endDate ?? today;
    const realPts = vis
      .map((e, i) => e.isReal && e.date >= active.startDate && e.date <= phaseEnd
        ? { x: i, y: e.weightKg } : null)
      .filter(Boolean);
    const reg = linReg(realPts);
    const lastI = findLastIdx(labels, l => l <= phaseEnd);
    if (reg && lastI >= 0) for (let i = realPts[0]?.x ?? 0; i <= lastI; i++) {
      trendData[i] = Math.round((reg.slope * i + reg.intercept) * 100) / 100;
    }
  }

  // Target line
  const targetData = active?.targetWeightKg
    ? labels.map(l => l >= active.startDate ? active.targetWeightKg : null)
    : null;

  // Estimated body fat (Deurenberg) as right-axis gray line
  const bfData = cfg?.heightCm ? vis.map(e => estimateBF(e.weightKg, cfg, e.date)) : null;

  const datasets = [
    { label: 'Weight', data: vis.map(e => e.weightKg), yAxisID: 'y',
      borderColor: '#3E3B38', backgroundColor: 'transparent', borderWidth: 1.5,
      pointRadius: pRadius, pointBackgroundColor: pColor, pointBorderColor: pColor,
      pointHoverRadius: 5, fill: false, tension: 0.2, spanGaps: false },
    { label: 'Trend', data: trendData, yAxisID: 'y',
      borderColor: active ? pc(active.type).border : '#9ca3af', borderWidth: 1.5,
      borderDash: [4, 3], pointRadius: 0, fill: false, tension: 0, spanGaps: false },
  ];
  if (targetData) datasets.push({
    label: 'Target', data: targetData, yAxisID: 'y',
    borderColor: active ? pc(active.type).border : '#9ca3af', borderWidth: 1,
    borderDash: [6, 4], pointRadius: 0, fill: false, tension: 0, spanGaps: false,
  });
  if (bfData) datasets.push({
    label: 'Body Fat %', data: bfData, yAxisID: 'y1',
    borderColor: 'rgba(150,148,145,0.55)', backgroundColor: 'transparent', borderWidth: 1,
    borderDash: [2, 2], pointRadius: 0, fill: false, tension: 0.2, spanGaps: false,
  });

  _wInst = new Chart(canvas, {
    type: 'line', data: { labels, datasets },
    plugins: [phaseBands(phases, labels), _xhair],
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { ...TT_BASE,
          filter: i => ['Weight', 'Body Fat %'].includes(i.dataset.label),
          callbacks: {
            title: items => items[0]?.label ?? '',
            label: ctx => {
              if (ctx.dataset.label === 'Body Fat %') return `~${ctx.raw}% body fat (est.)`;
              const e = vis[ctx.dataIndex];
              const ph = phaseAt(phases, e.date);
              return `${e.weightKg} kg${e.isReal ? '' : ' (interpolated)'}${ph ? ' · ' + ph.label : ''}`;
            }
          }
        }
      },
      scales: {
        x: { ...AXIS_BASE.x, ticks: { ...AXIS_BASE.x.ticks, autoSkip: true, maxTicksLimit: 8,
          callback: (_, i) => labels[i] ? fmtAxisDate(labels[i]) : '' } },
        y: { ...AXIS_BASE.y, ticks: { ...AXIS_BASE.y.ticks, callback: v => v + ' kg' } },
        y1: { display: !!bfData, position: 'right',
          grid: { drawOnChartArea: false },
          ticks: { font: { family: 'IBM Plex Sans', size: 9 }, color: '#B5B1AC', callback: v => v + '%' },
          border: { display: false } },
      }
    }
  });
}

function renderWeightSection(wLog, phases, config) {
  const active = phases.find(p => !p.endDate);
  const phaseW = active ? wLog.filter(e => e.date >= active.startDate) : wLog;
  const startW = phaseW[0]?.weightKg, currW = lastOf(wLog)?.weightKg;
  const days = active ? daysBetween(active.startDate, toIso(new Date())) : null;
  const lost = startW != null && currW != null ? Math.round((startW - currW) * 100) / 100 : null;
  const rate = lost != null && days > 0 ? Math.round(lost / days * 7 * 100) / 100 : null;
  const toTgt = active?.targetWeightKg != null && currW != null
    ? Math.round((currW - active.targetWeightKg) * 10) / 10 : null;
  const wksLeft = rate > 0 && toTgt > 0 ? Math.round(toTgt / rate * 10) / 10 : null;
  const bfNow = currW ? estimateBF(currW, config, toIso(new Date())) : null;

  const stats = active ? [
    { v: fmtKg(currW),                    l: 'Current' },
    { v: lost != null ? lost + ' kg' : '—', l: 'Lost this phase' },
    { v: rate != null ? rate + ' kg/wk' : '—', l: 'Weekly rate' },
    { v: fmtKg(active.targetWeightKg),    l: 'Target' },
    { v: toTgt != null ? toTgt + ' kg' : '—', l: 'To target' },
    { v: wksLeft != null ? '~' + wksLeft + ' wks' : '—', l: 'Est. remaining' },
    { v: bfNow != null ? `~${bfNow}%` : '—', l: 'Body fat (est.)' },
  ] : [];

  const clr = active ? pc(active.type).border : '#9ca3af';
  return `<div class="card" style="margin-bottom:10px">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:14px">
      <div class="card-title" style="margin:0">Weight Trend</div>
      <div class="bg-filter-btns">
        ${['30','90','120','all'].map(f => `<button class="bg-filter-btn${_filter===f?' active':''}" onclick="window._bgW('${f}')">${f==='all'?'All':f+'d'}</button>`).join('')}
      </div>
    </div>
    ${stats.length ? `<div class="bg-stats-row" style="margin-bottom:14px">${stats.map(s =>
      `<div class="bg-stat-item"><div class="bg-stat-value">${s.v}</div><div class="bg-stat-label">${s.l}</div></div>`
    ).join('')}</div>` : ''}
    <div class="chart-wrapper" style="height:240px"><canvas id="bg-w-chart"></canvas></div>
    <div class="bg-clegend" style="margin-top:8px">
      <span class="bg-cli"><span class="bg-cli-dot" style="background:#3E3B38"></span>Real weigh-in</span>
      <span class="bg-cli"><span class="bg-cli-line" style="background:${clr}"></span>Trend</span>
      ${active?.targetWeightKg ? `<span class="bg-cli"><span class="bg-cli-dash" style="border-color:${clr}"></span>Target</span>` : ''}
      <span class="bg-cli"><span class="bg-cli-dash" style="border-color:#aaa;border-style:dotted"></span>Body fat % (est.)</span>
    </div>
  </div>`;
}

/* ══════════════════════════════════════════════════════════════════════════════
   2.3  CALORIE OVERVIEW
   ══════════════════════════════════════════════════════════════════════════════ */
let _calInst = null;

function buildCalChart(calData, phases) {
  const canvas = document.getElementById('bg-cal-chart');
  if (!canvas) return;
  if (_calInst) { _calInst.destroy(); _calInst = null; }

  const cutoff = filterCutoff(_filter);
  const last14 = cutoff ? calData.filter(d => d.date >= cutoff) : calData;
  const labels = last14.map(d => d.date);
  const tdees  = last14.map(d => d.calories_out ?? 0);
  const active = phases.find(p => !p.endDate);
  const avgTDEE = mean(tdees.filter(v => v > 0));
  const tgtLine = avgTDEE && active ? phaseTarget(active.type, avgTDEE) : null;
  const clr = active ? pc(active.type) : pc('maintenance');

  _calInst = new Chart(canvas, {
    type: 'bar',
    data: { labels, datasets: [
      { label: 'TDEE', data: tdees,
        backgroundColor: clr.bg.replace('0.09','0.45'), borderColor: clr.border, borderWidth: 1, borderRadius: 0 },
      ...(tgtLine ? [{ type: 'line', label: 'Phase target', data: labels.map(() => tgtLine),
        borderColor: clr.border, borderWidth: 1.5, borderDash: [5,4], pointRadius: 0, fill: false }] : [])
    ]},
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { ...TT_BASE,
          callbacks: {
            title: items => labels[items[0]?.dataIndex] ? fmtAxisDate(labels[items[0].dataIndex]) : '',
            label: ctx => ctx.dataset.label === 'TDEE'
              ? `TDEE: ${ctx.raw.toLocaleString()} kcal`
              : `Target: ${Math.round(ctx.raw).toLocaleString()} kcal`,
          }
        }
      },
      scales: {
        x: { ...AXIS_BASE.x, ticks: { ...AXIS_BASE.x.ticks, callback: (_, i) => labels[i] ? fmtAxisDate(labels[i]) : '' } },
        y: { ...AXIS_BASE.y, ticks: { ...AXIS_BASE.y.ticks, callback: v => v.toLocaleString() } }
      }
    }
  });
}

function renderCalSection(calData, phases) {
  const today = lastOf(calData) ?? {};
  const active = phases.find(p => !p.endDate);
  const tdee = today.calories_out, bmr = today.calories_bmr, act = today.activity_calories;
  const tgt = tdee && active ? phaseTarget(active.type, tdee) : null;
  const deficit = tgt && tdee ? tdee - tgt : null; // positive = deficit for cut

  const stats = [
    { v: tdee ? tdee.toLocaleString() + ' kcal' : '—', l: 'TDEE today' },
    { v: bmr  ? bmr.toLocaleString()  + ' kcal' : '—', l: 'BMR' },
    { v: act  ? act.toLocaleString()  + ' kcal' : '—', l: 'Active' },
    { v: tgt  ? tgt.toLocaleString()  + ' kcal' : '—', l: 'Phase target' },
    { v: deficit != null ? Math.abs(Math.round(deficit)).toLocaleString() + ' kcal' : '—',
      l: deficit != null ? (deficit > 0 ? 'Required deficit' : 'Surplus over target') : 'Deficit/surplus',
      accent: deficit != null ? (deficit > 0 ? 'green' : 'red') : null },
  ];

  return `<div class="card" style="margin-bottom:10px">
    <div class="card-title">Calories · Today + 14-day TDEE</div>
    <div class="bg-stats-row" style="margin-bottom:16px">
      ${stats.map(s => `<div class="bg-stat-item">
        <div class="bg-stat-value${s.accent ? ' bg-sv-' + s.accent : ''}">${s.v}</div>
        <div class="bg-stat-label">${s.l}</div>
      </div>`).join('')}
    </div>
    <div class="chart-wrapper" style="height:150px"><canvas id="bg-cal-chart"></canvas></div>
  </div>`;
}

/* ══════════════════════════════════════════════════════════════════════════════
   2.4  SURPLUS / DEFICIT
   ══════════════════════════════════════════════════════════════════════════════ */
let _sdInst = null;

function buildSurplusChart(surplus, phases) {
  const canvas = document.getElementById('bg-sd-chart');
  if (!canvas) return;
  if (_sdInst) { _sdInst.destroy(); _sdInst = null; }

  const cutoff = filterCutoff(_filter);
  const entries = Object.entries(surplus)
    .filter(([d]) => !cutoff || d >= cutoff)
    .sort((a, b) => a[0] < b[0] ? -1 : 1);
  if (!entries.length) return;

  const labels = entries.map(([d]) => d);
  const vals   = entries.map(([, v]) => v.surplus);
  const smooth = rollingAvg(vals, 5);

  const active = phases.find(p => !p.endDate);
  const tgtSD  = active?.type === 'cut' ? -400 : active?.type === 'bulk' ? 300 : 0;

  _sdInst = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets: [{
      label: 'Surplus/deficit', data: smooth,
      borderWidth: 1.5, pointRadius: 0, fill: false, tension: 0.4,
      segment: {
        borderColor: ctx => {
          const v = ctx.p1.parsed.y;
          if (v == null) return 'transparent';
          const diff = Math.abs(v - tgtSD);
          return diff <= 100 ? '#1A6B45' : diff <= 300 ? '#B7860B' : '#C0392B';
        }
      }
    }]},
    plugins: [phaseBands(phases, labels), _xhair],
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { ...TT_BASE,
          callbacks: {
            title: items => items[0]?.label ?? '',
            label: ctx => {
              const v = ctx.raw;
              return v == null ? 'No data' : v > 0 ? `+${Math.round(v)} kcal/day (surplus)` : `${Math.round(v)} kcal/day (deficit)`;
            }
          }
        }
      },
      scales: {
        x: { ...AXIS_BASE.x, ticks: { ...AXIS_BASE.x.ticks, autoSkip: true, maxTicksLimit: 8,
          callback: (_, i) => labels[i] ? fmtAxisDate(labels[i]) : '' } },
        y: { ...AXIS_BASE.y, ticks: { ...AXIS_BASE.y.ticks, callback: v => sgn(v) + Math.round(v) } }
      }
    }
  });
}

function renderSurplusSection(surplus, phases) {
  const active  = phases.find(p => !p.endDate);
  const tgtSD   = active?.type === 'cut' ? -400 : active?.type === 'bulk' ? 300 : 0;
  const entries = Object.entries(surplus)
    .filter(([d]) => !active || d >= active.startDate)
    .sort((a, b) => a[0] < b[0] ? -1 : 1);

  const avg7  = entries.length >= 7  ? Math.round(mean(entries.slice(-7).map(([,v]) => v.surplus)))  : null;
  const avg30 = entries.length >= 14 ? Math.round(mean(entries.slice(-30).map(([,v]) => v.surplus))) : null;

  const summary = avg7 != null
    ? `7-day estimated ${avg7 < 0 ? 'deficit' : 'surplus'}: ${sgn(avg7)}${Math.abs(avg7).toLocaleString()} kcal/day — ${
        Math.abs(avg7 - tgtSD) <= 100 ? 'on target.' :
        avg7 < tgtSD ? `below target (${sgn(tgtSD)}${tgtSD} kcal/day).` : `above target (${sgn(tgtSD)}${tgtSD} kcal/day).`
      }`
    : 'Insufficient weigh-in data to estimate energy balance.';

  const accent = avg7 != null ? (Math.abs(avg7 - tgtSD) <= 150 ? 'green' : Math.abs(avg7 - tgtSD) <= 350 ? 'amber' : 'red') : null;

  return `<div class="card" style="margin-bottom:10px">
    <div style="display:flex;align-items:flex-start;gap:20px;margin-bottom:14px;flex-wrap:wrap">
      <div style="flex:1;min-width:200px">
        <div class="card-title" style="margin-bottom:4px">
          Estimated Surplus / Deficit
          <span class="bg-est-tag" title="intake = TDEE + (Δweight × 7700) / days — between real weigh-ins only">estimate</span>
        </div>
        <div style="font-size:12px;color:var(--text-muted);line-height:1.5">${summary}</div>
      </div>
      <div class="bg-stats-row" style="flex-shrink:0">
        <div class="bg-stat-item">
          <div class="bg-stat-value${accent ? ' bg-sv-'+accent : ''}">${avg7 != null ? sgn(avg7)+Math.abs(avg7).toLocaleString() : '—'}</div>
          <div class="bg-stat-label">7-day avg kcal/day</div>
        </div>
        <div class="bg-stat-item">
          <div class="bg-stat-value">${avg30 != null ? sgn(avg30)+Math.abs(avg30).toLocaleString() : '—'}</div>
          <div class="bg-stat-label">30-day avg kcal/day</div>
        </div>
        <div class="bg-stat-item">
          <div class="bg-stat-value" style="color:var(--text-muted)">${sgn(tgtSD)}${Math.abs(tgtSD)}</div>
          <div class="bg-stat-label">Phase target kcal/day</div>
        </div>
      </div>
    </div>
    <div class="chart-wrapper" style="height:130px"><canvas id="bg-sd-chart"></canvas></div>
    <div style="font-size:10px;color:var(--text-light);margin-top:6px">
      5-day rolling avg · <span style="color:#1A6B45">■</span> within ±100 of target &nbsp;
      <span style="color:#B7860B">■</span> 100–300 off &nbsp;
      <span style="color:#C0392B">■</span> 300+ off · real weigh-in windows only
    </div>
  </div>`;
}

/* ══════════════════════════════════════════════════════════════════════════════
   2.5  TDEE TREND + RESTING HR
   ══════════════════════════════════════════════════════════════════════════════ */
let _tdeeInst = null;

function buildTDEEChart(calData, hrData, phases) {
  const canvas = document.getElementById('bg-tdee-chart');
  if (!canvas) return;
  if (_tdeeInst) { _tdeeInst.destroy(); _tdeeInst = null; }

  const active = phases.find(p => !p.endDate);
  const from   = active?.startDate ?? calData[0]?.date;
  const calMap = Object.fromEntries(calData.map(c => [c.date, c.calories_out]));
  const hrMap  = Object.fromEntries(hrData.map(h => [h.date, h.resting_heart_rate]));

  const dates = [...new Set([...Object.keys(calMap), ...Object.keys(hrMap)])]
    .filter(d => d >= from).sort();
  if (!dates.length) return;

  const tdeeSeries = dates.map(d => calMap[d] ?? null);
  const hrSeries   = dates.map(d => hrMap[d] ?? null);
  const tdeeSmooth = rollingAvg(tdeeSeries, 7);

  _tdeeInst = new Chart(canvas, {
    type: 'line',
    data: { labels: dates, datasets: [
      { label: 'TDEE raw',   data: tdeeSeries, borderColor: 'rgba(107,105,102,0.2)', borderWidth: 1, pointRadius: 0, fill: false, tension: 0.2, yAxisID: 'yT' },
      { label: 'TDEE 7d',   data: tdeeSmooth, borderColor: '#3E3B38', borderWidth: 2, pointRadius: 0, fill: false, tension: 0.4, yAxisID: 'yT' },
      { label: 'Resting HR', data: hrSeries,  borderColor: '#C0392B', borderWidth: 1.5, pointRadius: 0, fill: false, tension: 0.3, spanGaps: true, yAxisID: 'yHR' },
    ]},
    plugins: [phaseBands(phases, dates), _xhair],
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: { ...TT_BASE, displayColors: true,
          callbacks: {
            title: items => items[0]?.label ?? '',
            label: ctx => {
              if (ctx.dataset.label === 'TDEE raw') return null;
              if (ctx.dataset.label === 'TDEE 7d') return ctx.raw ? `TDEE avg: ${Math.round(ctx.raw).toLocaleString()} kcal` : null;
              if (ctx.dataset.label === 'Resting HR') return ctx.raw ? `RHR: ${ctx.raw} bpm` : null;
              return null;
            }
          }
        }
      },
      scales: {
        x: { ...AXIS_BASE.x, ticks: { ...AXIS_BASE.x.ticks, autoSkip: true, maxTicksLimit: 8,
          callback: (_, i) => dates[i] ? fmtAxisDate(dates[i]) : '' } },
        yT:  { position: 'left',  grid: { color: '#F0EDE9' }, border: { display: false },
          ticks: { font: { family: 'IBM Plex Sans', size: 9 }, color: '#B5B1AC', callback: v => v.toLocaleString() },
          title: { display: true, text: 'TDEE (kcal)', font: { size: 9 }, color: '#B5B1AC' } },
        yHR: { position: 'right', grid: { display: false }, border: { display: false },
          ticks: { font: { family: 'IBM Plex Sans', size: 9 }, color: '#C0392B', callback: v => v + ' bpm' },
          title: { display: true, text: 'RHR', font: { size: 9 }, color: '#C0392B' } },
      }
    }
  });
}

function renderZones(hrData) {
  const week = toIso(new Date(Date.now() - 7*864e5));
  const recent = hrData.filter(h => h.date >= week);
  const names = ['Fat Burn','Cardio','Peak'];
  const colors = { 'Fat Burn': '#B7860B', 'Cardio': '#C0392B', 'Peak': '#7B1C1C' };
  const totals = Object.fromEntries(names.map(n => [n, 0]));
  recent.forEach(h => (h.zones ?? []).forEach(z => { if (totals[z.name] !== undefined) totals[z.name] += z.minutes; }));
  const total = Object.values(totals).reduce((a,b) => a+b, 0);
  if (!total) return '';
  return `<div style="margin-top:14px">
    <div style="font-size:10px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:.07em;margin-bottom:6px">This week · HR zones</div>
    <div class="bg-zone-bar">${names.map(n => `<div style="width:${(totals[n]/total*100).toFixed(1)}%;background:${colors[n]};height:100%;min-width:2px" title="${n}: ${totals[n]}min"></div>`).join('')}</div>
    <div style="display:flex;gap:12px;margin-top:4px">${names.map(n => `<span style="font-size:10px;color:var(--text-muted);display:flex;align-items:center;gap:3px"><span style="width:8px;height:8px;background:${colors[n]};display:inline-block"></span>${n}: ${totals[n]}m</span>`).join('')}</div>
  </div>`;
}

function renderTDEESection(calData, hrData, phases) {
  const active = phases.find(p => !p.endDate);
  const from   = active?.startDate;
  const pCal   = from ? calData.filter(c => c.date >= from) : calData;
  const pHR    = from ? hrData.filter(h => h.date >= from && h.resting_heart_rate) : hrData.filter(h => h.resting_heart_rate);
  const avgTDEE = mean(pCal.map(c => c.calories_out).filter(Boolean));
  const startRHR = pHR[0]?.resting_heart_rate, currRHR = lastOf(pHR)?.resting_heart_rate;
  const rhrDelta = startRHR && currRHR ? currRHR - startRHR : null;

  return `<div class="card" style="margin-bottom:10px">
    <div class="card-title">TDEE Adaptation · Resting Heart Rate</div>
    <div class="bg-stats-row" style="margin-bottom:14px">
      <div class="bg-stat-item">
        <div class="bg-stat-value">${avgTDEE ? Math.round(avgTDEE).toLocaleString() + ' kcal' : '—'}</div>
        <div class="bg-stat-label">Phase avg TDEE</div>
      </div>
      <div class="bg-stat-item">
        <div class="bg-stat-value">${currRHR ? currRHR + ' bpm' : '—'}</div>
        <div class="bg-stat-label">Current RHR</div>
      </div>
      <div class="bg-stat-item">
        <div class="bg-stat-value${rhrDelta != null ? (rhrDelta < 0 ? ' bg-sv-green' : ' bg-sv-amber') : ''}">${rhrDelta != null ? sgn(rhrDelta) + rhrDelta + ' bpm' : '—'}</div>
        <div class="bg-stat-label">RHR change this phase</div>
      </div>
    </div>
    <div class="chart-wrapper" style="height:180px"><canvas id="bg-tdee-chart"></canvas></div>
    <div class="bg-clegend" style="margin-top:8px">
      <span class="bg-cli"><span class="bg-cli-line" style="background:#3E3B38"></span>TDEE 7d avg</span>
      <span class="bg-cli"><span class="bg-cli-line" style="background:#C0392B"></span>Resting HR</span>
    </div>
    ${renderZones(hrData)}
  </div>`;
}

/* ══════════════════════════════════════════════════════════════════════════════
   2.6  PHOTOS
   ══════════════════════════════════════════════════════════════════════════════ */
function renderPhotos(photos, wLog, config) {
  if (!photos.length) return `<div class="card" style="margin-bottom:10px">
    <div class="card-title">Progress Photos</div>
    <div class="empty-state">
      <div class="empty-state-title">No progress photos yet</div>
      <div class="empty-state-body">
        Drop photos into <code>body-goals/data/photos/</code>, then add entries to <code>body-goals/data/photos.json</code>:<br>
        <code>[{ "date": "YYYY-MM-DD", "filename": "photo.jpg", "note": null }]</code>
      </div>
    </div>
  </div>`;

  const sorted = [...photos].sort((a, b) => a.date < b.date ? -1 : 1);
  const wMap = Object.fromEntries(wLog.map(e => [e.date, e.weightKg]));

  const firstW = wMap[sorted[0]?.date];
  const lastW  = wMap[sorted[sorted.length - 1]?.date];
  const deltaStr = (firstW && lastW && sorted.length > 1)
    ? `${(lastW - firstW).toFixed(1)} kg` : '';

  const markers = sorted.map((p, i) => {
    const w = wMap[p.date];
    const prev = i > 0 ? wMap[sorted[i - 1].date] : null;
    const bf = w ? estimateBF(w, config, p.date) : null;
    const delta = w != null && prev != null
      ? `<span class="bg-pt-delta${w < prev ? '' : ' bg-pt-delta-up'}">${w < prev ? '▼' : '▲'} ${Math.abs(w - prev).toFixed(1)} kg</span>`
      : '';
    const isLast = i === sorted.length - 1;
    return `<div class="bg-pt-col">
      <div class="bg-pt-connector-row">
        <div class="bg-pt-dot"></div>
        ${!isLast ? '<div class="bg-pt-hline"></div>' : ''}
      </div>
      <div class="bg-pt-meta">
        <span class="bg-pt-date">${p.date}</span>
        <span class="bg-pt-weight">${w != null ? w.toFixed(1) + ' kg' : ''}</span>
        ${delta}
        ${bf != null ? `<span class="bg-pt-bf">~${bf}% BF</span>` : ''}
      </div>
      <div class="bg-pt-img-wrap">
        <img src="./body-goals/data/photos/${p.filename}" alt="${p.date}" loading="lazy" class="bg-pt-img" />
      </div>
    </div>`;
  }).join('');

  return `<div class="card" style="margin-bottom:10px">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:14px">
      <div class="card-title" style="margin:0">PROGRESS PHOTOS${deltaStr ? ` <span style="font-size:12px;font-weight:400;color:var(--text-muted)">· ${deltaStr} since first</span>` : ''}</div>
      <button class="bg-filter-btn" id="bg-photo-toggle" onclick="window._bgTogglePhotos()" style="font-size:11px">Show photos</button>
    </div>
    <div class="bg-pt-timeline">${markers}</div>
    <div id="bg-photo-grid-wrap" style="display:none"></div>
    <div style="margin-top:14px;border-top:1px solid var(--border);padding-top:12px">
      <div style="font-size:12px;font-weight:600;color:var(--text-primary);margin-bottom:6px">AI Body Composition Verdict</div>
      <div style="font-size:13px;color:var(--text-muted);line-height:1.6">
        Run <code>/cockpit-inbox</code> with a prompt like "Analyze my progress photos for body composition change" to generate a verdict. Requires Anthropic API key.
      </div>
    </div>
  </div>`;
}

/* ══════════════════════════════════════════════════════════════════════════════
   2.7  INSIGHTS
   ══════════════════════════════════════════════════════════════════════════════ */
function insights(wLog, calData, hrData, phases, surplus) {
  const today = toIso(new Date()), active = phases.find(p => !p.endDate);
  const cards = [];

  // ── Phase progress
  if (active) {
    const pw = wLog.filter(e => e.date >= active.startDate);
    const sw = pw[0]?.weightKg, cw = lastOf(pw)?.weightKg;
    const days = daysBetween(active.startDate, today);
    if (sw && cw && days > 0) {
      const lost = Math.round((sw - cw) * 100) / 100;
      const rate = Math.round(lost / days * 7 * 100) / 100;
      const toTgt = active.targetWeightKg ? Math.round((cw - active.targetWeightKg) * 10) / 10 : null;
      const wks   = rate > 0 && toTgt > 0 ? Math.round(toTgt / rate * 10) / 10 : null;
      cards.push({
        title: 'Phase Progress',
        body: `${lost > 0 ? '-' : '+'}${Math.abs(lost)} kg in ${days} days (${Math.abs(rate)} kg/week).${
          toTgt != null ? ` ${toTgt} kg to ${active.targetWeightKg} kg target.` : ''}${
          wks ? ` Est. ${wks} weeks remaining.` : ''}`,
        color: lost > 0 ? 'green' : 'amber',
      });
    }
  }

  // ── Energy balance
  const tgtSD = active?.type === 'cut' ? -400 : active?.type === 'bulk' ? 300 : 0;
  const pEntries = Object.entries(surplus)
    .filter(([d]) => !active || d >= active.startDate)
    .sort((a, b) => a[0] < b[0] ? -1 : 1);
  if (pEntries.length >= 7) {
    const a7 = Math.round(mean(pEntries.slice(-7).map(([,v]) => v.surplus)));
    const a14 = pEntries.length >= 14 ? Math.round(mean(pEntries.slice(-14,-7).map(([,v]) => v.surplus))) : null;
    const trend = a14 != null ? (a7 > a14 ? ' Trending up.' : a7 < a14 ? ' Trending down.' : ' Stable.') : '';
    const gap = Math.abs(a7 - tgtSD);
    cards.push({
      title: 'Energy Balance',
      body: `7-day avg: ${sgn(a7)}${Math.abs(a7).toLocaleString()} kcal/day (target: ${sgn(tgtSD)}${Math.abs(tgtSD)}). ${
        gap <= 100 ? 'On target.' : gap <= 300 ? `${gap} kcal off target.` : `${gap} kcal off target — consider adjusting intake.`
      }${trend}`,
      color: gap <= 150 ? 'green' : gap <= 350 ? 'amber' : 'red',
    });
  }

  // ── RHR trend
  const pHR = (active ? hrData.filter(h => h.date >= active.startDate) : hrData)
    .filter(h => h.resting_heart_rate);
  if (pHR.length >= 14) {
    const start7 = Math.round(mean(pHR.slice(0, 7).map(h => h.resting_heart_rate)));
    const last7  = Math.round(mean(pHR.slice(-7).map(h => h.resting_heart_rate)));
    const delta  = last7 - start7;
    cards.push({
      title: 'Resting Heart Rate',
      body: `Phase start avg: ${start7} bpm → current avg: ${last7} bpm (${sgn(delta)}${delta} bpm). ${
        delta < -3 ? 'Downward trend — improved cardiovascular fitness.' :
        delta > 3  ? 'Upward trend — may reflect elevated stress or inadequate recovery.' :
        'Stable.'}`,
      color: delta < -2 ? 'green' : delta > 3 ? 'amber' : 'gray',
    });
  }

  // ── TDEE adaptation
  if (active) {
    const pCal = calData.filter(c => c.date >= active.startDate && c.calories_out);
    if (pCal.length >= 21) {
      const earlyTDEE = Math.round(mean(pCal.slice(0, 14).map(c => c.calories_out)));
      const lateTDEE  = Math.round(mean(pCal.slice(-14).map(c => c.calories_out)));
      const delta = lateTDEE - earlyTDEE;
      cards.push({
        title: 'Metabolic Adaptation',
        body: `TDEE first 2 weeks: ${earlyTDEE.toLocaleString()} kcal → last 2 weeks: ${lateTDEE.toLocaleString()} kcal (${sgn(delta)}${delta} kcal). ${
          delta < -100 ? 'Metabolic adaptation detected — TDEE has decreased. Phase target may need adjusting downward.' :
          delta > 100  ? 'TDEE has increased — higher activity or muscle gain signal.' :
          'TDEE relatively stable — no significant adaptation detected.'}`,
        color: Math.abs(delta) < 100 ? 'green' : Math.abs(delta) < 200 ? 'amber' : 'red',
      });
    }
  }

  return cards;
}

function renderInsights(cards) {
  if (!cards.length) return '';
  return `<div class="bg-insights">
    ${cards.map(c => `<div class="card">
      <div class="card-title" style="margin-bottom:4px">${c.title}</div>
      <div style="font-size:13px;color:var(--text-secondary);line-height:1.6">${c.body}</div>
    </div>`).join('')}
  </div>`;
}

/* ══════════════════════════════════════════════════════════════════════════════
   MAIN RENDER
   ══════════════════════════════════════════════════════════════════════════════ */
export async function render(container) {
  const base = './body-goals/data/';
  let wRaw = [], cal = [], hr = [], config = {}, phases = [], photos = [];

  try { wRaw   = await fetchJSON(base + 'weight-log.json');     } catch {}
  try { cal    = await fetchJSON(base + 'fitbit-calories.json');} catch {}
  try { hr     = await fetchJSON(base + 'fitbit-heart-rate.json'); } catch {}
  try { config = await fetchJSON(base + 'preferences.json');    } catch {}
  if (!config?.heightCm) { try { config = await fetchJSON(base + 'config.json'); } catch {} }
  try { phases = await fetchJSON(base + 'phases.json');         } catch {}
  try { photos = await fetchJSON(base + 'photos.json');         } catch {}

  const wLog   = detectReal(wRaw);
  const surplus = calcSurplus(wLog, cal);
  const iCards  = insights(wLog, cal, hr, phases, surplus);
  const real    = wLog.filter(e => e.isReal).length;
  const active  = phases.find(p => !p.endDate);

  container.innerHTML = `
    <div class="section-header">
      <div class="section-header-left">
        <div class="section-title">Body Goals</div>
        <div class="section-subtitle">${active ? `${active.label} · since ${active.startDate}` : 'No active phase'} · ${real} real Fitbit weigh-ins · ${wLog.length - real} interpolated days</div>
      </div>
    </div>
    ${renderTimeline(phases)}
    ${renderWeightSection(wLog, phases, config)}
    ${renderCalSection(cal, phases)}
    ${renderSurplusSection(surplus, phases)}
    ${renderTDEESection(cal, hr, phases)}
    ${renderPhotos(photos, wLog, config)}
    ${renderInsights(iCards)}
  `;

  buildWeightChart(wLog, phases, config);
  buildCalChart(cal, phases);
  buildSurplusChart(surplus, phases);
  buildTDEEChart(cal, hr, phases);

  window._bgW = f => {
    _filter = f;
    document.querySelectorAll('.bg-filter-btn').forEach(b => {
      const t = b.textContent.trim();
      b.classList.toggle('active', t === (f === 'all' ? 'All' : f + 'd'));
    });
    buildWeightChart(wLog, phases, config);
    buildCalChart(cal, phases);
    buildSurplusChart(surplus, phases);
  };

  window._bgTogglePhotos = () => {
    const wrap = document.getElementById('bg-photo-grid-wrap');
    const btn  = document.getElementById('bg-photo-toggle');
    if (!wrap) return;
    const shown = wrap.style.display !== 'none';
    wrap.style.display = shown ? 'none' : 'block';
    // Show/hide img elements in the timeline instead
    document.querySelectorAll('.bg-pt-img-wrap').forEach(el => {
      el.style.display = shown ? 'none' : 'block';
    });
    btn.textContent = shown ? 'Show photos' : 'Hide photos';
  };

  // Hide photos by default after render
  document.querySelectorAll('.bg-pt-img-wrap').forEach(el => { el.style.display = 'none'; });

  window._bgAnalyzePhotos = () => {
    document.getElementById('bg-photo-analysis').textContent = 'AI analysis not yet connected — add Anthropic API integration to enable.';
  };
}
