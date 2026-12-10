/* ==========================================================================
   LLM Cost Optimizer — Core Application Shell, Overview, Playground & Explorer
   ========================================================================== */

const APP_STATE = {
  serverUrl: localStorage.getItem('llmopt_serverUrl') || window.location.origin,
  apiKey: localStorage.getItem('llmopt_apiKey') || '',
  currentPage: 'overview',
  dateDays: '30',
  startDate: '',
  endDate: '',
  explorer: {
    page: 1,
    sortBy: 'createdAt',
    sortOrder: 'desc',
  },
  playgroundHistory: [],
  charts: {},
  routingModels: [],
  account: null,
};

const PAGE_META = {
  overview: {
    section: 'Workspace',
    title: 'Overview',
    desc: 'Control plane for AI infrastructure spending, caching, and routing telemetry.',
  },
  playground: {
    section: 'Workspace',
    title: 'Playground',
    desc: 'Interactive prompt execution with live routing explainability and token accounting.',
  },
  explorer: {
    section: 'Observability',
    title: 'Request Explorer',
    desc: 'Filter, inspect, and audit every individual LLM request and routing trace.',
  },
  analytics: {
    section: 'Observability',
    title: 'Analytics',
    desc: 'Time-series spend, token usage, provider economics, and error telemetry.',
  },
  routing: {
    section: 'Optimization',
    title: 'Model Routing',
    desc: 'Configure routing strategies, capability constraints, and circuit breakers.',
  },
  cache: {
    section: 'Optimization',
    title: 'Cache Management',
    desc: 'Inspect and control exact Redis caching and user-isolated semantic caching.',
  },
  optimizer: {
    section: 'Optimization',
    title: 'Prompt Optimizer',
    desc: 'Preview multi-stage prompt compression while preserving code and constraints.',
  },
  providers: {
    section: 'Infrastructure',
    title: 'Providers',
    desc: 'Monitor provider connectivity, operational status, latency, and enable toggles.',
  },
  keys: {
    section: 'Infrastructure',
    title: 'API Keys',
    desc: 'Issue, scope, and revoke SHA-256 hashed client API keys.',
  },
  budgets: {
    section: 'Cost Management',
    title: 'Budgets',
    desc: 'Configure spending limits, alert thresholds, and hard backend enforcement.',
  },
  reports: {
    section: 'Cost Management',
    title: 'Usage Reports',
    desc: 'Generate and export CSV financial and request audit ledgers.',
  },
  settings: {
    section: 'System',
    title: 'Settings',
    desc: 'Manage gateway endpoint, active API key, and session identity.',
  },
  docs: {
    section: 'System',
    title: 'Documentation',
    desc: 'Architecture, API specification, caching mechanics, and deployment reference.',
  },
};

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fmtUsd(val, decimals = 4) {
  return `$${Number(val ?? 0).toFixed(decimals)}`;
}

function fmtDateTime(iso) {
  if (!iso) return '-';
  return new Date(iso).toLocaleString();
}

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function showAuthBanner(show, message) {
  const banner = document.getElementById('globalAuthBanner');
  const msgEl = document.getElementById('globalAuthMessage');
  if (!banner) return;
  banner.style.display = show ? 'flex' : 'none';
  if (message && msgEl) msgEl.textContent = message;
}

