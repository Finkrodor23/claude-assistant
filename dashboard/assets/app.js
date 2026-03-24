// Cockpit — app.js
// Handles config loading, sidebar, section routing, and inbox writing.
// Inbox writes: HTTP server (primary) → File System Access API (fallback).

let config = null;
const container = document.getElementById('section-container');

async function loadConfig() {
  const res = await fetch('./config.json');
  if (!res.ok) throw new Error('config.json not found');
  return res.json();
}

function buildSidebar(sections, activeId) {
  const nav = document.getElementById('sidebar-nav');
  nav.innerHTML = '';
  for (const s of sections) {
    const btn = document.createElement('button');
    btn.className = 'nav-item' + (s.id === activeId ? ' active' : '');
    btn.textContent = s.label;
    btn.dataset.id = s.id;
    btn.addEventListener('click', () => navigate(s.id));
    nav.appendChild(btn);
  }
}

function setActiveNav(id) {
  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.id === id);
  });
}

async function loadSection(id) {
  container.innerHTML = '<div class="loading">Loading…</div>';

  // Destroy any existing Chart.js instances to avoid canvas reuse errors
  Chart.helpers?.each(Chart.instances, i => i.destroy());

  try {
    const mod = await import(`../${id}/section.js`);
    await mod.render(container);
  } catch (err) {
    container.innerHTML = `
      <div class="section-header">
        <div class="section-title">${id}</div>
      </div>
      <div class="card">
        <div class="empty-state">
          <div class="empty-state-title">Section unavailable</div>
          <div class="empty-state-body">Could not load <code>${id}/section.js</code><br>${err.message}</div>
        </div>
      </div>`;
    console.error(`[Cockpit] Failed to load section "${id}":`, err);
  }
}

async function navigate(id) {
  history.pushState({ id }, '', `#${id}`);
  setActiveNav(id);
  await loadSection(id);
}

async function loadLastUpdated() {
  try {
    const res = await fetch('./data/last_updated.json');
    if (!res.ok) return;
    const { timestamp } = await res.json();
    document.getElementById('last-updated').textContent = timestamp;
  } catch { /* silent */ }
}

// ── IndexedDB helpers for persisting FileSystem directory handle ──────────────

const IDB_DB    = 'cockpit';
const IDB_STORE = 'handles';
const IDB_KEY   = 'data_dir';

function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_DB, 1);
    req.onupgradeneeded = e => e.target.result.createObjectStore(IDB_STORE);
    req.onsuccess = e => resolve(e.target.result);
    req.onerror   = () => reject(req.error);
  });
}

async function idbGet(key) {
  try {
    const db = await idbOpen();
    return new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const r  = tx.objectStore(IDB_STORE).get(key);
      r.onsuccess = () => resolve(r.result ?? null);
      r.onerror   = () => resolve(null);
    });
  } catch { return null; }
}

async function idbSet(key, value) {
  try {
    const db = await idbOpen();
    return new Promise(resolve => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = resolve;
      tx.onerror    = resolve;
    });
  } catch { /* ignore */ }
}

// ── File System Access API ────────────────────────────────────────────────────

let _dirHandle = null; // FileSystemDirectoryHandle for dashboard/data/

async function fsEnsurePermission() {
  if (!_dirHandle) return false;
  try {
    const perm = await _dirHandle.requestPermission({ mode: 'readwrite' });
    return perm === 'granted';
  } catch { return false; }
}

async function fsReadFile(filename) {
  if (!_dirHandle) return null;
  try {
    const fh   = await _dirHandle.getFileHandle(filename);
    const file = await fh.getFile();
    return await file.text();
  } catch { return null; }
}

async function fsAppendLine(filename, line) {
  if (!await fsEnsurePermission()) return false;
  try {
    const fh       = await _dirHandle.getFileHandle(filename, { create: true });
    const existing = await (async () => {
      try { return await (await fh.getFile()).text(); } catch { return ''; }
    })();
    const writable = await fh.createWritable({ keepExistingData: false });
    await writable.write(existing + line + '\n');
    await writable.close();
    return true;
  } catch (e) {
    console.warn('[Cockpit] fsAppendLine failed:', e);
    return false;
  }
}

