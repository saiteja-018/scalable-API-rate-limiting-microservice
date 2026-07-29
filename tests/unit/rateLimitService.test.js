'use strict';

/**
 * Unit Tests — rateLimitService.js
 * 
 * The Redis client is mocked using ioredis-mock so no live Redis is needed.
 * The Lua script is NOT executed by ioredis-mock; instead we test the service
 * contract by mocking the eval/evalsha calls with controlled return values.
 */

// ─── Mock ioredis before requiring the service ────────────────────────────────
jest.mock('ioredis', () => {
  const RedisMock = require('ioredis-mock');
  return RedisMock;
});

// Re-require after mock is in place
const { checkRateLimit, loadLuaScript, clearRateLimitState } = require('../../src/services/rateLimitService');
const { getRedisClient } = require('../../src/config/redis');

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Patches the Redis client's eval/evalsha to return a controlled Lua result.
 * result format: [allowed(0|1), remaining, resetTimeMs, retryAfterMs]
 */
function mockLuaResult(result) {
  const redis = getRedisClient();
  redis.evalsha = jest.fn().mockResolvedValue(result);
  redis.eval    = jest.fn().mockResolvedValue(result);
}

const CLIENT_ID = 'test-client';
const PATH      = '/api/test';
const FULL_CONFIG = { maxRequests: 10, windowSeconds: 60 };
const NOW_MS    = Date.now();
const RESET_MS  = NOW_MS + 60_000;

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('rateLimitService — Token Bucket logic', () => {
  beforeAll(async () => {
    // Pre-load Lua SHA (mocked, but initialises luaSha variable)
    const redis = getRedisClient();
    redis.script = jest.fn().mockResolvedValue('fakeSHA123');
    await loadLuaScript();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test('allows request when bucket is full (10 tokens remaining)', async () => {
    // Lua returns: allowed=1, remaining=9, resetTimeMs, retryAfterMs=0
    mockLuaResult([1, 9, RESET_MS, 0]);

    const result = await checkRateLimit(CLIENT_ID, PATH, FULL_CONFIG);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(9);
    expect(result.retryAfter).toBe(0);
    expect(result.resetTime).toBeDefined();
    expect(() => new Date(result.resetTime)).not.toThrow();
  });

  test('allows request when bucket has exactly 1 token left', async () => {
    // After consuming the last token: remaining=0
    mockLuaResult([1, 0, RESET_MS, 0]);

    const result = await checkRateLimit(CLIENT_ID, PATH, FULL_CONFIG);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(0);
  });

  test('rejects request when bucket is empty', async () => {
    // Lua returns: allowed=0, remaining=0, resetTimeMs, retryAfterMs=5000
    mockLuaResult([0, 0, RESET_MS, 5000]);

    const result = await checkRateLimit(CLIENT_ID, PATH, FULL_CONFIG);

    expect(result.allowed).toBe(false);
    expect(result.remaining).toBe(0);
    expect(result.retryAfter).toBe(5);   // 5000ms → 5s
    expect(result.resetTime).toBeDefined();
  });

  test('returns correct retryAfter rounded up to nearest second', async () => {
    // 500 ms → should ceil to 1 second
    mockLuaResult([0, 0, RESET_MS, 500]);

    const result = await checkRateLimit(CLIENT_ID, PATH, FULL_CONFIG);

    expect(result.allowed).toBe(false);
    expect(result.retryAfter).toBe(1);
  });

  test('partial refill scenario — bucket has 5 of 10 tokens', async () => {
    // Simulate half-filled bucket
    mockLuaResult([1, 4, RESET_MS, 0]);

    const result = await checkRateLimit(CLIENT_ID, PATH, FULL_CONFIG);

    expect(result.allowed).toBe(true);
    expect(result.remaining).toBe(4);
  });

  test('resetTime is a valid ISO 8601 string', async () => {
    const futureMs = Date.now() + 30_000;
    mockLuaResult([1, 5, futureMs, 0]);

    const result = await checkRateLimit(CLIENT_ID, PATH, FULL_CONFIG);

    expect(typeof result.resetTime).toBe('string');
    expect(result.resetTime).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  test('fails open (allows request) when Redis throws an error', async () => {
    const redis = getRedisClient();
    redis.evalsha = jest.fn().mockRejectedValue(new Error('Redis connection refused'));
    redis.eval    = jest.fn().mockRejectedValue(new Error('Redis connection refused'));

    const result = await checkRateLimit(CLIENT_ID, PATH, FULL_CONFIG);

    // Fail-open: should allow even when Redis is down
    expect(result.allowed).toBe(true);
  });

  test('uses DEFAULT config values when no client config provided', async () => {
    mockLuaResult([1, 99, RESET_MS, 0]);

    // Pass empty config — service should fall back to env defaults
    const result = await checkRateLimit(CLIENT_ID, PATH, {});

    expect(result.allowed).toBe(true);
  });

  test('concurrent requests — bucket enforces limits atomically', async () => {
    // Simulate 10 concurrent calls: first 5 allowed, last 5 denied
    const redis = getRedisClient();
    let callCount = 0;
    redis.evalsha = jest.fn().mockImplementation(() => {
      callCount++;
      if (callCount <= 5) {
        return Promise.resolve([1, 5 - callCount, RESET_MS, 0]);
      } else {
        return Promise.resolve([0, 0, RESET_MS, 3000]);
      }
    });

    const promises = Array.from({ length: 10 }, () =>
      checkRateLimit(CLIENT_ID, PATH, { maxRequests: 5, windowSeconds: 60 })
    );
    const results = await Promise.all(promises);

    const allowed = results.filter((r) => r.allowed).length;
    const denied  = results.filter((r) => !r.allowed).length;

    expect(allowed).toBe(5);
    expect(denied).toBe(5);
  });

  test('NOSCRIPT error triggers script reload and retries', async () => {
    const redis = getRedisClient();
    let callCount = 0;
    redis.evalsha = jest.fn().mockImplementation(() => {
      callCount++;
      if (callCount === 1) {
        return Promise.reject(Object.assign(new Error('NOSCRIPT No matching script'), {}));
      }
      return Promise.resolve([1, 9, RESET_MS, 0]);
    });
    redis.script = jest.fn().mockResolvedValue('newSHA456');

    const result = await checkRateLimit(CLIENT_ID, PATH, FULL_CONFIG);

    expect(result.allowed).toBe(true);
    expect(redis.script).toHaveBeenCalledWith('LOAD', expect.any(String));
  });
});
