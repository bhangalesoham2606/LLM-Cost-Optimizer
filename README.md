# LLM Cost Optimizer

> A production-grade middleware layer that sits between your applications and LLM providers (OpenAI, Claude) to intelligently reduce API costs while maintaining response quality.

---

## Problem Statement

Every company using LLMs at scale faces the same problem:

- **Unpredictable costs** — a single poorly-written prompt to GPT-4o can cost 100× more than necessary
- **No visibility** — teams don't know which requests are expensive, which are redundant, or how much is being wasted
- **Vendor lock-in** — code is tightly coupled to a single LLM provider with no routing intelligence
- **Zero caching** — identical or near-identical prompts are re-executed and re-billed every time

**Without a middleware layer, teams burn money on every request.**

---

## Solution Overview

LLM Cost Optimizer is an API gateway that intercepts every LLM request and applies a 9-step optimization pipeline before it ever reaches a provider:

```
Client Request
     │
     ▼
┌───────────────────────────────────────────────────────────┐
│                  OPTIMIZER MIDDLEWARE                      │
│                                                           │
│  1. Prompt Optimization   → trim, clean, deduplicate      │
│  2. Model Selection       → economy / standard / premium  │
│  3. Cost Prediction       → estimate before calling       │
│  4. Redis Cache Check     → exact match (instant)         │
│  5. Semantic Cache Check  → ~85% similar = cache hit      │
│  6. Provider Routing      → OpenAI or Claude              │
│  7. Execution             → call with retry + timeout     │
│  8. Savings Calculation   → vs naive GPT-4o baseline      │
│  9. Persist + Cache       → DB log + Redis + Semantic DB  │
│                                                           │
└───────────────────────────────────────────────────────────┘
     │
     ▼
Response with cost metadata + savings data
```

---

## Architecture

```
src/
├── app.ts                         # Fastify factory: plugins, routes, error handlers
├── server.ts                      # Bootstrap: DB → Redis → HTTP, graceful shutdown
│
├── config/
│   ├── env.ts                     # Zod-validated env config (fails fast on startup)
│   └── db.ts                      # Prisma singleton
│
├── types/
│   └── request.types.ts           # All TypeScript interfaces (single source of truth)
│
├── utils/
│   ├── logger.ts                  # Pino: structured JSON in prod, pretty in dev
│   ├── hash.ts                    # SHA-256 cache key generation
│   ├── embeddings.ts              # OpenAI embeddings wrapper
│   └── cosine.ts                  # Cosine similarity math
│
├── middleware/
│   ├── auth.middleware.ts          # x-api-key → DB lookup → attach user
│   └── rateLimiter.middleware.ts   # Per-user rate limiting
│
├── providers/                     # Provider abstraction layer
│   ├── base.provider.ts           # Abstract interface (enforces contract)
│   ├── openai.provider.ts         # OpenAI + retry + timeout
│   └── claude.provider.ts         # Anthropic + retry + timeout
│
├── cache/
│   ├── cache.service.ts           # Redis exact-match cache (fast path)
│   └── semantic.cache.service.ts  # Embedding similarity cache (smart path)
│
├── core/optimizer/                # ★ The Engine ★
│   ├── optimizer.service.ts       # 9-step pipeline orchestrator
│   ├── prompt.optimizer.ts        # Prompt cleaning pipeline (extensible stages)
│   ├── model.selector.ts          # Rule-based tiered model selection
│   ├── cost.predictor.ts          # Pre/post cost estimation with pricing table
│   ├── model.router.ts            # Model name → provider dispatch + fallback
│   └── savings.calculator.ts      # Naive vs optimized cost delta
│
├── services/
│   ├── request.service.ts         # DB persistence (async, non-blocking)
│   └── analytics.service.ts       # Parallel aggregation queries
│
├── controllers/
│   ├── generate.controller.ts     # POST /generate (+ debug mode)
│   └── analytics.controller.ts    # GET /analytics
│
└── routes/
    ├── generate.routes.ts
    └── analytics.routes.ts
```

---

## Key Features

### 1. Intelligent Model Routing

Requests are classified and routed to the most cost-effective model that can handle them:

| Condition | Tier | Models |
|---|---|---|
| `priority: high` | Premium | `gpt-4o`, `claude-opus-4-5` |
| Code keywords detected | Standard | `gpt-4o-mini`, `claude-sonnet-4-5` |
| Reasoning / analysis | Standard | `gpt-4o-mini`, `claude-sonnet-4-5` |
| Long prompt (>300 tokens) | Standard | `gpt-4o-mini` |
| Short / `priority: low` | Economy | `gpt-3.5-turbo`, `claude-haiku` |

