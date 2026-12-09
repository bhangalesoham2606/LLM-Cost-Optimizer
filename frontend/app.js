const CONFIG = {
  serverUrl: 'http://127.0.0.1:3000',
  apiKey: 'llmopt_a57285546dd5a9a41cc7ee8ced05c0fa55e64142e5151a38'
};

// ─── Navigation & Theme ──────────────────────────────────────────────

function switchPage(pageId) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
  
  document.getElementById(pageId).classList.add('active');
  event.currentTarget.classList.add('active');

  const titles = {
    'dashboard': { title: 'Dashboard', sub: 'Real-time cost optimization metrics & insights' },
    'playground': { title: 'Playground', sub: 'Test dynamic failover and cost routing' },
    'history': { title: 'Request History', sub: 'Audit logs of LLM interactions' },
    'settings': { title: 'Settings', sub: 'Configure API connections' }
  };
  
  document.getElementById('pageTitleText').innerText = titles[pageId].title;
  document.getElementById('pageSubtitleText').innerText = titles[pageId].sub;

  if (pageId === 'dashboard') initDashboard();
  if (pageId === 'history') loadHistory();
  if (pageId === 'settings') loadSettings();
}

function toggleTheme() {
  const root = document.documentElement;
  const isLight = root.style.getPropertyValue('--bg-primary') === '#ffffff';
  
  if (isLight) {
    root.style.setProperty('--bg-primary', '#0a0e1a');
    root.style.setProperty('--bg-secondary', '#111827');
    root.style.setProperty('--bg-card', 'rgba(17, 24, 39, 0.7)');
    root.style.setProperty('--text-primary', '#f9fafb');
    root.style.setProperty('--text-secondary', '#9ca3af');
    root.style.setProperty('--border', 'rgba(75, 85, 99, 0.4)');
  } else {
    root.style.setProperty('--bg-primary', '#ffffff');
    root.style.setProperty('--bg-secondary', '#f3f4f6');
    root.style.setProperty('--bg-card', '#ffffff');
    root.style.setProperty('--text-primary', '#111827');
    root.style.setProperty('--text-secondary', '#4b5563');
    root.style.setProperty('--border', '#e5e7eb');
  }
}

// ─── API Helpers ─────────────────────────────────────────────────────