async function tryRestoreDirHandle() {
  if (!window.showDirectoryPicker) return; // API unavailable (Firefox, old browsers)
  try {
    const saved = await idbGet(IDB_KEY);
    if (!saved) return;
    // queryPermission without a user gesture — may return 'prompt' or 'granted'
    const perm = await saved.queryPermission({ mode: 'readwrite' });
    if (perm === 'granted' || perm === 'prompt') {
      _dirHandle = saved;
      // Don't call updateServerDot here — checkServerStatus runs after and may override
    }
  } catch { /* ignore */ }
}

async function requestDirAccess() {
  if (!window.showDirectoryPicker) {
    showToast('File picker not supported — use Chrome or Edge', true);
    return false;
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite', id: 'cockpit-data' });
    _dirHandle = handle;
    await idbSet(IDB_KEY, handle);
    updateServerDot('fs');
    showToast('File access granted — inbox ready');
    refreshInboxCount();
    return true;
  } catch (e) {
    if (e.name !== 'AbortError') showToast('Could not get file access', true);
    return false;
  }
}

// ── Inbox / server ────────────────────────────────────────────────────────────

const INBOX_API  = 'http://localhost:8080/input';
const STATUS_API = 'http://localhost:8080/status';
let _serverOnline    = false;
let _lastResponseTs  = null;

async function postToInbox(item) {
  // 1) Try HTTP server
  try {
    const res = await fetch(INBOX_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(item),
    });
    if (res.ok) return 'server';
  } catch { /* server offline or unreachable */ }

  // 2) Fall back to File System Access API
  const line = JSON.stringify({ ...item, timestamp: new Date().toISOString() });
  const ok   = await fsAppendLine('inbox.jsonl', line);
  if (ok) return 'fs';

  return false;
}

async function checkServerStatus() {
  let online = false;
  try {
    const res = await fetch(STATUS_API, { signal: AbortSignal.timeout(2000) });
    online = res.ok;
  } catch { /* offline */ }

  if (online !== _serverOnline) {
    _serverOnline = online;
    if (online) {
      updateServerDot('server');
    } else if (_dirHandle) {
      updateServerDot('fs');
    } else {
      updateServerDot('offline');
    }
  }
}

// mode: 'server' | 'fs' | 'offline'
function updateServerDot(mode) {
  const dot = document.getElementById('server-dot');
  if (!dot) return;

  // Remove previous click handler
  dot.onclick = null;
  dot.style.cursor = 'default';

  if (mode === 'server') {
    dot.title            = 'Dashboard server running';
    dot.style.background = 'var(--green-mid)';
  } else if (mode === 'fs') {
    dot.title            = 'Inbox connected via file access';
    dot.style.background = '#3B82F6'; // blue
  } else {
    dot.title            = 'Offline — click to grant file access';
    dot.style.background = 'var(--red)';
    dot.style.cursor     = 'pointer';
    dot.onclick          = () => requestDirAccess();
  }
}

async function refreshInboxCount() {
  let count = 0;

  // Try HTTP (when server serves static files at localhost:8080)
  try {
    const res = await fetch('./data/inbox.jsonl');
    if (res.ok) {
      const text = await res.text();
      count = text.trim() ? text.trim().split('\n').length : 0;
      updateInboxBadge(count);
      return;
    }
  } catch { /* server offline */ }

  // Fall back to FS API
  if (_dirHandle) {
    try {
      const text = await fsReadFile('inbox.jsonl');
      count = text?.trim() ? text.trim().split('\n').length : 0;
    } catch { /* ignore */ }
  }
  updateInboxBadge(count);
}

function updateInboxBadge(n) {
  const el = document.getElementById('inbox-count');
  if (!el) return;
  el.textContent  = n > 0 ? String(n) : '';
  el.style.display = n > 0 ? 'inline-block' : 'none';
}

