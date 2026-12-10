# LLM Cost Optimizer

An AI infrastructure middleware platform and cost intelligence control plane that sits between client applications and external LLM providers (**OpenAI**, **Anthropic Claude**, **Groq**, **OpenRouter**).

---

## Key Capabilities

- **Intelligent Model Routing**: Evaluates 5 configurable strategies (`lowest_cost`, `lowest_latency`, `balanced`, `quality`, `preferred`) against context window limits, code/reasoning requirements, provider availability, and circuit breaker state—returning full candidate & rejection explainability.
- **Multi-Tier Tenant-Isolated Caching**:
  - **Exact Cache (Redis)**: SHA-256 keyed per `userId + model + systemPrompt + temperature + prompt` with configurable TTL and live memory/entry inspection.
  - **Semantic Cache (PostgreSQL + Embeddings)**: Cosine similarity lookup isolated by `userId`, `priority`, and `provider` with `expiresAt` TTL enforcement and configurable similarity threshold.
- **Prompt Optimization**: Multi-stage pipeline that removes polite filler, excessive whitespace, and duplicate sentences while preserving fenced code blocks (` ```...``` `) and structured formatting.
- **Provider Reliability & Failover**: Non-retryable 4xx error classification, 30s request timeouts, exponential backoff on transient errors, 3-failure circuit breakers with 60s cooldowns, and automatic failover.
- **API Key Management**: SHA-256 hashed keys (`ApiKey` table), one-time raw secret reveal, scoped permissions, per-key spend/request tracking, and instant revocation.
- **Budget Management & Hard Enforcement**: Daily, weekly, and monthly budgets (optionally scoped by provider or model), automated threshold alerts (`50%`, `75%`, `90%`, `100%`), and optional backend hard-limit enforcement (`HTTP 402 BUDGET_EXCEEDED`).
- **Observability & Analytics**: Monochromatic black-and-white SaaS dashboard (`Overview`, `Playground`, `Request Explorer`, `Analytics`, `Model Routing`, `Cache Management`, `Prompt Optimizer`, `Providers`, `API Keys`, `Budgets`, `Usage Reports`, `Settings`, `Documentation`), CSV exports, and OpenAPI/Swagger UI at `/docs`.

---

## Architecture

```
Client Application (x-api-key)
         │
         ▼
┌─────────────────────────────────────────────────────────────────────────┐
│                    FASTIFY MIDDLEWARE GATEWAY                           │
│                                                                         │
│  1. Auth & Rate Limiter  → SHA-256 ApiKey lookup + per-user throttling  │
│  2. Budget Guard         → Hard spending limit check (HTTP 402 if over) │
│  3. Prompt Optimizer     → Whitespace, filler & dedup (code-safe)       │
│  4. Model Selector       → Strategy + capability + circuit filter       │
│  5. Exact Cache (Redis)  → User-scoped SHA-256 fast path                │
│  6. Semantic Cache       → User-isolated embedding similarity + TTL     │
│  7. Provider Router      → OpenAI / Claude / Groq / OpenRouter failover │
│  8. Cost & Savings       → Versioned pricing + non-overlapping savings  │
│  9. Telemetry & Alerts   → PostgreSQL Request ledger + BudgetAlerts     │
└─────────────────────────────────────────────────────────────────────────┘
         │
         ▼
PostgreSQL (Prisma ORM)  +  Redis  +  Monochrome Control Plane (/dashboard)
```

---

## Local Setup & Running

### 1. Start PostgreSQL & Redis (Docker)
```powershell
docker compose up -d postgres redis
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your connection strings and provider keys:
```env
NODE_ENV=development
PORT=3001
HOST=0.0.0.0
DATABASE_URL="postgresql://admin:password123@localhost:5432/llm_optimizer?schema=public"
REDIS_URL="redis://localhost:6379"
OPENROUTER_API_KEY="sk-or-..."
GROQ_API_KEY="gsk_..."
DEFAULT_PROVIDER=openrouter
FALLBACK_PROVIDER=groq
```

### 3. Install, Sync Schema, Seed & Start
```powershell
npm install
npx prisma db push
npm run db:seed
npm run dev
```

Open **http://localhost:3001** for the dashboard or **http://localhost:3001/docs** for Swagger/OpenAPI documentation.

---

## API Reference (Authenticated via `x-api-key`)

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | PostgreSQL, Redis, and provider configuration health |
| `GET` | `/docs` | Interactive OpenAPI / Swagger UI |
| `POST` | `/api/v1/generate` | Optimized LLM generation with routing, caching, and budget checks |
| `POST` | `/api/v1/optimize/preview` | Preview prompt optimization without calling an LLM |
| `GET` | `/api/v1/requests` | Filtered, sorted, paginated Request Explorer |
| `GET` | `/api/v1/requests/export` | Export filtered request ledger as CSV |
| `GET` | `/api/v1/requests/:id` | Full request trace, cost breakdown, and routing decision |
| `GET` | `/api/v1/analytics` | Spend, savings breakdown, period comparisons, and daily series |
| `GET` | `/api/v1/analytics/export` | Export daily analytics summary as CSV |
| `GET/POST/DELETE` | `/api/v1/keys` | Issue, list, and revoke SHA-256 hashed API keys |
| `GET/DELETE/PATCH` | `/api/v1/cache` | Inspect cache entries, clear cache, or update TTL/threshold |
| `GET/POST/PATCH` | `/api/v1/providers` | Inspect provider status, test connectivity, toggle, or reset circuit |
| `GET/PATCH` | `/api/v1/routing/config` | View model capability matrix and update default routing strategy |
| `GET/POST/PATCH/DELETE` | `/api/v1/budgets` | Manage spending budgets and acknowledge alerts |

---

## Verification & Docker

```powershell
# TypeScript & Production Build
npm run typecheck
npm run build

# Unit & Integration Tests
npm test

# Full Containerized Stack
docker compose up --build -d
```