async function apiRequest(path, options = {}) {
  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(APP_STATE.apiKey ? { 'x-api-key': APP_STATE.apiKey } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${APP_STATE.serverUrl}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 401) {
    showAuthBanner(
      true,
      'Authentication required (401). Enter an API key from `npm run db:seed` or API Keys in Settings.',
    );
  } else if (res.ok) {
    showAuthBanner(false);
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json')
    ? await res.json()
    : await res.text();

  if (!res.ok) {
    const err = new Error((data && data.message) || `Request failed (${res.status})`);
    err.status = res.status;
    err.payload = data;
    throw err;
  }

  return data;
}

function buildDateQueryParams(extra = {}) {
  const params = new URLSearchParams();
  if (APP_STATE.dateDays === 'custom' && APP_STATE.startDate && APP_STATE.endDate) {
    params.set('startDate', new Date(`${APP_STATE.startDate}T00:00:00Z`).toISOString());
    params.set('endDate', new Date(`${APP_STATE.endDate}T23:59:59Z`).toISOString());
  } else {
    params.set('days', APP_STATE.dateDays === 'custom' ? '30' : APP_STATE.dateDays);
  }
  for (const [k, v] of Object.entries(extra)) {
    if (v !== undefined && v !== null && v !== '') params.set(k, String(v));
  }
  return params.toString();
}

function destroyChart(id) {
  if (APP_STATE.charts[id]) {
    APP_STATE.charts[id].destroy();
    delete APP_STATE.charts[id];
  }
}

function monochromeChartOptions(extra = {}) {
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: {
        labels: {
          color: '#A1A1AA',
          font: { family: 'Inter, sans-serif', size: 11 },
          boxWidth: 10,
        },
      },
      tooltip: {
        backgroundColor: '#1C1C1C',
        borderColor: '#303030',
        borderWidth: 1,
        titleColor: '#FFFFFF',
        bodyColor: '#A1A1AA',
      },
      ...(extra.plugins || {}),
    },
    scales: {
      x: {
        grid: { color: 'rgba(38, 38, 38, 0.5)' },
        ticks: { color: '#71717A', font: { family: 'IBM Plex Mono, monospace', size: 10 } },
      },
      y: {
        beginAtZero: true,
        grid: { color: 'rgba(38, 38, 38, 0.5)' },
        ticks: { color: '#71717A', font: { family: 'IBM Plex Mono, monospace', size: 10 } },
      },
      ...(extra.scales || {}),
    },
  };
}

// ── Navigation & Shell ────────────────────────────────────────────────────

function navigateTo(pageId) {
  if (!PAGE_META[pageId]) return;
  APP_STATE.currentPage = pageId;

  document.querySelectorAll('.page-section').forEach((sec) => {
    sec.classList.toggle('active', sec.id === `page-${pageId}`);
  });
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.page === pageId);
  });

  const meta = PAGE_META[pageId];
  document.getElementById('breadcrumbSection').textContent = meta.section;
  document.getElementById('breadcrumbPage').textContent = meta.title;
  document.getElementById('headerTitle').textContent = meta.title;
  document.getElementById('headerDescription').textContent = meta.desc;

  // Close mobile drawer after navigation
  document.getElementById('sidebar').classList.remove('mobile-open');

  loadActivePage();
}

function loadActivePage() {
  switch (APP_STATE.currentPage) {
    case 'overview':
      void loadOverview();
      break;
    case 'playground':
      void loadPlaygroundModels();
      break;
    case 'explorer':
      void loadExplorer();
      break;
    case 'analytics':
      void window.Modules.loadAnalytics();
      break;
    case 'routing':
      void window.Modules.loadRouting();
      break;
    case 'cache':
      void window.Modules.loadCache();
      break;
    case 'optimizer':
      window.Modules.initPromptOptimizer();
      break;
    case 'providers':
      void window.Modules.loadProviders();
      break;
    case 'keys':
      void window.Modules.loadKeys();
      break;
    case 'budgets':
      void window.Modules.loadBudgets();
      break;
    case 'reports':
      void window.Modules.loadReports();
      break;
    case 'settings':
      void window.Modules.loadSettings();
      break;
    case 'docs':
      window.Modules.renderDocs();
      break;
  }
}

async function refreshSystemHealth() {
  const dot = document.getElementById('sidebarStatusDot');
  const txt = document.getElementById('sidebarStatusText');
  const container = document.getElementById('ovSystemHealth');
  const checkedAt = new Date().toLocaleTimeString();

  try {
    const res = await fetch(`${APP_STATE.serverUrl}/health`);
    const health = await res.json();
    const ok = res.ok && health.status === 'ok';

    dot.className = `status-indicator ${ok ? 'online' : 'degraded'}`;
    txt.textContent = ok ? 'All systems nominal' : 'System degraded';

    if (container) {
      const s = health.services || {};
      container.innerHTML = `
        <div class="bar-meta"><span>API Service</span><span class="badge badge-solid">${escapeHtml(s.api || 'operational')}</span></div>
        <div class="bar-meta"><span>PostgreSQL</span><span class="badge">${escapeHtml(s.postgres || 'unknown')}</span></div>
        <div class="bar-meta"><span>Redis Cache</span><span class="badge">${escapeHtml(s.redis || 'unknown')}</span></div>
        <div class="bar-meta"><span>Configured Providers</span><span class="badge">${escapeHtml(s.providersConfigured ?? 0)} active</span></div>
        <div class="bar-meta" style="color:var(--text-muted);"><span>Last Check</span><span class="mono">${escapeHtml(checkedAt)}</span></div>
      `;
    }
  } catch {
    dot.className = 'status-indicator';
    txt.textContent = 'Gateway offline';
    if (container) {
      container.innerHTML = `<div class="empty-state" style="padding:14px;"><h4>Gateway unreachable</h4><p>Check Server URL in Settings.</p></div>`;
    }
  }
}

