'use strict';

const fs = require('fs');
const path = require('path');
const { getRedisClient } = require('../config/redis');
const config = require('../config/env');

// Load the Lua script once at module load time
const LUA_SCRIPT = fs.readFileSync(
  path.join(__dirname, '../scripts/tokenBucket.lua'),
  'utf8'
);

// Cache the SHA of the loaded Lua script for EVALSHA (faster than EVAL on repeat calls)
let luaSha = null;

/**
 * Preloads the Lua script into Redis and caches the SHA.
 * Called during application startup.
 */
async function loadLuaScript() {
  const redis = getRedisClient();
  luaSha = await redis.script('LOAD', LUA_SCRIPT);
  console.log(`[RateLimitService] Lua script loaded, SHA: ${luaSha}`);
}

/**
 * Executes the Token Bucket algorithm atomically via the pre-loaded Lua script.
 *
 * @param {string} clientId      - API client identifier
 * @param {string} reqPath       - The path/resource being rate-limited
 * @param {Object} clientConfig  - { maxRequests: number, windowSeconds: number }
 * @returns {Object} result
 *   @returns {boolean} result.allowed         - Whether the request is permitted
 *   @returns {number}  result.remaining       - Tokens remaining after this request
 *   @returns {string}  result.resetTime       - ISO 8601 datetime when bucket resets
 *   @returns {number}  result.retryAfter      - Seconds to wait if denied (0 if allowed)
 */
async function checkRateLimit(clientId, reqPath, clientConfig) {
  const redis = getRedisClient();

  const redisKey    = `ratelimit:${clientId}:${reqPath}`;
  const maxRequests = clientConfig.maxRequests   || config.defaultMaxRequests;
  const windowSecs  = clientConfig.windowSeconds || config.defaultWindowSeconds;
  const nowMs       = Date.now();

  let result;

  try {
    // Use EVALSHA if the script is preloaded, fall back to EVAL on NOSCRIPT error
    if (luaSha) {
      try {
        result = await redis.evalsha(luaSha, 1, redisKey, maxRequests, windowSecs, nowMs);
      } catch (err) {
        if (err.message && err.message.startsWith('NOSCRIPT')) {
          // Script was evicted; reload and retry
          luaSha = await redis.script('LOAD', LUA_SCRIPT);
          result = await redis.evalsha(luaSha, 1, redisKey, maxRequests, windowSecs, nowMs);
        } else {
          throw err;
        }
      }
    } else {
      result = await redis.eval(LUA_SCRIPT, 1, redisKey, maxRequests, windowSecs, nowMs);
    }
  } catch (err) {
    console.error('[RateLimitService] Redis eval error:', err.message);
    // Fail-open: allow the request if Redis is temporarily unavailable
    return {
      allowed: true,
      remaining: maxRequests,
      resetTime: new Date(nowMs + windowSecs * 1000).toISOString(),
      retryAfter: 0,
    };
  }

  // result = [allowed(0|1), remaining(int), resetTimeMs(int), retryAfterMs(int)]
  const [allowedInt, remaining, resetTimeMs, retryAfterMs] = result;
  const allowed = allowedInt === 1;

  return {
    allowed,
    remaining: Number(remaining),
    resetTime: new Date(Number(resetTimeMs)).toISOString(),
    retryAfter: Math.ceil(Number(retryAfterMs) / 1000), // convert ms → seconds
  };
}

/**
 * Clears the Redis state for a given client + path.
 * Useful in tests to reset bucket state between test cases.
 */
async function clearRateLimitState(clientId, reqPath) {
  const redis = getRedisClient();
  await redis.del(`ratelimit:${clientId}:${reqPath}`);
}

module.exports = { loadLuaScript, checkRateLimit, clearRateLimitState };
