// ─── Configuration ────────────────────────────────────────────
const CONFIG = {
  serverUrl: localStorage.getItem('serverUrl') || 'http://127.0.0.1:3000',
  apiKey: localStorage.getItem('apiKey') || 'llmopt_a57285546dd5a9a41cc7ee8ced05c0fa55e64142e5151a38',
};

const requestHistory = [];

// ─── Navigation ───────────────────────────────────────────────
document.querySelectorAll('.nav-item[data-page]').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
    const page = document.getElementById('page-' + btn.dataset.page);
    if (page) page.classList.add('active');
  });
});

// ─── API Helper ───────────────────────────────────────────────
async function apiCall(path, options = {}) {
  const url = CONFIG.serverUrl + path;
  const headers = { 'Content-Type': 'application/json', 'x-api-key': CONFIG.apiKey, ...options.headers };
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ message: res.statusText }));
    throw new Error(err.message || res.statusText);
  }
  return res.json();
}

// ─── Health Check ─────────────────────────────────────────────
async function checkServerHealth() {
  const el = document.getElementById('serverStatus');
  try {
    await fetch(CONFIG.serverUrl + '/health', { signal: AbortSignal.timeout(3000) });
    el.innerHTML = '<div class="status-dot"></div> Server Online';
    el.style.color = 'var(--accent-green)';
  } catch {
    el.innerHTML = '<div class="status-dot" style="background:var(--accent-red);"></div> Server Offline';
    el.style.color = 'var(--accent-red)';
  }
}

// ─── Dashboard ────────────────────────────────────────────────
async function refreshDashboard() {
  try {
    const data = await apiCall('/api/v1/analytics?days=30');
    document.getElementById('totalRequests').textContent = (data.totalRequests || 0).toLocaleString();
    document.getElementById('totalCost').textContent = '$' + (data.totalCost || 0).toFixed(6);
    document.getElementById('cacheHitRate').textContent = ((data.cacheHitRate || 0) * 100).toFixed(1) + '%';
    document.getElementById('totalTokens').textContent = (data.totalTokensUsed || 0).toLocaleString();

    renderBarChart('modelDistChart', data.modelDistribution || {}, ['blue', 'green', 'amber', 'purple']);
    renderBarChart('providerDistChart', data.providerDistribution || {}, ['green', 'blue', 'amber', 'purple']);
  } catch (err) {
    console.warn('Dashboard fetch failed:', err.message);
    // Show zeros on failure
    ['totalRequests', 'totalCost', 'cacheHitRate', 'totalTokens'].forEach(id => {
      const el = document.getElementById(id);
      if (el.textContent === '—') el.textContent = '0';
    });
  }
}

function renderBarChart(containerId, data, colors) {
  const container = document.getElementById(containerId);
  const entries = Object.entries(data);
  if (!entries.length) {
    container.innerHTML = '<div class="empty-state"><p>No data yet</p></div>';
    return;
  }
  const max = Math.max(...entries.map(([, v]) => v), 1);
  container.innerHTML = entries.map(([name, value], i) => {
    const pct = ((value / max) * 100).toFixed(1);
    const color = colors[i % colors.length];
    return `<div class="chart-bar-item">
      <label><span>${name}</span><span>${value}</span></label>
      <div class="chart-bar-track"><div class="chart-bar-fill ${color}" style="width:${pct}%"></div></div>
    </div>`;
  }).join('');
}

// ─── Playground ───────────────────────────────────────────────
async function sendPrompt() {
  const prompt = document.getElementById('promptInput').value.trim();
  if (!prompt) return;

  const priority = document.getElementById('prioritySelect').value;
  const sendBtn = document.getElementById('sendBtn');
  const responseBox = document.getElementById('responseBox');

  sendBtn.disabled = true;
  sendBtn.innerHTML = '<div class="loading-spinner"></div> Generating...';
  responseBox.textContent = 'Waiting for response...';
  responseBox.style.color = 'var(--text-muted)';

  try {
    const data = await apiCall('/api/v1/generate', {
      method: 'POST',
      body: JSON.stringify({ prompt, userId: 'admin', priority, debug: true }),
    });

    responseBox.textContent = data.response;
    responseBox.style.color = 'var(--text-primary)';

    document.getElementById('responseMeta').style.display = 'grid';
    document.getElementById('metaModel').textContent = data.modelUsed || '—';
    document.getElementById('metaCost').textContent = '$' + (data.actualCost || 0).toFixed(6);
    document.getElementById('metaLatency').textContent = (data.latencyMs || 0) + 'ms';

    // Add to history
    requestHistory.unshift({
      time: new Date().toLocaleTimeString(),
      prompt: prompt.substring(0, 50) + (prompt.length > 50 ? '...' : ''),
      model: data.modelUsed || '—',
      tokens: data.tokensUsed || 0,
      cost: data.actualCost || 0,
      cached: data.cached || false,
    });
    renderHistory();
    refreshDashboard();
  } catch (err) {
    responseBox.textContent = '❌ Error: ' + err.message;
    responseBox.style.color = 'var(--accent-red)';
  } finally {
    sendBtn.disabled = false;
    sendBtn.innerHTML = '⚡ Generate';
  }
}

// ─── History ──────────────────────────────────────────────────
function renderHistory() {
  const tbody = document.getElementById('historyTable');
  if (!requestHistory.length) {
    tbody.innerHTML = '<tr><td colspan="6"><div class="empty-state"><div class="empty-icon">📭</div><p>No requests yet.</p></div></td></tr>';
    return;
  }
  tbody.innerHTML = requestHistory.map(r => `<tr>
    <td>${r.time}</td>
    <td>${r.prompt}</td>
    <td><span class="badge standard">${r.model}</span></td>
    <td>${r.tokens.toLocaleString()}</td>
    <td>$${r.cost.toFixed(6)}</td>
    <td>${r.cached ? '<span class="badge cached">Hit</span>' : '—'}</td>
  </tr>`).join('');
}

// ─── Settings ─────────────────────────────────────────────────
function saveSettings() {
  CONFIG.serverUrl = document.getElementById('settingsUrl').value.trim();
  CONFIG.apiKey = document.getElementById('settingsKey').value.trim();
  localStorage.setItem('serverUrl', CONFIG.serverUrl);
  localStorage.setItem('apiKey', CONFIG.apiKey);
  checkServerHealth();
  refreshDashboard();
  alert('Settings saved!');
}

function loadSettings() {
  document.getElementById('settingsUrl').value = CONFIG.serverUrl;
  document.getElementById('settingsKey').value = CONFIG.apiKey;
}

// ─── CORS: Add static file serving to backend ────────────────
// The backend needs CORS enabled. It already has @fastify/cors.

// ─── Init ─────────────────────────────────────────────────────
checkServerHealth();
refreshDashboard();
loadSettings();
setInterval(checkServerHealth, 15000);