async function loadAccountSummary() {
  if (!APP_STATE.apiKey) {
    showAuthBanner(true, 'No API key configured. Open Settings to enter your x-api-key.');
    document.getElementById('accountEmail').textContent = 'Not connected';
    document.getElementById('accountRole').textContent = 'unauthenticated';
    return;
  }

  try {
    const data = await apiRequest('/api/v1/account');
    APP_STATE.account = data;
    const email = data.user?.email || data.user?.id || 'Authenticated User';
    document.getElementById('accountEmail').textContent = email;
    document.getElementById('accountRole').textContent = data.user?.role || 'developer';
    document.getElementById('accountAvatar').textContent = email.slice(0, 1).toUpperCase();
  } catch {
    document.getElementById('accountEmail').textContent = 'Auth error';
    document.getElementById('accountRole').textContent = 'check key';
  }
}

// ── 1. OVERVIEW ───────────────────────────────────────────────────────────

function formatDelta(pct, suffix = '%') {
  const n = Number(pct ?? 0);
  const sign = n > 0 ? '+' : '';
  return `${sign}${n}${suffix}`;
}

async function loadOverview() {
  void refreshSystemHealth();
  if (!APP_STATE.apiKey) return;

  try {
    const query = buildDateQueryParams();
    const [analytics, recent] = await Promise.all([
      apiRequest(`/api/v1/analytics?${query}`),
      apiRequest('/api/v1/requests?limit=8&sortBy=createdAt&sortOrder=desc'),
    ]);

    const cmp = analytics.periodComparison || {};
    document.getElementById('ovSpend').textContent = fmtUsd(analytics.totalCost, 4);
    document.getElementById('ovSpendDelta').textContent = formatDelta(cmp.costChangePct);
    document.getElementById('ovSavings').textContent = fmtUsd(analytics.totalSavings, 4);
    document.getElementById('ovSavingsDelta').textContent = formatDelta(cmp.savingsChangePct);
    document.getElementById('ovRequests').textContent = Number(analytics.totalRequests ?? 0).toLocaleString();
    document.getElementById('ovRequestsDelta').textContent = formatDelta(cmp.requestsChangePct);
    document.getElementById('ovCacheRate').textContent = `${Number(analytics.cacheHitRate ?? 0).toFixed(1)}%`;
    document.getElementById('ovCacheDelta').textContent = formatDelta(cmp.cacheHitRateChangePct, 'pp');
    document.getElementById('ovTokens').textContent = Number(analytics.totalTokensUsed ?? 0).toLocaleString();
    document.getElementById('ovTokensDelta').textContent = formatDelta(cmp.tokensChangePct);
    document.getElementById('ovLatency').textContent = `${analytics.avgLatencyMs ?? 0} ms`;
    document.getElementById('ovLatencyDelta').textContent = formatDelta(cmp.latencyChangePct);

    renderOverviewCostChart(analytics.dailyVolume || []);
    renderSavingsBreakdown(analytics.savingsBreakdown || {}, analytics.totalSavings || 0);
    renderOverviewProviders(analytics.providerPerformance || []);
    renderOverviewModels(analytics.modelPerformance || []);
    renderOverviewRecent(recent.items || []);
  } catch (err) {
    console.error('Overview load error:', err);
  }
}

function renderOverviewCostChart(dailyVolume) {
  const emptyEl = document.getElementById('ovCostEmpty');
  const canvas = document.getElementById('ovCostChart');
  destroyChart('ovCostChart');

  if (!dailyVolume.length) {
    emptyEl.style.display = 'block';
    canvas.parentElement.style.display = 'none';
    return;
  }

  emptyEl.style.display = 'none';
  canvas.parentElement.style.display = 'block';

  APP_STATE.charts.ovCostChart = new Chart(canvas, {
    type: 'line',
    data: {
      labels: dailyVolume.map((d) => d.date),
      datasets: [
        {
          label: 'Actual Spend ($)',
          data: dailyVolume.map((d) => d.cost),
          borderColor: '#FFFFFF',
          backgroundColor: 'rgba(255,255,255,0.08)',
          borderWidth: 2,
          tension: 0.25,
          fill: true,
        },
        {
          label: 'Naive Baseline ($)',
          data: dailyVolume.map((d) => d.naiveCost),
          borderColor: '#71717A',
          borderDash: [5, 5],
          borderWidth: 1.5,
          tension: 0.25,
          fill: false,
        },
        {
          label: 'Net Savings ($)',
          data: dailyVolume.map((d) => d.savings),
          borderColor: '#A1A1AA',
          borderWidth: 1.5,
          tension: 0.25,
          fill: false,
        },
      ],
    },
    options: monochromeChartOptions(),
  });
}

