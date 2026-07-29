'use strict';

const express = require('express');
const requestLogger = require('./middleware/requestLogger');
const errorHandler = require('./middleware/errorHandler');
const { createClient } = require('./controllers/clientController');
const { checkLimit } = require('./controllers/rateLimitController');

function createApp() {
  const app = express();

  // ─── Global Middleware ─────────────────────────────────────────────────────
  app.use(express.json({ limit: '10kb' }));
  app.use(express.urlencoded({ extended: false }));
  app.use(requestLogger);

  // ─── Health Check ──────────────────────────────────────────────────────────
  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'rate-limiting-microservice',
      timestamp: new Date().toISOString(),
    });
  });

  // ─── API Routes ────────────────────────────────────────────────────────────
  // Client registration
  app.post('/api/v1/clients', createClient);

  // Rate limit check
  app.post('/api/v1/ratelimit/check', checkLimit);

  // ─── 404 Handler ──────────────────────────────────────────────────────────
  app.use((_req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  // ─── Centralized Error Handler ─────────────────────────────────────────────
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
