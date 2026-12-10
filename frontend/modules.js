/* ==========================================================================
   LLM Cost Optimizer — Platform Modules
   Analytics, Routing, Cache, Prompt Optimizer, Providers, Keys, Budgets,
   Reports, Settings, and Documentation
   ========================================================================== */

(function () {
  const {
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
  } = window.AppCore;

  // ── 4. ANALYTICS ────────────────────────────────────────────────────────

  async function loadAnalytics() {
    if (!APP_STATE.apiKey) return;
    const provider = document.getElementById('anProviderFilter').value;
    const model = document.getElementById('anModelFilter').value.trim();
    const qs = buildDateQueryParams({ provider, model });

    const data = await apiRequest(`/api/v1/analytics?${qs}`);

    document.getElementById('anSpend').textContent = fmtUsd(data.totalCost, 4);
    document.getElementById('anNaive').textContent = fmtUsd(data.naiveTotalCost, 4);
    document.getElementById('anSavings').textContent = fmtUsd(data.totalSavings, 4);
    document.getElementById('anSavingsPct').textContent = `${data.avgSavingsPercent ?? 0}%`;
    document.getElementById('anErrorRate').textContent = `${data.errorRate ?? 0}%`;
    document.getElementById('anErrors').textContent = String(data.errorCount ?? 0);
    document.getElementById('anLatency').textContent = `${data.avgLatencyMs ?? 0} ms`;
    document.getElementById('anRequests').textContent = String(data.totalRequests ?? 0);

    const daily = data.dailyVolume || [];

    destroyChart('anSpendChart');
    APP_STATE.charts.anSpendChart = new Chart(document.getElementById('anSpendChart'), {
      type: 'line',
      data: {
        labels: daily.map((d) => d.date),
        datasets: [
          { label: 'Actual Spend ($)', data: daily.map((d) => d.cost), borderColor: '#FFFFFF', borderWidth: 2, tension: 0.25 },
          { label: 'Savings ($)', data: daily.map((d) => d.savings), borderColor: '#71717A', borderDash: [4, 4], borderWidth: 1.5, tension: 0.25 },
        ],
      },
      options: monochromeChartOptions(),
    });

    destroyChart('anTokensChart');
    APP_STATE.charts.anTokensChart = new Chart(document.getElementById('anTokensChart'), {
      type: 'bar',
      data: {
        labels: daily.map((d) => d.date),
        datasets: [
          { label: 'Tokens', data: daily.map((d) => d.tokens), backgroundColor: '#FFFFFF' },
          { label: 'Requests', data: daily.map((d) => d.requests), backgroundColor: '#52525B' },
        ],
      },
      options: monochromeChartOptions(),
    });

    const provPerf = data.providerPerformance || [];
    destroyChart('anProviderChart');
    APP_STATE.charts.anProviderChart = new Chart(document.getElementById('anProviderChart'), {
      type: 'bar',
      data: {
        labels: provPerf.map((p) => p.provider),
        datasets: [{ label: 'Provider Spend ($)', data: provPerf.map((p) => p.cost), backgroundColor: '#FFFFFF' }],
      },
      options: monochromeChartOptions(),
    });

    const modPerf = data.modelPerformance || [];
    destroyChart('anModelChart');
    APP_STATE.charts.anModelChart = new Chart(document.getElementById('anModelChart'), {
      type: 'bar',
      data: {
        labels: modPerf.map((m) => m.model),
        datasets: [{ label: 'Model Spend ($)', data: modPerf.map((m) => m.totalCost), backgroundColor: '#A1A1AA' }],
      },
      options: monochromeChartOptions(),
    });
  }

  // ── 5. MODEL ROUTING ────────────────────────────────────────────────────

  async function loadRouting() {
    if (!APP_STATE.apiKey) return;
    const data = await apiRequest('/api/v1/routing/config');

    document.getElementById('rtStrategySelect').value = data.defaultStrategy || 'balanced';

    const circuitBody = document.getElementById('rtCircuitTable');
    circuitBody.innerHTML = (data.circuitBreakers || [])
      .map(
        (cb) => `
        <tr>
          <td><span class="badge">${escapeHtml(cb.provider)}</span></td>
          <td><span class="badge ${cb.circuitState === 'closed' ? 'badge-solid' : 'badge-outline'}">${escapeHtml(cb.circuitState)}</span></td>
          <td class="mono">${cb.consecutiveFailures}</td>
          <td class="mono">${cb.avgLatencyMs} ms</td>
          <td><button class="btn btn-sm" data-reset-circuit="${escapeHtml(cb.provider)}">Reset</button></td>
        </tr>
      `,
      )
      .join('');

    const modelsBody = document.getElementById('rtModelsTable');
    modelsBody.innerHTML = (data.models || [])
      .map(
        (m) => `
        <tr>
          <td class="mono">${escapeHtml(m.model)}</td>
          <td><span class="badge">${escapeHtml(m.provider)}</span></td>
          <td class="mono">${escapeHtml(m.tier)}</td>
          <td class="mono">${Number(m.maxTokens).toLocaleString()}</td>
          <td>${m.supportsCode ? 'Yes' : 'No'}</td>
          <td>${m.supportsReasoning ? 'Yes' : 'No'}</td>
          <td class="mono">$${m.pricing.inputPer1K}</td>
          <td class="mono">$${m.pricing.outputPer1K}</td>
          <td><span class="badge ${m.configured ? 'badge-solid' : 'badge-muted'}">${m.configured ? 'eligible' : 'unavailable'}</span></td>
        </tr>
      `,
      )
      .join('');
  }

  // ── 6. CACHE MANAGEMENT ─────────────────────────────────────────────────

  let cachedEntriesSnapshot = [];

  async function loadCache() {
    if (!APP_STATE.apiKey) return;
    const data = await apiRequest('/api/v1/cache');
    const st = data.stats || {};
    const cfg = data.config || {};

    document.getElementById('cmEntries').textContent = String(st.totalEntries ?? 0);
    document.getElementById('cmSplit').textContent = `${st.exactEntries ?? 0} / ${st.semanticEntries ?? 0}`;
    document.getElementById('cmExactHits').textContent = String(st.exactHits ?? 0);
    document.getElementById('cmSemanticHits').textContent = String(st.semanticHits ?? 0);
    document.getElementById('cmMisses').textContent = String(st.misses ?? 0);
    document.getElementById('cmHitRate').textContent = `${st.hitRate ?? 0}%`;
    document.getElementById('cmSavings').textContent = fmtUsd(st.estimatedSavingsUsd, 4);
    document.getElementById('cmMemory').textContent = st.memoryHuman || '0 B';

    document.getElementById('cmExactToggle').checked = Boolean(cfg.exactCacheEnabled);
    document.getElementById('cmSemanticToggle').checked = Boolean(cfg.semanticCacheEnabled);
    document.getElementById('cmExactTtl').value = cfg.cacheTtlSeconds ?? 3600;
    document.getElementById('cmSemanticTtl').value = cfg.semanticTtlSeconds ?? 86400;
    document.getElementById('cmThreshold').value = cfg.similarityThreshold ?? 0.85;
    document.getElementById('cmThresholdVal').textContent = String(cfg.similarityThreshold ?? 0.85);

    cachedEntriesSnapshot = data.entries || [];
    renderCacheTable();
  }

  function renderCacheTable() {
    const filter = document.getElementById('cmSearchInput').value.trim().toLowerCase();
    const rows = cachedEntriesSnapshot.filter(
      (e) =>
        !filter ||
        (e.promptPreview || '').toLowerCase().includes(filter) ||
        (e.model || '').toLowerCase().includes(filter),
    );
    const tbody = document.getElementById('cmTableBody');

    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);">No cache entries stored.</td></tr>';
      return;
    }

    tbody.innerHTML = rows
      .map(
        (e) => `
        <tr>
          <td class="mono">${escapeHtml(String(e.id).slice(0, 10))}...</td>
          <td>${escapeHtml(e.promptPreview)}</td>
          <td><span class="badge">${escapeHtml(e.cacheType)}</span></td>
          <td class="mono">${escapeHtml(e.model)}</td>
          <td class="mono">${e.hitCount ?? 0}</td>
          <td>${e.expiresAt ? escapeHtml(fmtDateTime(e.expiresAt)) : 'No expiry'}</td>
          <td><button class="btn btn-sm btn-danger" data-delete-cache="${escapeHtml(e.id)}" data-cache-type="${escapeHtml(e.cacheType)}">Invalidate</button></td>
        </tr>
      `,
      )
      .join('');
  }

  // ── 7. PROMPT OPTIMIZER ─────────────────────────────────────────────────

  let lastOriginalSnapshot = '';

  function initPromptOptimizer() {
    const origEl = document.getElementById('poOriginal');
    if (!origEl.value.trim()) {
      origEl.value =
        'I was wondering if you could please kindly explain how Redis caching works in distributed Node.js services. Explain how Redis caching works in distributed Node.js services.';
    }
  }

  async function runPromptOptimizerPreview() {
    const prompt = document.getElementById('poOriginal').value;
    if (!prompt.trim()) return;
    lastOriginalSnapshot = prompt;
    const model = document.getElementById('poModelSelect').value;

    const data = await apiRequest('/api/v1/optimize/preview', {
      method: 'POST',
      body: JSON.stringify({ prompt, model }),
    });

    document.getElementById('poOptimized').value = data.optimized;
    document.getElementById('poOrigChars').textContent = String(data.originalChars);
    document.getElementById('poOptChars').textContent = String(data.optimizedChars);
    document.getElementById('poOrigTokens').textContent = String(data.originalEstimatedTokens);
    document.getElementById('poOptTokens').textContent = String(data.optimizedEstimatedTokens);
    document.getElementById('poTokenSaved').textContent = String(data.tokenReduction);
    document.getElementById('poCostDiff').textContent = fmtUsd(data.estimatedCostDifference, 6);

    const stepsEl = document.getElementById('poStepsList');
    if (!data.steps || data.steps.length === 0) {
      stepsEl.className = 'empty-state';
      stepsEl.innerHTML = '<h4>Prompt already optimal</h4><p>No whitespace, filler phrases, or duplicate sentences needed removal.</p>';
    } else {
      stepsEl.className = '';
      stepsEl.innerHTML = data.steps
        .map(
          (s) => `
          <div class="card-elevated" style="margin-bottom:10px;">
            <div style="display:flex;justify-content:space-between;margin-bottom:6px;">
              <span class="badge badge-solid">${escapeHtml(s.stage)}</span>
              <span class="mono" style="font-size:12px;">Est. tokens saved: ${s.tokensSaved}</span>
            </div>
            <div style="font-size:12px;color:var(--text-muted);">Before: <span class="mono">${escapeHtml(s.before.slice(0, 140))}</span></div>
            <div style="font-size:12px;color:var(--text-primary);margin-top:4px;">After: <span class="mono">${escapeHtml(s.after.slice(0, 140))}</span></div>
          </div>
        `,
        )
        .join('');
    }
  }

  // ── 8. PROVIDERS ────────────────────────────────────────────────────────

  async function loadProviders() {
    if (!APP_STATE.apiKey) return;
    const data = await apiRequest('/api/v1/providers');
    const grid = document.getElementById('providersGrid');

    grid.innerHTML = (data.providers || [])
      .map(
        (p) => `
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-heading" style="text-transform:uppercase;">${escapeHtml(p.name)}</div>
              <div class="card-subtitle">${p.configured ? 'Credential configured in server env' : 'Missing server API key'}</div>
            </div>
            <span class="badge ${p.status === 'operational' ? 'badge-solid' : 'badge-muted'}">${escapeHtml(p.status)}</span>
          </div>

          <div class="kv-grid" style="margin-bottom:12px;">
            <div class="kv-box"><div class="kv-label">Requests</div><div class="kv-val">${p.requests}</div></div>
            <div class="kv-box"><div class="kv-label">Total Cost</div><div class="kv-val">${fmtUsd(p.totalCost, 5)}</div></div>
            <div class="kv-box"><div class="kv-label">Avg Latency</div><div class="kv-val">${p.avgLatencyMs} ms</div></div>
          </div>

          <div style="font-size:12px;color:var(--text-secondary);margin-bottom:12px;">
            Models: <span class="mono">${escapeHtml((p.models || []).join(', '))}</span>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
            <button class="btn btn-sm" data-test-provider="${escapeHtml(p.name)}">Test Connectivity</button>
            <button class="btn btn-sm" data-toggle-provider="${escapeHtml(p.name)}" data-next-enabled="${!p.enabled}">${p.enabled ? 'Disable Provider' : 'Enable Provider'}</button>
            ${p.circuitState !== 'closed' ? `<button class="btn btn-sm" data-reset-circuit="${escapeHtml(p.name)}">Reset Circuit</button>` : ''}
            <span class="mono" id="provTest-${escapeHtml(p.name)}" style="font-size:11.5px;color:var(--text-muted);"></span>
          </div>
        </div>
      `,
      )
      .join('');
  }

  // ── 9. API KEYS ─────────────────────────────────────────────────────────

  async function loadKeys() {
    if (!APP_STATE.apiKey) return;
    const data = await apiRequest('/api/v1/keys');
    const tbody = document.getElementById('keysTableBody');
    const keys = data.keys || [];

    if (!keys.length) {
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);">No API keys issued yet.</td></tr>';
      return;
    }

    tbody.innerHTML = keys
      .map(
        (k) => `
        <tr>
          <td>${escapeHtml(k.name)}</td>
          <td class="mono">${escapeHtml(k.keyPrefix)}</td>
          <td class="mono">${escapeHtml((k.permissions || []).join(', '))}</td>
          <td class="mono">${k.requestCount}</td>
          <td class="mono">${fmtUsd(k.totalSpendUsd, 4)}</td>
          <td>${k.lastUsedAt ? escapeHtml(fmtDateTime(k.lastUsedAt)) : 'Never'}</td>
          <td><span class="badge ${k.revokedAt ? 'badge-muted' : 'badge-solid'}">${k.revokedAt ? 'revoked' : 'active'}</span></td>
          <td>${!k.revokedAt ? `<button class="btn btn-sm btn-danger" data-revoke-key="${escapeHtml(k.id)}">Revoke</button>` : '-'}</td>
        </tr>
      `,
      )
      .join('');
  }

  // ── 10. BUDGETS ─────────────────────────────────────────────────────────

  async function loadBudgets() {
    if (!APP_STATE.apiKey) return;
    const data = await apiRequest('/api/v1/budgets');
    const listEl = document.getElementById('budgetsList');
    const budgets = data.budgets || [];

    if (!budgets.length) {
      listEl.innerHTML = '<div class="empty-state"><h4>No budgets configured</h4><p>Create a daily, weekly, or monthly budget policy to monitor or enforce spending limits.</p></div>';
    } else {
      listEl.innerHTML = budgets
        .map((b) => {
          const pct = Math.min(100, b.utilizationPercent || 0);
          return `
            <div class="card-elevated" style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <div>
                  <strong>${escapeHtml(b.name)}</strong>
                  <span class="badge" style="margin-left:6px;">${escapeHtml(b.period)}</span>
                  <span class="badge ${b.enforceHardLimit ? 'badge-solid' : 'badge-muted'}" style="margin-left:4px;">${b.enforceHardLimit ? 'Hard Enforced' : 'Alert Only'}</span>
                </div>
                <button class="btn btn-sm btn-danger" data-delete-budget="${escapeHtml(b.id)}">Delete</button>
              </div>
              <div class="bar-meta">
                <span>Scope: ${escapeHtml(b.provider || 'All providers')} / ${escapeHtml(b.model || 'All models')}</span>
                <span class="mono">${fmtUsd(b.currentSpendUsd, 4)} / ${fmtUsd(b.limitUsd, 2)} (${b.utilizationPercent}%)</span>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
            </div>
          `;
        })
        .join('');
    }

    const alertsBody = document.getElementById('budgetAlertsTable');
    const alerts = data.alerts || [];
    if (!alerts.length) {
      alertsBody.innerHTML = '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">No alerts triggered.</td></tr>';
    } else {
      alertsBody.innerHTML = alerts
        .map(
          (a) => `
          <tr>
            <td>${escapeHtml(a.budget?.name || a.budgetId)}</td>
            <td class="mono">${a.thresholdPercent}%</td>
            <td class="mono">${fmtUsd(a.currentSpendUsd, 4)} / ${fmtUsd(a.limitUsd, 2)}</td>
            <td>${escapeHtml(a.message)}</td>
            <td><span class="badge ${a.acknowledged ? 'badge-muted' : 'badge-solid'}">${a.acknowledged ? 'acked' : 'active'}</span></td>
            <td>${!a.acknowledged ? `<button class="btn btn-sm" data-ack-alert="${escapeHtml(a.id)}">Acknowledge</button>` : '-'}</td>
          </tr>
        `,
        )
        .join('');
    }
  }

  // ── 11. USAGE REPORTS ───────────────────────────────────────────────────

  async function loadReports() {
    if (!APP_STATE.apiKey) return;
    const data = await apiRequest(`/api/v1/analytics?${buildDateQueryParams()}`);
    const daily = data.dailyVolume || [];
    const models = data.modelPerformance || [];

    document.getElementById('repDailyTable').innerHTML = daily.length
      ? daily
          .map(
            (d) => `
            <tr>
              <td class="mono">${escapeHtml(d.date)}</td>
              <td class="mono">${d.requests}</td>
              <td class="mono">${fmtUsd(d.cost, 6)}</td>
              <td class="mono">${fmtUsd(d.naiveCost, 6)}</td>
              <td class="mono">${fmtUsd(d.savings, 6)}</td>
              <td class="mono">${Number(d.tokens).toLocaleString()}</td>
            </tr>
          `,
          )
          .join('')
      : '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">No usage records in period.</td></tr>';

    document.getElementById('repModelTable').innerHTML = models.length
      ? models
          .map(
            (m) => `
            <tr>
              <td class="mono">${escapeHtml(m.model)}</td>
              <td><span class="badge">${escapeHtml(m.provider)}</span></td>
              <td class="mono">${m.requests}</td>
              <td class="mono">${fmtUsd(m.totalCost, 6)}</td>
              <td class="mono">${m.avgLatencyMs} ms</td>
            </tr>
          `,
          )
          .join('')
      : '<tr><td colspan="5" style="text-align:center;color:var(--text-muted);">No model records in period.</td></tr>';
  }

  // ── 12. SETTINGS ────────────────────────────────────────────────────────

  async function loadSettings() {
    document.getElementById('setServerUrl').value = APP_STATE.serverUrl;
    document.getElementById('setApiKey').value = APP_STATE.apiKey;

    if (APP_STATE.account) {
      document.getElementById('setUserId').textContent = APP_STATE.account.user?.id || '-';
      document.getElementById('setUserEmail').textContent = APP_STATE.account.user?.email || '-';
      document.getElementById('setUserPerms').textContent = `${APP_STATE.account.user?.role || 'developer'} • ${(APP_STATE.account.permissions || []).join(', ')}`;
    }
  }

  // ── 13. DOCUMENTATION ───────────────────────────────────────────────────

  function renderDocs() {
    const container = document.getElementById('docsContent');
    if (container.dataset.rendered === 'true') return;
    container.dataset.rendered = 'true';

    const sections = [
      { id: 'doc-start', title: '1. Getting Started', body: 'LLM Cost Optimizer acts as an intelligent middleware gateway between your applications and external LLM providers, executing prompt compression, model routing, multi-tier caching, and budget enforcement.', code: 'GET /health' },
      { id: 'doc-install', title: '2. Installation', body: 'Install Node.js 20+, PostgreSQL, and Redis (or run docker compose up -d postgres redis), then install dependencies and push the Prisma schema.', code: 'npm install\nnpx prisma db push\nnpm run db:seed\nnpm run dev' },
      { id: 'doc-env', title: '3. Environment Configuration', body: 'All variables are validated at startup via Zod in src/config/env.ts. Required: DATABASE_URL, REDIS_URL. Optional provider keys: OPENAI_API_KEY, ANTHROPIC_API_KEY, OPENROUTER_API_KEY, GROQ_API_KEY.' },
      { id: 'doc-auth', title: '4. API Authentication', body: 'Pass a valid key via the x-api-key header. Keys are hashed with SHA-256 and checked against active, unrevoked ApiKey records.', code: 'x-api-key: llmopt_your_generated_key' },
      { id: 'doc-generate', title: '5. Generate API', body: 'Primary inference endpoint supporting systemPrompt, priority, routingStrategy, temperature, maxTokens, optimizePrompt, bypassCache, and debug tracing.', code: 'POST /api/v1/generate\n{\n  "prompt": "Explain circuit breakers",\n  "priority": "medium",\n  "routingStrategy": "balanced",\n  "debug": true\n}' },
      { id: 'doc-providers', title: '6. Provider Configuration', body: 'Supports OpenAI, Anthropic Claude, OpenRouter, and Groq. Configure API keys in server .env; manage enable/disable toggles and live connectivity tests in the Providers page.' },
      { id: 'doc-routing', title: '7. Model Routing', body: 'Supports 5 strategies: lowest_cost, lowest_latency, balanced, quality, and preferred. Evaluates context window limits, code/reasoning requirements, and circuit breaker health.' },
      { id: 'doc-exact', title: '8. Exact Caching', body: 'Redis-backed cache keyed by SHA-256 of userId, model, systemPrompt, temperature, and optimized prompt. Prevents cross-tenant cache leaks.' },
      { id: 'doc-semantic', title: '9. Semantic Caching', body: 'Generates embeddings (when OPENAI_API_KEY is configured), isolates candidates per userId/priority/provider, enforces expiresAt TTL, and computes cosine similarity above the configured threshold.' },
      { id: 'doc-prompt', title: '10. Prompt Optimization', body: 'Applies whitespace normalization, filler-phrase removal, and duplicate-sentence elimination while protecting fenced code blocks (```...```). Preview safely via POST /api/v1/optimize/preview.' },
      { id: 'doc-analytics', title: '11. Analytics API', body: 'GET /api/v1/analytics returns spend, non-overlapping savings breakdown, period-over-period deltas, provider/model metrics, and SQL-aggregated dailyVolume.' },
      { id: 'doc-errors', title: '12. Error Codes', body: '400 VALIDATION_ERROR | 401 UNAUTHORIZED | 402 BUDGET_EXCEEDED | 403 FORBIDDEN | 404 NOT_FOUND | 429 RATE_LIMIT_EXCEEDED | 502 PROVIDER_ERROR | 503 SERVICE_UNAVAILABLE' },
      { id: 'doc-ratelimits', title: '13. Rate Limits', body: 'Configured via RATE_LIMIT_MAX and RATE_LIMIT_WINDOW_MS. Rate limit keys are isolated by authenticated user ID or SHA-256 hashed API key.' },
      { id: 'doc-docker', title: '14. Docker Deployment', body: 'Build and launch PostgreSQL, Redis, and the Fastify application with healthchecks and automatic Prisma schema synchronization.', code: 'docker compose up --build -d' },
    ];

    container.innerHTML = sections
      .map(
        (s) => `
        <div class="doc-block" id="${s.id}">
          <h3>${escapeHtml(s.title)}</h3>
          <p>${escapeHtml(s.body)}</p>
          ${s.code ? `<pre class="code-block">${escapeHtml(s.code)}</pre>` : ''}
        </div>
      `,
      )
      .join('');
  }

  // ── Event Bindings ──────────────────────────────────────────────────────

  document.addEventListener('DOMContentLoaded', () => {
    document.getElementById('anApplyBtn').addEventListener('click', () => void loadAnalytics());
    document.getElementById('anExportBtn').addEventListener('click', () => {
      const qs = buildDateQueryParams({
        provider: document.getElementById('anProviderFilter').value,
        model: document.getElementById('anModelFilter').value.trim(),
      });
      void downloadAuthorizedCsv(`/api/v1/analytics/export?${qs}`, 'llm-cost-analytics.csv');
    });

    document.getElementById('rtSaveStrategyBtn').addEventListener('click', async () => {
      const strategy = document.getElementById('rtStrategySelect').value;
      await apiRequest('/api/v1/routing/config', {
        method: 'PATCH',
        body: JSON.stringify({ defaultStrategy: strategy }),
      });
      document.getElementById('rtStrategyMsg').textContent = `Default strategy saved: ${strategy}`;
    });

    document.getElementById('cmSearchInput').addEventListener('input', renderCacheTable);
    document.getElementById('cmThreshold').addEventListener('input', (e) => {
      document.getElementById('cmThresholdVal').textContent = e.target.value;
    });
    document.getElementById('cmSaveConfigBtn').addEventListener('click', async () => {
      await apiRequest('/api/v1/cache/config', {
        method: 'PATCH',
        body: JSON.stringify({
          exactCacheEnabled: document.getElementById('cmExactToggle').checked,
          semanticCacheEnabled: document.getElementById('cmSemanticToggle').checked,
          cacheTtlSeconds: Number(document.getElementById('cmExactTtl').value),
          semanticTtlSeconds: Number(document.getElementById('cmSemanticTtl').value),
          similarityThreshold: Number(document.getElementById('cmThreshold').value),
        }),
      });
      document.getElementById('cmConfigMsg').textContent = 'Cache settings saved.';
      void loadCache();
    });

    document.getElementById('cmClearAllBtn').addEventListener('click', async () => {
      await apiRequest('/api/v1/cache', { method: 'DELETE' });
      void loadCache();
    });

    // Prompt optimizer actions
    document.getElementById('poRunBtn').addEventListener('click', () => void runPromptOptimizerPreview());
    document.getElementById('poApplyBtn').addEventListener('click', () => {
      const opt = document.getElementById('poOptimized').value;
      if (opt) document.getElementById('poOriginal').value = opt;
    });
    document.getElementById('poRestoreBtn').addEventListener('click', () => {
      if (lastOriginalSnapshot) document.getElementById('poOriginal').value = lastOriginalSnapshot;
    });
    document.getElementById('poCopyBtn').addEventListener('click', () => {
      void navigator.clipboard.writeText(document.getElementById('poOptimized').value);
    });
    document.getElementById('poSendToPgBtn').addEventListener('click', () => {
      const text = document.getElementById('poOptimized').value || document.getElementById('poOriginal').value;
      document.getElementById('pgUserPrompt').value = text;
      navigateTo('playground');
    });

    // API key creation
    document.getElementById('keyCreateBtn').addEventListener('click', async () => {
      const name = document.getElementById('keyNameInput').value.trim();
      if (!name) return;
      const quotaVal = document.getElementById('keyQuotaInput').value;
      const permissions = Array.from(document.querySelectorAll('.key-perm-cb:checked')).map((c) => c.value);
      const data = await apiRequest('/api/v1/keys', {
        method: 'POST',
        body: JSON.stringify({
          name,
          permissions,
          monthlyQuotaUsd: quotaVal ? Number(quotaVal) : null,
        }),
      });
      document.getElementById('keyNameInput').value = '';
      document.getElementById('nkRawKeyValue').textContent = data.rawKey;
      document.getElementById('nkCopyBtn').textContent = 'Copy Secret Key';
      document.getElementById('newKeyModal').classList.add('open');
      void loadKeys();
    });

    // Budget creation
    document.getElementById('bdCreateBtn').addEventListener('click', async () => {
      const name = document.getElementById('bdName').value.trim();
      const limitUsd = Number(document.getElementById('bdLimit').value);
      if (!name || !(limitUsd > 0)) return;
      await apiRequest('/api/v1/budgets', {
        method: 'POST',
        body: JSON.stringify({
          name,
          period: document.getElementById('bdPeriod').value,
          limitUsd,
          provider: document.getElementById('bdProvider').value || null,
          model: document.getElementById('bdModel').value.trim() || null,
          enforceHardLimit: document.getElementById('bdHardLimit').checked,
          notificationsEnabled: document.getElementById('bdAlerts').checked,
        }),
      });
      document.getElementById('bdName').value = '';
      void loadBudgets();
    });

    // Reports CSV exports
    document.getElementById('repDownloadDailyBtn').addEventListener('click', () => {
      void downloadAuthorizedCsv(`/api/v1/analytics/export?${buildDateQueryParams()}`, 'llm-daily-report.csv');
    });
    document.getElementById('repDownloadRequestsBtn').addEventListener('click', () => {
      void downloadAuthorizedCsv('/api/v1/requests/export', 'llm-audit-report.csv');
    });

    // Settings save
    document.getElementById('setSaveBtn').addEventListener('click', async () => {
      APP_STATE.serverUrl = document.getElementById('setServerUrl').value.trim().replace(/\/+$/, '');
      APP_STATE.apiKey = document.getElementById('setApiKey').value.trim();
      localStorage.setItem('llmopt_serverUrl', APP_STATE.serverUrl);
      localStorage.setItem('llmopt_apiKey', APP_STATE.apiKey);
      await refreshSystemHealth();
      await loadAccountSummary();
      await loadSettings();
      document.getElementById('setStatusMsg').textContent = 'Settings saved and session refreshed.';
    });

    // Docs TOC jump
    document.getElementById('docsToc').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-doc]');
      if (!btn) return;
      document.getElementById(btn.dataset.doc)?.scrollIntoView({ behavior: 'smooth' });
    });

    // Dynamic button delegation for tables & provider cards
    document.addEventListener('click', async (e) => {
      const delCache = e.target.closest('[data-delete-cache]');
      if (delCache) {
        const id = delCache.dataset.deleteCache;
        const type = delCache.dataset.cacheType;
        await apiRequest(`/api/v1/cache/${encodeURIComponent(id)}?type=${encodeURIComponent(type)}`, { method: 'DELETE' });
        void loadCache();
        return;
      }

      const testProv = e.target.closest('[data-test-provider]');
      if (testProv) {
        const name = testProv.dataset.testProvider;
        const out = document.getElementById(`provTest-${name}`);
        out.textContent = 'Testing...';
        const res = await apiRequest(`/api/v1/providers/${encodeURIComponent(name)}/test`, { method: 'POST' });
        out.textContent = res.reachable ? `Reachable (${res.latencyMs}ms)` : `Unavailable: ${res.error}`;
        void loadProviders();
        return;
      }

      const toggleProv = e.target.closest('[data-toggle-provider]');
      if (toggleProv) {
        const name = toggleProv.dataset.toggleProvider;
        const enabled = toggleProv.dataset.nextEnabled === 'true';
        await apiRequest(`/api/v1/providers/${encodeURIComponent(name)}/toggle`, {
          method: 'PATCH',
          body: JSON.stringify({ enabled }),
        });
        void loadProviders();
        return;
      }

      const resetCb = e.target.closest('[data-reset-circuit]');
      if (resetCb) {
        const name = resetCb.dataset.resetCircuit;
        await apiRequest(`/api/v1/providers/${encodeURIComponent(name)}/reset-circuit`, { method: 'POST' });
        if (APP_STATE.currentPage === 'routing') void loadRouting();
        if (APP_STATE.currentPage === 'providers') void loadProviders();
        return;
      }

      const revokeKey = e.target.closest('[data-revoke-key]');
      if (revokeKey) {
        await apiRequest(`/api/v1/keys/${encodeURIComponent(revokeKey.dataset.revokeKey)}`, { method: 'DELETE' });
        void loadKeys();
        return;
      }

      const delBudget = e.target.closest('[data-delete-budget]');
      if (delBudget) {
        await apiRequest(`/api/v1/budgets/${encodeURIComponent(delBudget.dataset.deleteBudget)}`, { method: 'DELETE' });
        void loadBudgets();
        return;
      }

      const ackAlert = e.target.closest('[data-ack-alert]');
      if (ackAlert) {
        await apiRequest(`/api/v1/budgets/alerts/${encodeURIComponent(ackAlert.dataset.ackAlert)}/ack`, { method: 'POST' });
        void loadBudgets();
      }
    });

    refreshIcons();
  });

  window.Modules = {
    loadAnalytics,
    loadRouting,
    loadCache,
    initPromptOptimizer,
    loadProviders,
    loadKeys,
    loadBudgets,
    loadReports,
    loadSettings,
    renderDocs,
  };
})();