function renderSavingsBreakdown(sb, total) {
  const el = document.getElementById('ovSavingsBreakdown');
  const rows = [
    { label: 'Exact Cache (Redis)', value: sb.exactCache || 0 },
    { label: 'Semantic Cache', value: sb.semanticCache || 0 },
    { label: 'Model Routing', value: sb.routing || 0 },
    { label: 'Prompt Optimization', value: sb.promptOptimization || 0 },
  ];
  const denom = Math.max(total, 0.000001);

  el.innerHTML = rows
    .map((r) => {
      const pct = total > 0 ? ((r.value / denom) * 100).toFixed(1) : '0.0';
      return `
        <div class="bar-row">
          <div class="bar-meta">
            <span>${escapeHtml(r.label)}</span>
            <span class="mono">${fmtUsd(r.value, 5)} (${pct}%)</span>
          </div>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        </div>
      `;
    })
    .join('');
}

function renderOverviewProviders(providers) {
  const tbody = document.getElementById('ovProviderTable');
  if (!providers.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">No provider telemetry yet.</td></tr>';
    return;
  }
  tbody.innerHTML = providers
    .map(
      (p) => `
      <tr>
        <td><span class="badge">${escapeHtml(p.provider)}</span></td>
        <td class="mono">${p.requests}</td>
        <td class="mono">${Number(p.tokens).toLocaleString()}</td>
        <td class="mono">${fmtUsd(p.cost, 5)}</td>
        <td class="mono">${p.avgLatencyMs} ms</td>
        <td class="mono">${p.successRate}%</td>
      </tr>
    `,
    )
    .join('');
}

function renderOverviewModels(models) {
  const tbody = document.getElementById('ovModelTable');
  if (!models.length) {
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">No model usage yet.</td></tr>';
    return;
  }
  tbody.innerHTML = models
    .map(
      (m) => `
      <tr>
        <td class="mono">${escapeHtml(m.model)}</td>
        <td class="mono">${m.requests}</td>
        <td class="mono">${m.tokensInput.toLocaleString()} / ${m.tokensOutput.toLocaleString()}</td>
        <td class="mono">${m.avgLatencyMs} ms</td>
        <td class="mono">${fmtUsd(m.totalCost, 5)}</td>
        <td class="mono">${fmtUsd(m.costPerRequest, 6)}</td>
      </tr>
    `,
    )
    .join('');
}

function renderOverviewRecent(items) {
  const tbody = document.getElementById('ovRecentTable');
  if (!items.length) {
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:var(--text-muted);">No requests logged yet.</td></tr>';
    return;
  }
  tbody.innerHTML = items
    .map(
      (r) => `
      <tr class="clickable" data-request-id="${escapeHtml(r.id)}">
        <td class="mono">${escapeHtml(r.id.slice(0, 10))}...</td>
        <td>${escapeHtml(fmtDateTime(r.createdAt))}</td>
        <td class="mono">${escapeHtml(r.model)}</td>
        <td><span class="badge">${escapeHtml(r.provider)}</span></td>
        <td class="mono">${r.tokensTotal}</td>
        <td class="mono">${fmtUsd(r.cost, 6)}</td>
        <td class="mono">${r.latencyMs} ms</td>
        <td><span class="badge ${r.cached ? 'badge-solid' : 'badge-muted'}">${r.cached ? escapeHtml(r.cacheType || 'hit') : 'miss'}</span></td>
        <td><span class="badge">${escapeHtml(r.status)}</span></td>
      </tr>
    `,
    )
    .join('');
}

// ── 2. PLAYGROUND ─────────────────────────────────────────────────────────