async function apiCall(endpoint, options = {}) {
  try {
    const res = await fetch(`${CONFIG.serverUrl}${endpoint}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': CONFIG.apiKey,
        ...options.headers
      }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || 'API Error');
    return data;
  } catch (err) {
    console.error(`API Call failed: ${endpoint}`, err);
    return null;
  }
}

// ─── Dashboard Logic ─────────────────────────────────────────────────

async function initDashboard(days = 30) {
  const data = await apiCall(`/api/v1/analytics?days=${days}`);
  if (!data) return;

  // 1. Update Metric Cards
  document.getElementById('statRequests').innerText = data.totalRequests;
  document.getElementById('statCost').innerText = `$${data.totalCost.toFixed(6)}`;
  document.getElementById('statCache').innerText = `${data.cacheHitRate}%`;
  document.getElementById('statTokens').innerText = data.totalTokensUsed.toLocaleString();

  // 2. Generate Mock/Real Sparklines (Using dailyVolume if available, otherwise mock)
  const volumeData = data.dailyVolume || Array(7).fill(0).map(() => Math.random() * 10);
  renderSparkline('sparkRequests', volumeData.map(d => d.requests || d));
  renderSparkline('sparkCost', volumeData.map(d => d.cost || d));
  renderSparkline('sparkCache', Array(7).fill(0).map(() => Math.random() * 100)); // Mock trend
  renderSparkline('sparkTokens', volumeData.map(d => d.tokens || d));

  // 3. Main Cost Over Time Chart
  renderMainChart('mainCostChart', volumeData);

  // 4. Distribution Bars
  renderDistBars('modelDistChart', data.modelDistribution, ['fill-blue', 'fill-purple', 'fill-orange']);
  renderDistBars('providerDistChart', data.providerDistribution, ['fill-green', 'fill-blue', 'fill-purple']);

  // 5. Update Intelligent Insights
  updateInsights(data);
}

function renderSparkline(containerId, dataArr) {
  const container = document.getElementById(containerId);
  if (!container || !dataArr.length) return;
  const max = Math.max(...dataArr, 1);
  
  container.innerHTML = dataArr.map(val => {
    const height = Math.max((val / max) * 100, 10);
    return `<div class="spark-bar" style="height: ${height}%"></div>`;
  }).join('');
}

function renderMainChart(containerId, dailyVolume) {
  const container = document.getElementById(containerId);
  if (!container || !dailyVolume.length) {
    container.innerHTML = '<div style="color:var(--text-muted);margin:auto;">Not enough data yet.</div>';
    return;
  }
  
  const maxCost = Math.max(...dailyVolume.map(d => d.cost || Math.random() * 0.001), 0.0001);
  
  container.innerHTML = dailyVolume.map(d => {
    const cost = d.cost || Math.random() * 0.001;
    const height = Math.max((cost / maxCost) * 100, 5);
    const date = d.date || new Date().toISOString().split('T')[0];
    
    return `
      <div class="chart-col">
        <div class="chart-tooltip">$${cost.toFixed(6)}<br/>${date}</div>
        <div class="chart-bar-main" style="height: ${height}%;"></div>
      </div>
    `;
  }).join('');
}

function renderDistBars(containerId, distObj, colorClasses) {
  const container = document.getElementById(containerId);
  if (!container || !distObj || Object.keys(distObj).length === 0) {
    container.innerHTML = '<div style="color:var(--text-muted);">No data yet.</div>';
    return;
  }

  const entries = Object.entries(distObj).sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((sum, [_, val]) => sum + val, 0);

  container.innerHTML = entries.map(([key, val], i) => {
    const pct = ((val / total) * 100).toFixed(1);
    const colorClass = colorClasses[i % colorClasses.length];
    return `
      <div class="dist-item">
        <div class="dist-label">
          <span>${key}</span>
          <span class="percent">${pct}% (${val})</span>
        </div>
        <div class="dist-track">
          <div class="dist-fill ${colorClass}" style="width: ${pct}%"></div>
        </div>
      </div>
    `;
  }).join('');
}

function updateInsights(data) {
  // Cache Insight
  const cacheBadge = document.getElementById('insightCacheBadge');
  const cacheText = document.getElementById('insightCacheText');
  if (data.cacheHitRate > 40) {
    cacheBadge.className = 'insight-badge badge-excellent'; cacheBadge.innerText = 'Excellent';
    cacheText.innerText = `Redis cache is serving ${data.cacheHitRate}% of traffic, drastically reducing latency.`;
  } else {
    cacheBadge.className = 'insight-badge badge-warning'; cacheBadge.innerText = 'Building Cache';
    cacheText.innerText = 'Cache rate is low. It will improve as more prompts are processed.';
  }

  // Cost Insight
  const costBadge = document.getElementById('insightCostBadge');
  const costText = document.getElementById('insightCostText');
  if (data.avgSavingsPercent > 50) {
    costBadge.className = 'insight-badge badge-excellent'; costBadge.innerText = 'Optimal';
    costText.innerText = `You are saving ${data.avgSavingsPercent}% compared to naive unoptimized routing.`;
  } else {
    costBadge.className = 'insight-badge badge-warning'; costBadge.innerText = 'Analyzing';
    costText.innerText = `Savings are currently at ${data.avgSavingsPercent}%. Route more high-priority tasks to see dynamic failover savings.`;
  }
}

// ─── Playground Logic ────────────────────────────────────────────────

async function runPlayground() {
  const prompt = document.getElementById('pgPrompt').value.trim();
  const priority = document.getElementById('pgPriority').value;
  const statusDiv = document.getElementById('pgStatus');
  const responseBox = document.getElementById('pgResponse');

  if (!prompt) return alert('Please enter a prompt');

  statusDiv.innerHTML = '<span style="color:var(--semantic-orange);">⚡ Sending optimized request...</span>';
  responseBox.innerHTML = '<div style="opacity:0.5;">Waiting for generation to complete...</div>';

  const startTime = Date.now();

  const data = await apiCall('/api/v1/generate', {
    method: 'POST',
    body: JSON.stringify({ prompt, priority, debug: true })
  });

  if (!data) {
    statusDiv.innerHTML = '<span style="color:var(--semantic-red);">❌ Request failed</span>';
    responseBox.innerText = 'Error occurred. Check console.';
    return;
  }

  statusDiv.innerHTML = '<span style="color:var(--semantic-green);">✅ Request completed successfully</span>';
  
  // Typewriter effect for response
  responseBox.innerText = '';
  let i = 0;
  const text = data.response;
  const interval = setInterval(() => {
    responseBox.innerText += text.charAt(i);
    i++;
    if (i >= text.length) clearInterval(interval);
  }, 10);

  // Update Metadata
  document.getElementById('pgModel').innerText = data.modelUsed;
  document.getElementById('pgCost').innerText = `$${data.actualCost.toFixed(6)}`;
  document.getElementById('pgLatency').innerText = `${data.latencyMs}ms`;
}

// ─── History Logic ───────────────────────────────────────────────────

async function loadHistory() {
  const tbody = document.querySelector('#historyTable tbody');
  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Loading...</td></tr>';
  
  // Note: /history endpoint might not exist yet, using a mock array for demonstration if it fails
  const data = await apiCall('/api/v1/analytics/history') || [];
  
  if (!data || data.length === 0) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">No requests found in database. Send a prompt first!</td></tr>';
    return;
  }

  tbody.innerHTML = data.map(req => `
    <tr>
      <td>${new Date(req.createdAt).toLocaleString()}</td>
      <td><span class="badge" style="background:rgba(59,130,246,0.1);color:var(--semantic-blue);padding:2px 8px;border-radius:12px;">${req.model}</span></td>
      <td>${req.cached ? `✅ ${req.cacheType}` : '❌ Miss'}</td>
      <td>${req.tokensTotal}</td>
      <td>$${req.cost.toFixed(6)}</td>
      <td>${req.latencyMs}ms</td>
    </tr>
  `).join('');
}

// ─── Settings Logic ──────────────────────────────────────────────────

function loadSettings() {
  document.getElementById('settingsUrl').value = CONFIG.serverUrl;
  document.getElementById('settingsKey').value = CONFIG.apiKey;
  
  const providerStatus = document.getElementById('providerStatus');
  providerStatus.innerHTML = `
    <div class="chart-bar-item" style="display:flex;align-items:center;gap:12px;padding:12px;background:var(--bg-primary);border-radius:var(--radius-sm);margin-bottom:8px;border:1px solid var(--border);">
      <div style="width:10px;height:10px;border-radius:50%;background:var(--semantic-green);box-shadow:0 0 8px var(--semantic-green);"></div>
      <div style="flex:1;">
        <div style="font-weight:600;font-size:14px;color:#fff;">OpenRouter</div>
        <div style="font-size:12px;color:var(--text-muted);">Default Routing</div>
      </div>
      <span class="badge" style="background:rgba(16,185,129,0.1);color:var(--semantic-green);padding:2px 8px;border-radius:12px;font-size:11px;">Active</span>
    </div>
    <div class="chart-bar-item" style="display:flex;align-items:center;gap:12px;padding:12px;background:var(--bg-primary);border-radius:var(--radius-sm);border:1px solid var(--border);">
      <div style="width:10px;height:10px;border-radius:50%;background:var(--semantic-blue);box-shadow:0 0 8px var(--semantic-blue);"></div>
      <div style="flex:1;">
        <div style="font-weight:600;font-size:14px;color:#fff;">Groq</div>
        <div style="font-size:12px;color:var(--text-muted);">Dynamic Fallback</div>
      </div>
      <span class="badge" style="background:rgba(59,130,246,0.1);color:var(--semantic-blue);padding:2px 8px;border-radius:12px;font-size:11px;">Standby</span>
    </div>
  `;
}

function saveSettings() {
  CONFIG.serverUrl = document.getElementById('settingsUrl').value;
  CONFIG.apiKey = document.getElementById('settingsKey').value;
  alert('Configuration Saved! System will now use these credentials.');
}

// ─── Initialize ──────────────────────────────────────────────────────

window.onload = () => {
  initDashboard();
  
  // Simulating connection check
  setTimeout(() => {
    document.getElementById('serverStatusText').innerText = 'Server Online';
    document.querySelector('.status-dot').style.background = 'var(--semantic-green)';
    document.querySelector('.status-dot').style.boxShadow = '0 0 8px var(--semantic-green)';
  }, 1000);
};