### 2. Prompt Optimization

Every prompt passes through a cleaning pipeline before being sent to the provider:

- **Stage 1** — Normalize whitespace (tabs, double spaces, triple newlines)
- **Stage 2** — Remove filler phrases ("please kindly", "I was wondering if you could", etc.)
- **Stage 3** — Deduplicate repeated sentences
- **Stage 4** — Final cleanup pass

Result: fewer tokens billed, same semantic content.

### 3. Two-Layer Caching

```
Incoming Prompt
      │
      ├──► Redis (exact SHA-256 match)  ──► HIT: return in <1ms, cost = $0
      │
      └──► Semantic Cache (cosine similarity ≥ 0.85)
                │
                ├──► HIT: semantically equivalent prompt found → return cached, cost = $0
                │
                └──► MISS: call LLM, store in both caches
```

- **Redis**: exact-match cache with configurable TTL (default 1 hour)
- **Semantic Cache**: embedding-based similarity search in PostgreSQL, no pgvector required

### 4. Cost Optimization & Savings Tracking

Every request compares:

| Metric | Description |
|---|---|
| `naiveCost` | What it would cost calling `gpt-4o` with the original unoptimized prompt |
| `actualCost` | What was actually billed after optimization + model selection |
| `savings` | `naiveCost - actualCost` |

These are stored per-request and aggregated in analytics.

### 5. Debug Mode

Pass `"debug": true` in any request to get full pipeline introspection:

```json
{
  "debug": {
    "selectedModel": "gpt-3.5-turbo",
    "modelSelectionReason": "Short, general prompt at medium priority — using economy model",
    "modelTier": "economy",
    "cacheDecision": {
      "redisChecked": true,
      "redisHit": false,
      "semanticChecked": true,
      "semanticHit": false,
      "semanticSimilarity": null
    },
    "optimizationSteps": [
      {
        "stage": "normalize_whitespace",
        "before": "What   is   ML?",
        "after": "What is ML?",
        "tokensSaved": 1
      }
    ],
    "costBreakdown": {
      "estimatedCost": 0.000025,
      "actualCost": 0.000031,
      "naiveCost": 0.000625,
      "savings": 0.000594,
      "savingsPercent": 95.04
    },
    "promptStats": {
      "originalLength": 215,
      "optimizedLength": 198,
      "originalTokens": 54,
      "optimizedTokens": 50,
      "tokenReduction": 4
    }
  }
}
```

---

## Before vs After Cost Comparison

### Scenario: 1,000 daily requests from a team

| Approach | Model Used | Cache Hit Rate | Monthly Cost |
|---|---|---|---|
| **Naive** (no middleware) | `gpt-4o` always | 0% | ~$150 |
| **With Optimizer** | Mixed (economy/standard) | 30% cache hits | ~$18 |
| **Savings** | — | — | **$132/month (88%)** |

---

## Quick Start

### Prerequisites