function showToast(msg, isError = false) {
  let t = document.getElementById('cockpit-toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'cockpit-toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.className   = 'cockpit-toast' + (isError ? ' cockpit-toast-error' : '');
  t.style.opacity = '1';
  clearTimeout(t._timeout);
  t._timeout = setTimeout(() => { t.style.opacity = '0'; }, 2500);
}

async function pollResponse() {
  let data = null;

  // Try HTTP
  try {
    const res = await fetch('./data/response.json');
    if (res.ok) data = await res.json();
  } catch { /* server offline */ }

  // Fall back to FS API
  if (!data && _dirHandle) {
    try {
      const text = await fsReadFile('response.json');
      if (text) data = JSON.parse(text);
    } catch { /* ignore */ }
  }

  if (data?.timestamp && data.timestamp !== _lastResponseTs) {
    _lastResponseTs = data.timestamp;
    showClaudeResponse(data);
  }
}

function showClaudeResponse(data) {
  let panel = document.getElementById('claude-response-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id        = 'claude-response-panel';
    panel.className = 'claude-response-panel';
    const bar = document.getElementById('chat-bar');
    if (bar) bar.parentNode.insertBefore(panel, bar);
  }
  const ts = new Date(data.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  panel.innerHTML = `
    <div class="claude-response-header">
      <span class="claude-response-label">Claude · ${ts}</span>
      <button class="claude-response-close" onclick="document.getElementById('claude-response-panel').style.display='none'">✕</button>
    </div>
    <div class="claude-response-body">${(data.content ?? '').replace(/\n/g, '<br>')}</div>`;
  panel.style.display = 'block';
}

// Exposed globally for NBA tile onclick handlers in section.js files
window._sendToInbox = async (prompt, label) => {
  const result = await postToInbox({ type: 'action', source: 'nba', prompt, label });
  if (result) {
    refreshInboxCount();
    showToast(`Queued: ${label}`);
  } else {
    // No server and no FS access — prompt user to grant access
    const granted = await requestDirAccess();
    if (granted) {
      const retry = await postToInbox({ type: 'action', source: 'nba', prompt, label });
      if (retry) { refreshInboxCount(); showToast(`Queued: ${label}`); }
    } else {
      showToast('Could not queue — grant file access first', true);
    }
  }
};

function buildChatBar() {
  const bar = document.getElementById('chat-bar');
  if (!bar) return;
  bar.innerHTML = `
    <span id="server-dot" class="server-dot" title="Checking…"></span>
    <input id="chat-input" class="chat-input" type="text" placeholder="Ask Claude or give an instruction…" autocomplete="off">
    <button class="chat-send" id="chat-send-btn">Send</button>
    <span id="inbox-count" class="inbox-badge" style="display:none"></span>`;

  const input = document.getElementById('chat-input');
  const btn   = document.getElementById('chat-send-btn');

  const submit = async () => {
    const prompt = input.value.trim();
    if (!prompt) return;

    const result = await postToInbox({ type: 'chat', source: 'chat', prompt });
    if (result) {
      input.value = '';
      refreshInboxCount();
      showToast('Message queued — run /cockpit-inbox to process');
    } else {
      // Auto-prompt for file access
      const granted = await requestDirAccess();
      if (granted) {
        const retry = await postToInbox({ type: 'chat', source: 'chat', prompt });
        if (retry) {
          input.value = '';
          refreshInboxCount();
          showToast('Message queued — run /cockpit-inbox to process');
        }
      } else {
        showToast('Server offline — click the dot to grant file access', true);
      }
    }
  };

  btn.addEventListener('click', submit);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') submit(); });
}

async function init() {
  try {
    config = await loadConfig();
  } catch (err) {
    container.innerHTML = `<div class="card"><div class="empty-state"><div class="empty-state-title">Missing config.json</div></div></div>`;
    return;
  }

  const hash    = window.location.hash.replace('#', '');
  const validIds = config.sections.map(s => s.id);
  const activeId = validIds.includes(hash) ? hash : (validIds[0] ?? 'summary');

  buildSidebar(config.sections, activeId);
  loadLastUpdated();
  buildChatBar();

  // Restore FS handle from IndexedDB, then check server
  await tryRestoreDirHandle();
  await checkServerStatus();

  // Set initial dot state if server is offline
  if (!_serverOnline) {
    updateServerDot(_dirHandle ? 'fs' : 'offline');
  }

  refreshInboxCount();
  pollResponse();

  setInterval(refreshInboxCount,  15000); // inbox count every 15s
  setInterval(checkServerStatus,  30000); // server status every 30s
  setInterval(pollResponse,       10000); // response polling every 10s

  await loadSection(activeId);
}

window.addEventListener('popstate', e => {
  const id = e.state?.id ?? window.location.hash.replace('#', '');
  if (id) { setActiveNav(id); loadSection(id); }
});

init();