async function loadPlaygroundModels() {
  if (!APP_STATE.apiKey || APP_STATE.routingModels.length > 0) return;
  try {
    const data = await apiRequest('/api/v1/routing/config');
    APP_STATE.routingModels = data.models || [];
    const sel = document.getElementById('pgModel');
    const existing = '<option value="">Auto-Select by Strategy</option>';
    sel.innerHTML =
      existing +
      APP_STATE.routingModels
        .map(
          (m) =>
            `<option value="${escapeHtml(m.model)}">${escapeHtml(m.model)} (${escapeHtml(m.provider)} • ${escapeHtml(m.tier)})</option>`,
        )
        .join('');
  } catch {
    // non-fatal
  }
}

async function sendPlaygroundRequest() {
  const prompt = document.getElementById('pgUserPrompt').value.trim();
  if (!prompt) {
    document.getElementById('pgStatusMsg').textContent = 'Enter a user prompt first.';
    return;
  }

  const sendBtn = document.getElementById('pgSendBtn');
  const statusEl = document.getElementById('pgStatusMsg');
  const respBox = document.getElementById('pgResponseBox');

  sendBtn.disabled = true;
  statusEl.textContent = 'Routing and executing request...';
  respBox.textContent = 'Waiting for live backend response...';

  try {
    const payload = {
      prompt,
      systemPrompt: document.getElementById('pgSystemPrompt').value.trim() || undefined,
      provider: document.getElementById('pgProvider').value || undefined,
      model: document.getElementById('pgModel').value || undefined,
      routingStrategy: document.getElementById('pgStrategy').value,
      temperature: Number(document.getElementById('pgTemperature').value),
      maxTokens: Number(document.getElementById('pgMaxTokens').value) || 1024,
      optimizePrompt: document.getElementById('pgOptimizeToggle').checked,
      bypassCache: document.getElementById('pgBypassCache').checked,
      priority: 'medium',
      debug: true,
    };

    const data = await apiRequest('/api/v1/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    respBox.textContent = data.response || '';
    document.getElementById('pgOutProvider').textContent = data.provider || '-';
    document.getElementById('pgOutModel').textContent = data.modelUsed || '-';
    document.getElementById('pgOutCache').textContent = data.cached
      ? `HIT (${data.cacheType || 'exact'})`
      : 'MISS';
    document.getElementById('pgOutTokens').textContent = `${data.tokensInput ?? 0} / ${data.tokensOutput ?? 0} / ${data.tokensUsed ?? 0}`;
    document.getElementById('pgOutCost').textContent = `${fmtUsd(data.actualCost, 6)} (est ${fmtUsd(data.estimatedCost, 6)})`;
    document.getElementById('pgOutLatency').textContent = `${data.latencyMs ?? 0} ms / saved ${fmtUsd(data.savings, 6)}`;

    const rd = data.routingDecision;
    document.getElementById('pgRoutingExplain').textContent = rd
      ? `${rd.explanation}${rd.fallbackUsed ? ` [Failover active: ${rd.fallbackReason || 'upstream fallback'}]` : ''}`
      : 'No routing trace returned.';

    const dbg = data.debug;
    document.getElementById('pgOptimizationSummary').textContent = dbg?.promptStats
      ? `Prompt optimization: ${dbg.promptStats.originalTokens} -> ${dbg.promptStats.optimizedTokens} est tokens (${dbg.promptStats.tokenReduction} reduced, ${dbg.optimizationSteps.length} stage changes).`
      : '';

    APP_STATE.playgroundHistory.unshift({
      time: new Date().toLocaleTimeString(),
      model: data.modelUsed,
      provider: data.provider,
      cost: data.actualCost,
      cached: data.cached,
      prompt: prompt.slice(0, 60),
    });
    renderPlaygroundHistory();
    statusEl.textContent = 'Completed.';
  } catch (err) {
    respBox.textContent = err.message || 'Execution failed.';
    statusEl.textContent = `Error: ${err.message}`;
  } finally {
    sendBtn.disabled = false;
  }
}

function renderPlaygroundHistory() {
  const el = document.getElementById('pgSessionHistory');
  if (!APP_STATE.playgroundHistory.length) {
    el.textContent = 'No requests sent in this session.';
    return;
  }
  el.innerHTML = APP_STATE.playgroundHistory
    .slice(0, 6)
    .map(
      (h) => `
      <div style="display:flex;justify-content:space-between;padding:5px 0;border-bottom:1px solid var(--border-primary);">
        <span>${escapeHtml(h.time)} — ${escapeHtml(h.prompt)}</span>
        <span class="mono">${escapeHtml(h.model)} • ${fmtUsd(h.cost, 6)}</span>
      </div>
    `,
    )
    .join('');
}

// ── 3. REQUEST EXPLORER & DETAIL MODAL ────────────────────────────────────

function getExplorerQueryString() {
  const params = new URLSearchParams();
  params.set('page', String(APP_STATE.explorer.page));
  params.set('limit', '20');
  params.set('sortBy', APP_STATE.explorer.sortBy);
  params.set('sortOrder', APP_STATE.explorer.sortOrder);

  const search = document.getElementById('expSearch').value.trim();
  const provider = document.getElementById('expProvider').value;
  const status = document.getElementById('expStatus').value;
  const cacheFilter = document.getElementById('expCacheFilter').value;
  const minCost = document.getElementById('expMinCost').value;
  const maxCost = document.getElementById('expMaxCost').value;

  if (search) params.set('search', search);
  if (provider) params.set('provider', provider);
  if (status) params.set('status', status);
  if (cacheFilter === 'hit') params.set('cached', 'true');
  if (cacheFilter === 'miss') params.set('cached', 'false');
  if (cacheFilter === 'exact' || cacheFilter === 'semantic') params.set('cacheType', cacheFilter);
  if (minCost) params.set('minCost', minCost);
  if (maxCost) params.set('maxCost', maxCost);
  if (APP_STATE.dateDays === 'custom' && APP_STATE.startDate && APP_STATE.endDate) {
    params.set('startDate', new Date(`${APP_STATE.startDate}T00:00:00Z`).toISOString());
    params.set('endDate', new Date(`${APP_STATE.endDate}T23:59:59Z`).toISOString());
  }

  return params.toString();
}

async function loadExplorer() {
  if (!APP_STATE.apiKey) return;
  const tbody = document.getElementById('expTableBody');
  tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;">Loading requests...</td></tr>';

  try {
    const data = await apiRequest(`/api/v1/requests?${getExplorerQueryString()}`);
    const items = data.items || [];

    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="9" style="text-align:center;color:var(--text-muted);">No matching requests found.</td></tr>';
    } else {
      tbody.innerHTML = items
        .map(
          (r) => `
          <tr class="clickable" data-request-id="${escapeHtml(r.id)}">
            <td class="mono">${escapeHtml(r.id.slice(0, 12))}...</td>
            <td>${escapeHtml(fmtDateTime(r.createdAt))}</td>
            <td><span class="badge">${escapeHtml(r.provider)}</span></td>
            <td class="mono">${escapeHtml(r.model)}</td>
            <td class="mono">${r.tokensInput} / ${r.tokensOutput}</td>
            <td class="mono">${fmtUsd(r.cost, 6)}</td>
            <td class="mono">${r.latencyMs} ms</td>
            <td><span class="badge ${r.cached ? 'badge-solid' : 'badge-muted'}">${r.cached ? escapeHtml(r.cacheType || 'hit') : 'miss'}</span></td>
            <td><span class="badge">${escapeHtml(r.status)}</span></td>
          </tr>
        `,
        )
        .join('');
    }

    document.getElementById('expPageInfo').textContent = `Page ${data.page} of ${data.totalPages} (${data.total} total requests)`;
    document.getElementById('expPrevBtn').disabled = data.page <= 1;
    document.getElementById('expNextBtn').disabled = data.page >= data.totalPages;
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;">${escapeHtml(err.message)}</td></tr>`;
  }
}

