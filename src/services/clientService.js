'use strict';

const bcrypt = require('bcryptjs');
const Client = require('../models/Client');
const { getRedisClient } = require('../config/redis');
const config = require('../config/env');

const CONFIG_CACHE_PREFIX = 'clientconfig:';

/**
 * Registers a new API client.
 * - Hashes the apiKey with bcrypt before storing
 * - Returns the safe subset (never returns hashed key)
 *
 * @param {Object} data - { clientId, apiKey, maxRequests, windowSeconds }
 * @returns {Object} - { clientId, maxRequests, windowSeconds }
 * @throws {Error} with code 'DUPLICATE' if clientId or apiKey already exists
 */
async function registerClient({ clientId, apiKey, maxRequests, windowSeconds }) {
  const hashedKey = await bcrypt.hash(apiKey, config.bcryptSaltRounds);

  try {
    const client = await Client.create({
      clientId,
      apiKey: hashedKey,
      maxRequests,
      windowSeconds,
    });

    return {
      clientId: client.clientId,
      maxRequests: client.maxRequests,
      windowSeconds: client.windowSeconds,
    };
  } catch (err) {
    // MongoDB duplicate key error code
    if (err.code === 11000) {
      const duplicateField = err.keyPattern
        ? Object.keys(err.keyPattern)[0]
        : 'clientId or apiKey';
      const duplicateErr = new Error(`A client with this ${duplicateField} already exists`);
      duplicateErr.code = 'DUPLICATE';
      throw duplicateErr;
    }
    throw err;
  }
}

/**
 * Fetches a client's rate-limit config.
 * Implements cache-aside pattern: Redis first, fallback to MongoDB.
 *
 * @param {string} clientId
 * @returns {Object|null} - { maxRequests, windowSeconds } or null if not found
 */
async function getClientConfig(clientId) {
  const redis = getRedisClient();
  const cacheKey = `${CONFIG_CACHE_PREFIX}${clientId}`;

  // 1. Check Redis cache
  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      return JSON.parse(cached);
    }
  } catch (err) {
    console.warn('[ClientService] Redis cache read failed, falling back to DB:', err.message);
  }

  // 2. Fallback to MongoDB
  const client = await Client.findOne({ clientId }).lean();
  if (!client) {
    return null;
  }

  const configData = {
    maxRequests: client.maxRequests,
    windowSeconds: client.windowSeconds,
  };

  // 3. Write-back to cache with TTL
  try {
    await redis.set(cacheKey, JSON.stringify(configData), 'EX', config.configCacheTtl);
  } catch (err) {
    console.warn('[ClientService] Redis cache write failed:', err.message);
  }

  return configData;
}

/**
 * Removes the cached config for a client.
 * Call this after updating or deleting a client.
 */
async function invalidateClientCache(clientId) {
  const redis = getRedisClient();
  await redis.del(`${CONFIG_CACHE_PREFIX}${clientId}`);
}

module.exports = { registerClient, getClientConfig, invalidateClientCache };
