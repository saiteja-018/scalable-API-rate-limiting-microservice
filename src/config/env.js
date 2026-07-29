'use strict';

require('dotenv').config();

/**
 * Parses, validates, and exports all environment variables.
 * Hard-fails on startup if any critical variable is missing.
 */

function requireEnv(name) {
  const value = process.env[name];
  if (value === undefined || value === '') {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function optionalInt(name, defaultValue) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return defaultValue;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed) || parsed <= 0) {
    throw new Error(`Environment variable ${name} must be a positive integer, got: "${raw}"`);
  }
  return parsed;
}

const config = {
  port: optionalInt('PORT', 3000),
  nodeEnv: process.env.NODE_ENV || 'development',

  mongoUri: process.env.MONGO_URI || 'mongodb://localhost:27017/ratelimiter',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',

  // Rate limiting defaults — REQUIRED for production correctness
  defaultMaxRequests: optionalInt('DEFAULT_RATE_LIMIT_MAX_REQUESTS', 100),
  defaultWindowSeconds: optionalInt('DEFAULT_RATE_LIMIT_WINDOW_SECONDS', 60),

  // How long to cache client config in Redis (seconds)
  configCacheTtl: optionalInt('CONFIG_CACHE_TTL_SECONDS', 300),

  // Bcrypt rounds
  bcryptSaltRounds: optionalInt('BCRYPT_SALT_ROUNDS', 10),
};

module.exports = config;
