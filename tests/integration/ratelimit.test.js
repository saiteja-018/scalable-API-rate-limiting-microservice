'use strict';

/**
 * Integration Tests — POST /api/v1/ratelimit/check
 *
 * Requires live MongoDB + Redis (docker-compose or local services).
 * Tests the full request path including the Lua Token Bucket algorithm.
 */

const request = require('supertest');
const { createApp } = require('../../src/app');
const { connectDatabase, closeDatabase } = require('../../src/config/database');
const { getRedisClient, closeRedis } = require('../../src/config/redis');
const { loadLuaScript, clearRateLimitState } = require('../../src/services/rateLimitService');
const Client = require('../../src/models/Client');

let app;

// ─── Setup / Teardown ────────────────────────────────────────────────────────

beforeAll(async () => {
  await connectDatabase();
  const redis = getRedisClient();
  await redis.ping();
  await loadLuaScript();
  app = createApp();
});

afterAll(async () => {
  await closeDatabase();
  await closeRedis();
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function registerTestClient(clientId, maxRequests = 5, windowSeconds = 60) {
  await Client.deleteOne({ clientId });
  // Also clear any existing Redis state for this client
  await clearRateLimitState(clientId, '/api/test');

  await request(app)
    .post('/api/v1/clients')
    .send({
      clientId,
      apiKey:        `testkey-${clientId}-${Date.now()}`,
      maxRequests,
      windowSeconds,
    })
    .expect(201);
}

// Returns a supertest Test object (NOT awaited) so callers can chain .expect()
// e.g.: const res = await checkLimit(clientId).expect(200)
function checkLimit(clientId, path = '/api/test') {
  return request(app)
    .post('/api/v1/ratelimit/check')
    .send({ clientId, path });
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('POST /api/v1/ratelimit/check — Rate Limit Enforcement', () => {
  // ── Validation ─────────────────────────────────────────────────────────────
  describe('Input Validation', () => {
    test('400: missing clientId', async () => {
      const res = await request(app)
        .post('/api/v1/ratelimit/check')
        .send({ path: '/api/test' })
        .expect(400);

      expect(res.body.error).toBe('Validation failed');
    });

    test('400: missing path', async () => {
      const res = await request(app)
        .post('/api/v1/ratelimit/check')
        .send({ clientId: 'some-client' })
        .expect(400);

      expect(res.body.error).toBe('Validation failed');
    });

    test('400: empty body', async () => {
      const res = await request(app)
        .post('/api/v1/ratelimit/check')
        .send({})
        .expect(400);

      expect(res.body.error).toBe('Validation failed');
    });

    test('400: clientId is not a string', async () => {
      const res = await request(app)
        .post('/api/v1/ratelimit/check')
        .send({ clientId: 12345, path: '/api/test' })
        .expect(400);

      expect(res.body.error).toBeDefined();
    });
  });

  // ── Basic Allowing ─────────────────────────────────────────────────────────
  describe('Allowing Requests', () => {
    test('200: allows request for registered client', async () => {
      await registerTestClient('allow-test-client', 10, 60);

      const res = await checkLimit('allow-test-client').expect(200);

      expect(res.body.allowed).toBe(true);
      expect(typeof res.body.remainingRequests).toBe('number');
      expect(res.body.remainingRequests).toBeGreaterThanOrEqual(0);
      expect(res.body.resetTime).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    });

    test('200: allows request for UNKNOWN client using env defaults', async () => {
      // No client registered — service should use DEFAULT_RATE_LIMIT_* env vars
      await clearRateLimitState('unknown-client-xyz', '/api/test');

      const res = await checkLimit('unknown-client-xyz').expect(200);

      expect(res.body.allowed).toBe(true);
    });

    test('200: remainingRequests decrements with each request', async () => {
      const clientId = 'decrement-test-client';
      await registerTestClient(clientId, 5, 60);

      const first  = await checkLimit(clientId).expect(200);
      const second = await checkLimit(clientId).expect(200);

      expect(second.body.remainingRequests).toBeLessThan(first.body.remainingRequests);
    });
  });

  // ── Blocking ───────────────────────────────────────────────────────────────
  describe('Blocking Requests (Rate Limit Enforcement)', () => {
    test('429: blocks exactly when limit is exceeded', async () => {
      const clientId    = 'limit-enforcement-client';
      const maxRequests = 5;
      await registerTestClient(clientId, maxRequests, 60);

      // Fire maxRequests — all should succeed
      for (let i = 0; i < maxRequests; i++) {
        await checkLimit(clientId).expect(200);
      }

      // The very next request must be rejected
      const res = await checkLimit(clientId).expect(429);

      expect(res.body.allowed).toBe(false);
      expect(typeof res.body.retryAfter).toBe('number');
      expect(res.body.retryAfter).toBeGreaterThan(0);
      expect(res.body.resetTime).toBeDefined();
    });

    test('429: includes Retry-After header', async () => {
      const clientId = 'retry-after-header-client';
      await registerTestClient(clientId, 1, 60);

      await checkLimit(clientId).expect(200);
      const res = await checkLimit(clientId).expect(429);

      expect(res.headers['retry-after']).toBeDefined();
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
    });

    test('429: response body matches contract schema', async () => {
      const clientId = 'schema-check-client';
      await registerTestClient(clientId, 2, 60);

      await checkLimit(clientId).expect(200);
      await checkLimit(clientId).expect(200);
      const res = await checkLimit(clientId).expect(429);

      expect(res.body).toHaveProperty('allowed', false);
      expect(res.body).toHaveProperty('retryAfter');
      expect(res.body).toHaveProperty('resetTime');
      expect(typeof res.body.retryAfter).toBe('number');
      expect(typeof res.body.resetTime).toBe('string');
    });

    test('200 response body matches contract schema', async () => {
      const clientId = 'schema-200-client';
      await registerTestClient(clientId, 10, 60);

      const res = await checkLimit(clientId).expect(200);

      expect(res.body).toHaveProperty('allowed', true);
      expect(res.body).toHaveProperty('remainingRequests');
      expect(res.body).toHaveProperty('resetTime');
      expect(typeof res.body.remainingRequests).toBe('number');
      expect(typeof res.body.resetTime).toBe('string');
    });
  });

  // ── Concurrency / Race Condition ──────────────────────────────────────────
  describe('Concurrency — Race Condition Prevention', () => {
    test('10 concurrent requests to limit=5 client: exactly 5 allowed, 5 denied', async () => {
      const clientId    = 'concurrency-test-client';
      const maxRequests = 5;
      await registerTestClient(clientId, maxRequests, 60);

      // Fire all 10 simultaneously using Promise.all
      const responses = await Promise.all(
        Array.from({ length: 10 }, () => checkLimit(clientId))
      );

      const allowed = responses.filter((r) => r.status === 200).length;
      const denied  = responses.filter((r) => r.status === 429).length;

      expect(allowed).toBe(5);
      expect(denied).toBe(5);
    }, 15_000 /* generous timeout for concurrent requests */);
  });

  // ── Path Isolation ─────────────────────────────────────────────────────────
  describe('Path Isolation', () => {
    test('rate limits are tracked independently per path', async () => {
      const clientId = 'path-isolation-client';
      await registerTestClient(clientId, 2, 60);
      await clearRateLimitState(clientId, '/api/endpoint-a');
      await clearRateLimitState(clientId, '/api/endpoint-b');

      // Exhaust path A
      await request(app).post('/api/v1/ratelimit/check').send({ clientId, path: '/api/endpoint-a' }).expect(200);
      await request(app).post('/api/v1/ratelimit/check').send({ clientId, path: '/api/endpoint-a' }).expect(200);
      await request(app).post('/api/v1/ratelimit/check').send({ clientId, path: '/api/endpoint-a' }).expect(429);

      // Path B should still be open
      const resB = await request(app)
        .post('/api/v1/ratelimit/check')
        .send({ clientId, path: '/api/endpoint-b' })
        .expect(200);

      expect(resB.body.allowed).toBe(true);
    });
  });
});