- Node.js ≥ 20
- PostgreSQL (local or cloud — [Supabase](https://supabase.com), [Neon](https://neon.tech))
- Redis (local or cloud — [Upstash](https://upstash.com))
- OpenAI API key

### 1. Install

```bash
cd "LLM Cost Optimizer"
npm install
```

### 2. Configure

```bash
cp .env.example .env
```

Edit `.env` and fill in:
```env
DATABASE_URL="postgresql://..."
OPENAI_API_KEY="sk-..."
REDIS_URL="redis://localhost:6379"
```

### 3. Database Setup

```bash
npm run db:push       # Push schema to your PostgreSQL instance
npm run db:generate   # Generate Prisma client
npm run db:seed       # Create test users (prints API keys to console)
```

### 4. Start

```bash
npm run dev
# → Server running at http://localhost:3000
```

---

## API Reference

### `POST /api/v1/generate`

**Headers:**
```
x-api-key: llmopt_your_key_here
Content-Type: application/json
```

**Body:**
```json
{
  "prompt": "Explain how transformers work in NLP",
  "priority": "medium",
  "userId": "user_abc123",
  "debug": false
}
```

**Response:**
```json
{
  "response": "Transformers are neural network architectures...",
  "modelUsed": "gpt-3.5-turbo",
  "tokensUsed": 312,
  "estimatedCost": 0.000156,
  "actualCost": 0.000234,
  "savings": 0.002516,
  "cached": false,
  "cacheType": null,
  "latencyMs": 842
}
```

---

### `GET /api/v1/analytics`

**Query params:** `?days=30&userId=optional`

**Response:**
```json
{
  "totalRequests": 1240,
  "totalCost": 3.8421,
  "avgCostPerRequest": 0.003098,
  "totalSavings": 28.14,
  "avgSavingsPercent": 87.9,
  "cachedRequests": 427,
  "exactCacheHits": 312,
  "semanticCacheHits": 115,
  "cacheHitRate": 34.44,
  "semanticCacheHitRate": 9.27,
  "totalTokensUsed": 1840000,
  "modelDistribution": {
    "gpt-3.5-turbo": 820,
    "gpt-4o-mini": 310,
    "gpt-4o": 110
  },
  "providerDistribution": {
    "openai": 1200,
    "claude": 40
  }
}
```

---

## Demo Scenarios

### Scenario 1 — Normal Request
```bash
curl -X POST http://localhost:3000/api/v1/generate \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "What is machine learning?", "priority": "low", "userId": "u1"}'
# → cached: false, cacheType: null, model: gpt-3.5-turbo
```

### Scenario 2 — Exact Cache Hit (same prompt again)
```bash
curl -X POST http://localhost:3000/api/v1/generate \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "What is machine learning?", "priority": "low", "userId": "u1"}'
# → cached: true, cacheType: "exact", actualCost: 0, latencyMs: <5
```

### Scenario 3 — Semantic Cache Hit (similar but different phrasing)
```bash
curl -X POST http://localhost:3000/api/v1/generate \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Can you explain what ML is?", "priority": "low", "userId": "u1"}'
# → cached: true, cacheType: "semantic", semanticSimilarity: ~0.91
```

### Scenario 4 — Debug Mode (full pipeline introspection)
```bash
curl -X POST http://localhost:3000/api/v1/generate \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Refactor this Python function...", "priority": "medium", "userId": "u1", "debug": true}'
# → includes full debug.costBreakdown, debug.cacheDecision, debug.optimizationSteps
```

### Scenario 5 — High Priority (premium model forced)
```bash
curl -X POST http://localhost:3000/api/v1/generate \
  -H "x-api-key: YOUR_KEY" \
  -H "Content-Type: application/json" \
  -d '{"prompt": "Analyze this architecture for security vulnerabilities", "priority": "high", "userId": "u1"}'
# → model: gpt-4o, reason: "High priority request — using premium model for best quality"
```

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `DATABASE_URL` | ✅ | — | PostgreSQL connection string |
| `OPENAI_API_KEY` | ✅ | — | OpenAI API key |
| `ANTHROPIC_API_KEY` | ❌ | — | Anthropic Claude key (optional) |
| `REDIS_URL` | ❌ | `redis://localhost:6379` | Redis URL (Upstash compatible) |
| `CACHE_TTL` | ❌ | `3600` | Redis cache TTL (seconds) |
| `EMBEDDING_MODEL` | ❌ | `text-embedding-3-small` | OpenAI model for embeddings |
| `SEMANTIC_CACHE_ENABLED` | ❌ | `true` | Enable/disable semantic cache |
| `SEMANTIC_CACHE_THRESHOLD` | ❌ | `0.85` | Similarity threshold (0.0–1.0) |
| `SEMANTIC_CACHE_TTL` | ❌ | `86400` | Semantic cache TTL (seconds) |
| `NAIVE_COST_MODEL` | ❌ | `gpt-4o` | Baseline model for savings calculation |
| `DEFAULT_PROVIDER` | ❌ | `openai` | Default LLM provider |
| `RATE_LIMIT_MAX` | ❌ | `100` | Max requests per window |
| `RATE_LIMIT_WINDOW_MS` | ❌ | `60000` | Rate limit window (ms) |
| `LOG_LEVEL` | ❌ | `info` | Pino log level |

---

## Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start with hot reload |
| `npm run build` | Compile TypeScript → `dist/` |
| `npm run start` | Run production build |
| `npm run db:push` | Push schema to DB |
| `npm run db:generate` | Regenerate Prisma client |
| `npm run db:seed` | Seed test users |
| `npm run db:studio` | Open Prisma Studio |
| `npm run typecheck` | Run TypeScript checks |

---

## Design Decisions

| Decision | Rationale |
|---|---|
| No pgvector dependency | Semantic cache uses in-app cosine similarity — works on any Postgres instance with zero extensions |
| Fail-open caching | Redis and semantic cache failures are logged but never block requests |
| Async DB save | `requestService.save()` is fire-and-forget — keeps P99 latency low |
| Embedding reuse | The embedding generated during semantic cache lookup is reused on miss to avoid a duplicate API call |
| Per-request debug mode | Debug info is opt-in per call — no performance impact on production traffic |
| Centralized type definitions | All interfaces in `request.types.ts` — one file to update when adding features |
