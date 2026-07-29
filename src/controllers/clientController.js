'use strict';

const Joi = require('joi');
const { registerClient } = require('../services/clientService');

// Input validation schema for client registration
const registerSchema = Joi.object({
  clientId: Joi.string()
    .min(3)
    .max(128)
    .pattern(/^[a-zA-Z0-9_-]+$/)
    .required()
    .messages({
      'string.pattern.base': 'clientId may only contain letters, digits, hyphens, and underscores',
      'any.required': 'clientId is required',
    }),
  apiKey: Joi.string()
    .min(8)
    .max(256)
    .required()
    .messages({
      'string.min': 'apiKey must be at least 8 characters',
      'any.required': 'apiKey is required',
    }),
  maxRequests: Joi.number()
    .integer()
    .min(1)
    .max(1_000_000)
    .required()
    .messages({
      'any.required': 'maxRequests is required',
      'number.base': 'maxRequests must be an integer',
    }),
  windowSeconds: Joi.number()
    .integer()
    .min(1)
    .max(86400)
    .required()
    .messages({
      'any.required': 'windowSeconds is required',
      'number.base': 'windowSeconds must be an integer',
    }),
});

/**
 * POST /api/v1/clients
 * Registers a new API client with a hashed apiKey.
 * Returns 201 with client config — apiKey is NEVER returned.
 */
async function createClient(req, res, next) {
  try {
    // 1. Validate input
    const { error, value } = registerSchema.validate(req.body, { abortEarly: false });
    if (error) {
      return res.status(400).json({
        error: 'Validation failed',
        details: error.details.map((d) => d.message),
      });
    }

    // 2. Register (hashes apiKey internally)
    const result = await registerClient(value);

    // 3. Return 201 — no apiKey in response
    return res.status(201).json(result);
  } catch (err) {
    if (err.code === 'DUPLICATE') {
      return res.status(409).json({ error: err.message });
    }
    next(err);
  }
}

module.exports = { createClient };