async function openRequestDetail(id) {
  const modal = document.getElementById('requestDetailModal');
  const body = document.getElementById('rdBody');
  document.getElementById('rdSubtitle').textContent = id;
  body.innerHTML = '<div style="padding:20px;text-align:center;color:var(--text-muted);">Loading trace...</div>';
  modal.classList.add('open');

  try {
    const r = await apiRequest(`/api/v1/requests/${encodeURIComponent(id)}`);
    const rd = r.routingDecision || {};

    body.innerHTML = `
      <div class="kv-grid" style="margin-bottom:16px;">
        <div class="kv-box"><div class="kv-label">Timestamp</div><div class="kv-val">${escapeHtml(fmtDateTime(r.createdAt))}</div></div>
        <div class="kv-box"><div class="kv-label">User / Key</div><div class="kv-val">${escapeHtml(r.user?.email || r.userId)} ${r.apiKey ? `(${escapeHtml(r.apiKey.keyPrefix)})` : ''}</div></div>
        <div class="kv-box"><div class="kv-label">Status</div><div class="kv-val">${escapeHtml(r.status)}</div></div>
        <div class="kv-box"><div class="kv-label">Requested Model</div><div class="kv-val">${escapeHtml(r.requestedModel || 'Auto')}</div></div>
        <div class="kv-box"><div class="kv-label">Selected Model</div><div class="kv-val">${escapeHtml(r.model)}</div></div>
        <div class="kv-box"><div class="kv-label">Provider</div><div class="kv-val">${escapeHtml(r.provider)}</div></div>
      </div>

      <div class="kv-grid" style="margin-bottom:16px;">
        <div class="kv-box"><div class="kv-label">Tokens (In / Out / Total)</div><div class="kv-val">${r.tokensInput} / ${r.tokensOutput} / ${r.tokensTotal}</div></div>
        <div class="kv-box"><div class="kv-label">Cost (In / Out / Total)</div><div class="kv-val">${fmtUsd(r.inputCost, 6)} / ${fmtUsd(r.outputCost, 6)} / ${fmtUsd(r.cost, 6)}</div></div>
        <div class="kv-box"><div class="kv-label">Pricing Version</div><div class="kv-val">${escapeHtml(r.pricingVersion || '2025-04')}</div></div>
        <div class="kv-box"><div class="kv-label">Cache Decision</div><div class="kv-val">${r.cached ? `HIT (${escapeHtml(r.cacheType)})` : 'MISS'} ${r.similarityScore ? `(${Number(r.similarityScore).toFixed(3)})` : ''}</div></div>
        <div class="kv-box"><div class="kv-label">Estimated Savings</div><div class="kv-val">${fmtUsd(r.savings, 6)} (${escapeHtml(r.savingsSource || 'none')})</div></div>
        <div class="kv-box"><div class="kv-label">Execution & Retries</div><div class="kv-val">${r.latencyMs}ms (prov: ${r.providerLatencyMs ?? '-'}ms) • retries: ${r.retryCount ?? 0} • fallback: ${r.fallbackUsed ? 'yes' : 'no'}</div></div>
      </div>

      <div class="card-elevated" style="margin-bottom:14px;">
        <div class="kv-label">Routing Explanation (${escapeHtml(r.routingStrategy || 'balanced')})</div>
        <div style="font-size:13px;color:var(--text-primary);margin-top:4px;">${escapeHtml(rd.explanation || 'No routing trace stored for this entry.')}</div>
      </div>

      ${r.errorMessage ? `<div class="banner-notice"><span>Error: ${escapeHtml(r.errorMessage)}</span></div>` : ''}

      <div class="field-group">
        <div class="kv-label">Original Prompt</div>
        <pre class="code-block">${escapeHtml(r.prompt)}</pre>
      </div>
      <div class="field-group">
        <div class="kv-label">Optimized Prompt</div>
        <pre class="code-block">${escapeHtml(r.optimizedPrompt)}</pre>
      </div>
    `;
  } catch (err) {
    body.innerHTML = `<div class="empty-state"><h4>Failed to load request</h4><p>${escapeHtml(err.message)}</p></div>`;
  }
}

