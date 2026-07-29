'use strict';

const Redis = require('ioredis');
const config = require('./env');

let redisClient = null;

/**
 * Returns (and lazily creates) the ioredis singleton.
 * Supports retryStrategy for production resilience.
 */
function getRedisClient() {
  if (redisClient) return redisClient;

  redisClient = new Redis(config.redisUrl, {
    // Exponential backoff, cap at 10 s, give up after 20 attempts
    retryStrategy(times) {
      if (times > 20) {
        console.error('[Redis] Max retry attempts reached. Giving up.');
        return null; // stop retrying
      }
      const delay = Math.min(times * 100, 10000);
      console.warn(`[Redis] Reconnecting in ${delay}ms (attempt ${times})…`);
      return delay;
    },
    enableReadyCheck: true,
    maxRetriesPerRequest: 3,
    lazyConnect: false,
  });

  redisClient.on('connect', () => console.log('[Redis] Connection established'));
  redisClient.on('ready',   () => console.log('[Redis] Client ready'));
  redisClient.on('error',   (err) => console.error('[Redis] Error:', err.message));
  redisClient.on('close',   () => console.warn('[Redis] Connection closed'));

  return redisClient;
}

/**
 * Gracefully close the Redis connection (called on SIGTERM).
 */
async function closeRedis() {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
    console.log('[Redis] Connection closed gracefully');
  }
}

module.exports = { getRedisClient, closeRedis };
