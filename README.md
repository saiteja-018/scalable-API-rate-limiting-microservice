# 🚦 Scalable API Rate-Limiting Microservice

> A high-performance, distributed API rate-limiting microservice implementing the **Token Bucket algorithm** with atomic Redis Lua scripts, MongoDB client management, Docker multi-stage containerization, and GitHub Actions CI/CD.

[![CI/CD](https://github.com/saiteja-018/scalable-API-rate-limiting-microservice/actions/workflows/ci.yml/badge.svg)](https://github.com/saiteja-018/scalable-API-rate-limiting-microservice/actions/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/Node.js-18%2B-green?logo=node.js)](https://nodejs.org/)
[![Redis](https://img.shields.io/badge/Redis-7-red?logo=redis)](https://redis.io/)
[![MongoDB](https://img.shields.io/badge/MongoDB-7-green?logo=mongodb)](https://www.mongodb.com/)
[![Docker](https://img.shields.io/badge/Docker-multi--stage-blue?logo=docker)](https://www.docker.com/)
[![Tests](https://img.shields.io/badge/tests-35%20passing-brightgreen)](#-testing)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

---

## 📐 Architecture

```
API Gateway / Upstream Service
        │
        │  POST /api/v1/ratelimit/check
        ▼
┌─────────────────────────────────────────────────┐
│          Rate Limiting Microservice              │
│                                                  │
│  ┌──────────────┐     ┌────────────────────┐    │
│  │  REST Routes │────▶│  Joi Validation    │    │
│  │  (Express)   │     └────────┬───────────┘    │
│  └──────────────┘              │                 │
│                                ▼                 │
│              ┌─────────────────────────────┐    │
│              │     Rate Limit Service      │    │
│              │  Token Bucket (Lua/Redis)   │    │
│              └──────┬──────────────┬───────┘    │
│                     │              │             │
│          ┌──────────▼──┐  ┌────────▼──────────┐ │
│          │  MongoDB    │  │      Redis         │ │
│          │ (Persistent │  │ (Token State +     │ │
│          │  Configs)   │  │  Config Cache)     │ │
│          └─────────────┘  └────────────────────┘ │
└─────────────────────────────────────────────────┘
```

### Data Flow

```
Request → Validate (Joi) → Fetch Config (Redis Cache → MongoDB) → Token Bucket (Lua/Redis) → Response
```

- **200 OK** → `{ allowed: true, remainingRequests: N, resetTime: "..." }`
- **429 Too Many Requests** → `{ allowed: false, retryAfter: N, resetTime: "..." }` + `Retry-After` header
- **400 Bad Request** → Validation error with field-level details
- **409 Conflict** → Duplicate `clientId` on registration

---

## 🚀 Quick Start

### Prerequisites
- [Docker](https://docs.docker.com/get-docker/) ≥ 24.x
- [Docker Compose](https://docs.docker.com/compose/) ≥ 2.x

### One-command startup

```bash
git clone https://github.com/saiteja-018/scalable-API-rate-limiting-microservice
cd scalable-API-rate-limiting-microservice

# Copy environment variables
cp .env.example .env

# Build and start all services (app + MongoDB + Redis)
docker compose up --build
```

The service is available at **http://localhost:3000**

MongoDB seeds **3 test clients** automatically on first boot:

| Client ID | Max Requests | Window | Tier |
|---|---|---|---|
| `free-tier-client` | 60 | 60s | Free |
| `pro-tier-client` | 500 | 60s | Pro |
| `enterprise-client` | 10,000 | 600s | Enterprise |

---

## 📡 API Reference

### `GET /health` — Health Check

```bash
curl http://localhost:3000/health
```

**Response 200:**
```json
{
  "status": "ok",
  "service": "rate-limiting-microservice",
  "timestamp": "2024-01-15T10:30:00.000Z"
}
```

---

### `POST /api/v1/clients` — Register a Client

```bash
curl -X POST http://localhost:3000/api/v1/clients \
  -H "Content-Type: application/json" \
  -d '{
    "clientId":      "my-service",
    "apiKey":        "mySuperSecretKey123!",
    "maxRequests":   100,
    "windowSeconds": 60
  }'
```

**Response 201 (Created):**
```json
{
  "clientId":      "my-service",
  "maxRequests":   100,
  "windowSeconds": 60,
  "createdAt":     "2024-01-15T10:30:00.000Z",
  "updatedAt":     "2024-01-15T10:30:00.000Z"
}
```

> ⚠️ The `apiKey` is **bcrypt-hashed** before storage and is **never returned** in any response.

| Status | Meaning |
|---|---|
| `201` | Client registered successfully |
| `400` | Validation failure (missing fields, bad format) |
| `409` | Duplicate `clientId` or `apiKey` |

**Validation rules:**
- `clientId`: 3–128 chars, only `[a-zA-Z0-9_-]` characters
- `apiKey`: 8–256 chars
- `maxRequests`: integer 1–1,000,000
- `windowSeconds`: integer 1–86,400 (max 24 hours)

---

### `POST /api/v1/ratelimit/check` — Check Rate Limit

```bash
curl -X POST http://localhost:3000/api/v1/ratelimit/check \
  -H "Content-Type: application/json" \
  -d '{
    "clientId": "my-service",
    "path":     "/api/payments"
  }'
```

**Response 200 (Allowed):**
```json
{
  "allowed":           true,
  "remainingRequests": 99,
  "resetTime":         "2024-01-15T10:31:00.000Z"
}
```

**Response 429 (Rate Limited):**
```json
{
  "allowed":    false,
  "retryAfter": 45,
  "resetTime":  "2024-01-15T10:31:00.000Z"
}
```
> Includes `Retry-After: 45` HTTP header per [RFC 6585](https://datatracker.ietf.org/doc/html/rfc6585).

| Status | Meaning |
|---|---|
| `200` | Request allowed — consume the token |
| `429` | Rate limit exceeded — retry after N seconds |
| `400` | Missing or invalid `clientId` / `path` |

> **Unknown clients** are served using environment-configured defaults (`DEFAULT_RATE_LIMIT_*`) — no pre-registration required.

---

## 🧠 Algorithm: Token Bucket

The Token Bucket algorithm is implemented as an **atomic Lua script** executed server-side in Redis, eliminating race conditions entirely.

```
Bucket capacity:  N = maxRequests
Refill rate:      N tokens per windowSeconds
                  = N / (windowSeconds × 1000) tokens/ms

On each request:
  1. Fetch stored { tokens, lastRefillMs } from Redis hash
  2. Calculate elapsed = nowMs - lastRefillMs
  3. tokensToAdd = elapsed × refillRate
  4. tokens = min(maxRequests, tokens + tokensToAdd)
  5. If tokens ≥ 1  →  tokens -= 1, return ALLOWED
  6. If tokens < 1  →  calculate msUntilOneToken, return DENIED
  7. Persist new { tokens, lastRefillMs } with EXPIRE = windowSeconds + 1
```

### Why Lua? (Atomicity)

A naive read-modify-write in application code has a **race condition**:

```
Request A reads: tokens = 1
Request B reads: tokens = 1   ← stale read!
Request A writes: tokens = 0, ✅ allowed
Request B writes: tokens = 0, ✅ allowed  ← WRONG — both got through!
```

The Lua script runs as a **single atomic unit** inside Redis — no other command executes between the HMGET (read) and HMSET (write). This makes double-counting physically impossible.

### EVALSHA Optimization

The Lua script is uploaded to Redis once at startup via `SCRIPT LOAD` — Redis returns a 40-character SHA. All subsequent calls use `EVALSHA <sha>` instead of `EVAL <full-script>`:

- `EVAL` at 10k req/s = **25 MB/s** of script bytes on the wire
- `EVALSHA` at 10k req/s = **400 KB/s** → ~63× reduction

If Redis evicts the script (after restart/`SCRIPT FLUSH`), the `NOSCRIPT` error is caught, the script is automatically reloaded, and the request retries transparently.

### Cache-Aside Pattern

```
getClientConfig(clientId):
  1. Check Redis:  GET clientconfig:{clientId}
     HIT  → parse JSON → return (sub-millisecond)
     MISS → query MongoDB
  2. MongoDB: findOne({ clientId }).lean()
     FOUND     → write to Redis with EX 300s → return
     NOT FOUND → return null → use env defaults
```

This means MongoDB is only queried on the **first request** per client (or after 5-minute TTL expires).

### Fail-Open Design

If Redis is unavailable, `checkRateLimit()` catches the error and **allows the request** (fail-open). This prioritises service availability over enforcement during infrastructure incidents.

---

## 🗂️ Project Structure

```
scalable-API-rate-limiting-microservice/
│
├── src/
│   ├── server.js                     # Entry point — startup sequence + graceful shutdown
│   ├── app.js                        # Express factory (routes, middleware, 404/error handlers)
│   ├── config/
│   │   ├── env.js                    # Parses & validates all environment variables
│   │   ├── redis.js                  # ioredis singleton with exponential-backoff retry
│   │   └── database.js               # Mongoose connection with retry loop
│   ├── controllers/
│   │   ├── clientController.js       # POST /api/v1/clients (Joi + service call)
│   │   └── rateLimitController.js    # POST /api/v1/ratelimit/check
│   ├── services/
│   │   ├── rateLimitService.js       # EVALSHA Lua, fail-open, clearRateLimitState
│   │   └── clientService.js          # registerClient (bcrypt), getClientConfig (cache-aside)
│   ├── models/
│   │   └── Client.js                 # Mongoose schema — clientId, apiKey, maxRequests, windowSeconds
│   ├── middleware/
│   │   ├── errorHandler.js           # Centralised 4-arg error handler (last middleware)
│   │   └── requestLogger.js          # Morgan (dev/combined format by NODE_ENV)
│   └── scripts/
│       └── tokenBucket.lua           # Atomic token bucket — 74 lines, full comments
│
├── tests/
│   ├── unit/
│   │   └── rateLimitService.test.js  # 10 tests — mocked Redis (ioredis-mock), no infra
│   └── integration/
│       ├── jest.setup.js             # Overrides MONGO_URI/REDIS_URL for host-side runs
│       ├── clients.test.js           # 12 tests — real DB, full HTTP stack
│       └── ratelimit.test.js         # 13 tests — real DB + Lua, concurrency & path isolation
│
├── docker/
│   └── mongo-init/
│       └── seed.js                   # Idempotent MongoDB seed (3 tier clients)
│
├── .github/
│   └── workflows/
│       └── ci.yml                    # 2-job CI/CD: test → build+push to GHCR
│
├── Dockerfile                        # Multi-stage: builder (dev deps) → production (lean)
├── docker-compose.yml                # App + MongoDB 7 + Redis 7 with healthchecks
├── docker-compose.test.yml           # Test-only compose
├── jest.config.js                    # Unit test config (ioredis-mock)
├── jest.integration.config.js        # Integration test config (runInBand + jest.setup.js)
├── package.json                      # Dependencies + npm scripts
├── .env.example                      # Environment variable template
└── scalable-API-rate-limiting-microservice_INTERVIEW_MASTER_GUIDE.md
```

---

## 🧪 Testing

**35 tests total — all passing ✅**

| Suite | Tests | Infra needed | Speed |
|---|---|---|---|
| Unit (`npm run test:unit`) | 10 | None (ioredis-mock) | ~1.5s |
| Integration (`npm run test:integration`) | 25 | MongoDB + Redis | ~7s |

### Run Unit Tests (no Docker needed)

```bash
npm install
npm run test:unit
```

### Run Integration Tests

```bash
# Start only the infrastructure
docker compose up -d mongo redis

# Run tests (env vars auto-set by jest.setup.js)
npm run test:integration
```

### Coverage Report

```bash
npm run test:coverage
```

### What the Integration Tests Verify

| Category | Tests |
|---|---|
| Input validation (400) | Missing clientId, path, body; wrong types |
| Client registration | 201 success, hashed key, 409 duplicate, 400 validation |
| Rate limit enforcement | 200 allowed, 429 blocked, exact token depletion |
| Response contract | Body fields, types, Retry-After header |
| Concurrency | 10 simultaneous requests → exactly 5 allowed, 5 denied |
| Path isolation | `/api/endpoint-a` exhausted, `/api/endpoint-b` still open |

---

## ⚙️ Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `NODE_ENV` | `development` | Environment (`development` / `test` / `production`) |
| `MONGO_URI` | `mongodb://mongo:27017/ratelimiter` | MongoDB connection string |
| `REDIS_URL` | `redis://redis:6379` | Redis connection URL |
| `DEFAULT_RATE_LIMIT_MAX_REQUESTS` | `100` | Fallback max requests for unknown clients |
| `DEFAULT_RATE_LIMIT_WINDOW_SECONDS` | `60` | Fallback window for unknown clients |
| `CONFIG_CACHE_TTL_SECONDS` | `300` | Client config cache TTL in Redis (seconds) |
| `BCRYPT_SALT_ROUNDS` | `10` | bcrypt hashing cost factor (~100ms per hash) |

Copy `.env.example` → `.env` and adjust as needed.

---

## 🐳 Docker

### Multi-stage build

```dockerfile
# Stage 1 — builder: installs ALL deps (including jest, nodemon)
FROM node:18-alpine AS builder

# Stage 2 — production: only production deps, non-root user
FROM node:18-alpine AS production
USER node
```

**Production image**: ~50MB (Alpine base) with only runtime dependencies.

### Build manually

```bash
docker build --target production -t rate-limiter:latest .
docker images rate-limiter:latest
```

### Healthchecks

All three services declare Docker healthchecks. The app container only starts after **both MongoDB and Redis are healthy**:

```yaml
depends_on:
  mongo:
    condition: service_healthy
  redis:
    condition: service_healthy
```

---

## 🔒 Security

| Concern | Implementation |
|---|---|
| API key storage | bcrypt-hashed (rounds=10), `select: false` in schema |
| API key in responses | Never returned — stripped by `toJSON` transform |
| Payload attacks | `express.json({ limit: '10kb' })` |
| NoSQL injection | Joi validation + Mongoose regex pattern on `clientId` |
| Container security | Non-root `node` user; minimal Alpine image |
| Error information leakage | Stack traces hidden in production; generic 500 message |
| Redis memory | `maxmemory 256mb` + `allkeys-lru` eviction policy |
| Secret management | `.env` in `.gitignore`; no secrets in source |

---

## 📋 CI/CD Pipeline

The GitHub Actions workflow (`.github/workflows/ci.yml`) runs on every push and pull request to `main`:

### Job 1 — Test Suite

```
Checkout → Node 18 setup → npm ci → Start MongoDB + Redis (docker-compose) →
Wait for healthy → Unit tests → Integration tests → Coverage → Upload to Codecov →
Teardown
```

### Job 2 — Build & Push (push to `main` only, after tests pass)

```
Checkout → Docker Buildx setup → Login to GHCR →
Extract metadata (tags: latest, branch, sha) →
Build multi-platform image (linux/amd64, linux/arm64) →
Push to ghcr.io/saiteja-018/rate-limiting-microservice
```

**Image tags published:**
- `latest` — most recent commit on `main`
- `main` — branch tag
- `sha-<commit-hash>` — immutable version for rollbacks

---

## 🛠️ Local Development

```bash
npm install
npm run dev   # nodemon hot-reload on file changes
```

Start infrastructure only (MongoDB + Redis) without the app container:

```bash
docker compose up -d mongo redis
```

Then run the app locally:

```bash
node src/server.js
# or
npm run dev
```

---

## 📈 Performance Characteristics

| Metric | Value |
|---|---|
| Typical latency (cache hit) | 2–5ms |
| Typical latency (cache miss) | 10–20ms |
| Redis state per rate-limit key | 2 fields: `tokens` + `lastRefillMs` |
| Config cache TTL | 300 seconds |
| Rate-limit key auto-expiry | `windowSeconds + 1` seconds |
| Redis reconnect strategy | Exponential backoff, 100ms→10s, max 20 attempts |
| MongoDB connect retry | 10 attempts, 3s apart |

### Scaling

The application is **stateless** — no local memory for rate-limit state. All decisions go through Redis. This means:
- Add N app instances behind a load balancer → all share the same Redis → correct counting guaranteed
- Horizontal scale to handle 100k+ req/s: Redis Cluster + MongoDB read replicas

---

## 📜 License

[MIT](LICENSE)

---

## 🔗 Links

- **Repository**: [github.com/saiteja-018/scalable-API-rate-limiting-microservice](https://github.com/saiteja-018/scalable-API-rate-limiting-microservice)
- **CI/CD**: [GitHub Actions](https://github.com/saiteja-018/scalable-API-rate-limiting-microservice/actions)
- **Container Registry**: [GHCR](https://github.com/saiteja-018/scalable-API-rate-limiting-microservice/pkgs/container/rate-limiting-microservice)
