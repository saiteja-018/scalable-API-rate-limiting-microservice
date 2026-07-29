'use strict';

/**
 * Integration Test Environment Setup
 * ====================================
 * This file is loaded by Jest BEFORE any test modules are imported
 * (via jest.config.js `setupFiles`). It overrides environment variables
 * so integration tests connect to localhost instead of the Docker Compose
 * internal hostnames (mongo:27017, redis:6379).
 *
 * This allows `npm run test:integration` to work directly from the host
 * as long as `docker compose up -d mongo redis` (or equivalent) is running.
 */

// Only override if not explicitly set by the caller (e.g. CI environment)
if (!process.env.MONGO_URI || process.env.MONGO_URI.includes('mongo:27017')) {
  process.env.MONGO_URI = 'mongodb://localhost:27017/ratelimiter_test';
}
if (!process.env.REDIS_URL || process.env.REDIS_URL.includes('redis:6379')) {
  process.env.REDIS_URL = 'redis://localhost:6379';
}

// Always use test defaults for these
process.env.NODE_ENV                          = 'test';
process.env.DEFAULT_RATE_LIMIT_MAX_REQUESTS   = process.env.DEFAULT_RATE_LIMIT_MAX_REQUESTS   || '100';
process.env.DEFAULT_RATE_LIMIT_WINDOW_SECONDS = process.env.DEFAULT_RATE_LIMIT_WINDOW_SECONDS || '60';
process.env.CONFIG_CACHE_TTL_SECONDS          = process.env.CONFIG_CACHE_TTL_SECONDS          || '300';
process.env.BCRYPT_SALT_ROUNDS                = process.env.BCRYPT_SALT_ROUNDS                || '10';
process.env.PORT                              = process.env.PORT                              || '3001';
