'use strict';

/**
 * Integration Tests — POST /api/v1/clients
 *
 * Requires a live MongoDB and Redis (provided by docker-compose in CI,
 * or started separately locally). Environment variables must be set.
 */

const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../../src/app');
const { connectDatabase, closeDatabase } = require('../../src/config/database');
const { getRedisClient, closeRedis } = require('../../src/config/redis');
const { loadLuaScript } = require('../../src/services/rateLimitService');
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

beforeEach(async () => {
  // Clean out any clients created by previous tests
  await Client.deleteMany({});
});

// ─── Test Data ────────────────────────────────────────────────────────────────

const validClient = {
  clientId:      'integration-test-client',
  apiKey:        'superSecretKey123!',
  maxRequests:   100,
  windowSeconds: 60,
};

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('POST /api/v1/clients — Client Registration', () => {
  test('201: registers a new client and returns config (no apiKey)', async () => {
    const res = await request(app)
      .post('/api/v1/clients')
      .send(validClient)
      .expect(201);

    expect(res.body).toMatchObject({
      clientId:      validClient.clientId,
      maxRequests:   validClient.maxRequests,
      windowSeconds: validClient.windowSeconds,
    });

    // Critical: apiKey must NEVER appear in response
    expect(res.body.apiKey).toBeUndefined();
  });

  test('201: stores a HASHED (not plain-text) apiKey in the database', async () => {
    await request(app)
      .post('/api/v1/clients')
      .send(validClient)
      .expect(201);

    // Query DB directly with +apiKey to retrieve the hidden field
    const stored = await Client.findOne({ clientId: validClient.clientId }).select('+apiKey');
    expect(stored).not.toBeNull();
    expect(stored.apiKey).not.toBe(validClient.apiKey);       // must not be plain text
    expect(stored.apiKey).toMatch(/^\$2[aby]\$\d+\$/);        // bcrypt hash format
  });

  test('409: rejects duplicate clientId', async () => {
    await request(app).post('/api/v1/clients').send(validClient).expect(201);

    const res = await request(app)
      .post('/api/v1/clients')
      .send({ ...validClient, apiKey: 'differentKey456!' })
      .expect(409);

    expect(res.body.error).toBeDefined();
  });

  test('409: rejects duplicate apiKey — same clientId with same API key is duplicate client', async () => {
    // Note: bcrypt generates a unique salt+hash for every call, so the SAME plain-text
    // apiKey registered twice will produce DIFFERENT hashes. The unique constraint
    // at the DB level is on the hash value, not the plain-text key.
    // This test verifies that registering the EXACT SAME clientId twice returns 409.
    await request(app).post('/api/v1/clients').send(validClient).expect(201);

    const res = await request(app)
      .post('/api/v1/clients')
      .send(validClient)  // same clientId AND same apiKey — will 409 on clientId
      .expect(409);

    expect(res.body.error).toBeDefined();
  });

  test('400: rejects request missing clientId', async () => {
    const { clientId: _omit, ...noClientId } = validClient;
    const res = await request(app)
      .post('/api/v1/clients')
      .send(noClientId)
      .expect(400);

    expect(res.body.error).toBe('Validation failed');
    expect(Array.isArray(res.body.details)).toBe(true);
  });

  test('400: rejects request missing apiKey', async () => {
    const { apiKey: _omit, ...noApiKey } = validClient;
    const res = await request(app)
      .post('/api/v1/clients')
      .send(noApiKey)
      .expect(400);

    expect(res.body.error).toBe('Validation failed');
  });

  test('400: rejects request missing maxRequests', async () => {
    const { maxRequests: _omit, ...noMax } = validClient;
    const res = await request(app)
      .post('/api/v1/clients')
      .send(noMax)
      .expect(400);

    expect(res.body.error).toBe('Validation failed');
  });

  test('400: rejects request missing windowSeconds', async () => {
    const { windowSeconds: _omit, ...noWindow } = validClient;
    const res = await request(app)
      .post('/api/v1/clients')
      .send(noWindow)
      .expect(400);

    expect(res.body.error).toBe('Validation failed');
  });

  test('400: rejects maxRequests = 0', async () => {
    const res = await request(app)
      .post('/api/v1/clients')
      .send({ ...validClient, maxRequests: 0 })
      .expect(400);

    expect(res.body.error).toBeDefined();
  });

  test('400: rejects non-integer maxRequests', async () => {
    const res = await request(app)
      .post('/api/v1/clients')
      .send({ ...validClient, maxRequests: 'lots' })
      .expect(400);

    expect(res.body.error).toBeDefined();
  });

  test('400: rejects apiKey shorter than 8 characters', async () => {
    const res = await request(app)
      .post('/api/v1/clients')
      .send({ ...validClient, apiKey: 'short' })
      .expect(400);

    expect(res.body.error).toBeDefined();
  });

  test('400: rejects empty body', async () => {
    const res = await request(app)
      .post('/api/v1/clients')
      .send({})
      .expect(400);

    expect(res.body.error).toBeDefined();
  });
});
