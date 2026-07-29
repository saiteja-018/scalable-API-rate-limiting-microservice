'use strict';

const Joi = require('joi');
const { getClientConfig } = require('../services/clientService');
const { checkRateLimit } = require('../services/rateLimitService');
const config = require('../config/env');

// Input validation schema for rate-limit check
const checkSchema = Joi.object({
  clientId: Joi.string().min(1).max(128).required().messages({
    'any.required': 'clientId is required',
    'string.empty': 'clientId must not be empty',
  }),
  path: Joi.string().min(1).max(512).required().messages({
    'any.required': 'path is required',
    'string.empty': 'path must not be empty',
  }),
});

/**
 * POST /api/v1/ratelimit/check
 *
 * Checks whether a request from a given clientId to a given path is within limits.
 *
 * Success (200):
 *   { allowed: true, remainingRequests: N, resetTime: "<ISO 8601>" }
 *
 * Rate limited (429):
 *   { allowed: false, retryAfter: N, resetTime: "<ISO 8601>" }
 *
 * Validation error (400):
 *   { error: "...", details: [...] }
 */
async function checkLimit(req, res, next) {
  try {
    // 1. Validate payload
    const { error, value } = checkSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        error: 'Validation failed',
        details: error.details.map((d) => d.message),
      });
    }

    const { clientId, path: reqPath } = value;

    // 2. Fetch client config (cache-aside: Redis → MongoDB → defaults)
    let clientConfig = await getClientConfig(clientId);

    if (!clientConfig) {
      // Use environment-configured defaults for unknown clients
      clientConfig = {
        maxRequests: config.defaultMaxRequests,
        windowSeconds: config.defaultWindowSeconds,
      };
    }

    // 3. Run atomic Token Bucket check
    const result = await checkRateLimit(clientId, reqPath, clientConfig);

    if (result.allowed) {
      return res.status(200).json({
        allowed: true,
        remainingRequests: result.remaining,
        resetTime: result.resetTime,
      });
    } else {
      // RFC 6585: include Retry-After header (in seconds)
      res.set('Retry-After', String(result.retryAfter));
      return res.status(429).json({
        allowed: false,
        retryAfter: result.retryAfter,
        resetTime: result.resetTime,
      });
    }
  } catch (err) {
    next(err);
  }
}

module.exports = { checkLimit };