async function downloadAuthorizedCsv(endpoint, filename) {
  const res = await fetch(`${APP_STATE.serverUrl}${endpoint}`, {
    headers: { 'x-api-key': APP_STATE.apiKey },
  });
  if (!res.ok) throw new Error('Export failed');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

window.AppCore = {
  APP_STATE,
  escapeHtml,
  fmtUsd,
  fmtDateTime,
  apiRequest,
  buildDateQueryParams,
  destroyChart,
  monochromeChartOptions,
  navigateTo,
  refreshSystemHealth,
  loadAccountSummary,
  refreshIcons,
  downloadAuthorizedCsv,
  openRequestDetail,
};

// ── Bootstrap Event Wiring ────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  const sidebar = document.getElementById('sidebar');
  if (localStorage.getItem('llmopt_sidebarCollapsed') === 'true') {
    sidebar.classList.add('collapsed');
  }

  document.getElementById('sidebarToggleBtn').addEventListener('click', () => {
    sidebar.classList.toggle('collapsed');
    localStorage.setItem('llmopt_sidebarCollapsed', String(sidebar.classList.contains('collapsed')));
  });

  document.getElementById('mobileMenuBtn').addEventListener('click', () => {
    sidebar.classList.toggle('mobile-open');
  });

  document.querySelectorAll('.nav-item[data-page], #accountMenuBtn[data-page]').forEach((btn) => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.page));
  });

  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => navigateTo(btn.dataset.jump));
  });

  const dateSelect = document.getElementById('globalDateRange');
  const startInput = document.getElementById('globalStartDate');
  const endInput = document.getElementById('globalEndDate');

  dateSelect.addEventListener('change', () => {
    APP_STATE.dateDays = dateSelect.value;
    const isCustom = dateSelect.value === 'custom';
    startInput.style.display = isCustom ? 'inline-block' : 'none';
    endInput.style.display = isCustom ? 'inline-block' : 'none';
    if (!isCustom) loadActivePage();
  });

  [startInput, endInput].forEach((inp) => {
    inp.addEventListener('change', () => {
      APP_STATE.startDate = startInput.value;
      APP_STATE.endDate = endInput.value;
      if (APP_STATE.startDate && APP_STATE.endDate) loadActivePage();
    });
  });

  document.getElementById('globalRefreshBtn').addEventListener('click', () => {
    void refreshSystemHealth();
    loadActivePage();
  });

  // Playground listeners
  document.getElementById('pgTemperature').addEventListener('input', (e) => {
    document.getElementById('pgTempVal').textContent = e.target.value;
  });
  document.getElementById('pgSendBtn').addEventListener('click', () => void sendPlaygroundRequest());
  document.getElementById('pgClearBtn').addEventListener('click', () => {
    document.getElementById('pgSystemPrompt').value = '';
    document.getElementById('pgUserPrompt').value = '';
    document.getElementById('pgResponseBox').textContent = 'Cleared.';
  });
  document.getElementById('pgCopyPromptBtn').addEventListener('click', () => {
    void navigator.clipboard.writeText(document.getElementById('pgUserPrompt').value);
  });
  document.getElementById('pgCopyResponseBtn').addEventListener('click', () => {
    void navigator.clipboard.writeText(document.getElementById('pgResponseBox').textContent);
  });

  // Explorer listeners
  document.getElementById('expApplyBtn').addEventListener('click', () => {
    APP_STATE.explorer.page = 1;
    void loadExplorer();
  });
  document.getElementById('expClearBtn').addEventListener('click', () => {
    ['expSearch', 'expProvider', 'expStatus', 'expCacheFilter', 'expMinCost', 'expMaxCost'].forEach(
      (id) => (document.getElementById(id).value = ''),
    );
    APP_STATE.explorer.page = 1;
    void loadExplorer();
  });
  document.getElementById('expPrevBtn').addEventListener('click', () => {
    if (APP_STATE.explorer.page > 1) {
      APP_STATE.explorer.page--;
      void loadExplorer();
    }
  });
  document.getElementById('expNextBtn').addEventListener('click', () => {
    APP_STATE.explorer.page++;
    void loadExplorer();
  });
  document.getElementById('expExportBtn').addEventListener('click', () => {
    void downloadAuthorizedCsv(`/api/v1/requests/export?${getExplorerQueryString()}`, 'llm-requests.csv');
  });
  document.querySelectorAll('#page-explorer th.sortable').forEach((th) => {
    th.addEventListener('click', () => {
      const col = th.dataset.sort;
      if (APP_STATE.explorer.sortBy === col) {
        APP_STATE.explorer.sortOrder = APP_STATE.explorer.sortOrder === 'desc' ? 'asc' : 'desc';
      } else {
        APP_STATE.explorer.sortBy = col;
        APP_STATE.explorer.sortOrder = 'desc';
      }
      void loadExplorer();
    });
  });

  // Delegate request row click -> Request Detail Modal
  document.addEventListener('click', (e) => {
    const row = e.target.closest('tr[data-request-id]');
    if (row) {
      void openRequestDetail(row.dataset.requestId);
    }
  });

  document.getElementById('rdCloseBtn').addEventListener('click', () => {
    document.getElementById('requestDetailModal').classList.remove('open');
  });
  document.getElementById('nkCloseBtn').addEventListener('click', () => {
    document.getElementById('newKeyModal').classList.remove('open');
  });
  document.getElementById('nkCopyBtn').addEventListener('click', () => {
    const raw = document.getElementById('nkRawKeyValue').textContent;
    void navigator.clipboard.writeText(raw);
    document.getElementById('nkCopyBtn').textContent = 'Copied to Clipboard';
  });

  refreshIcons();
  void refreshSystemHealth();
  void loadAccountSummary();

  const initialHash = window.location.hash.replace(/^#/, '');
  if (initialHash && PAGE_META[initialHash]) {
    navigateTo(initialHash);
  } else {
    void loadOverview();
  }
});
