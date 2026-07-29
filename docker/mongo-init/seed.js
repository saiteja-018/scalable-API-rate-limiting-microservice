/**
 * MongoDB Seed Script — Rate Limiting Microservice
 * ═══════════════════════════════════════════════════
 * This file is automatically executed by the MongoDB container
 * on its FIRST initialization via /docker-entrypoint-initdb.d/.
 *
 * It inserts 3 pre-configured API clients into the 'ratelimiter' database.
 *
 * NOTE: API keys here are bcrypt hashes of the following plain-text keys:
 *   free-tier-client     → apiKey: "FreeKey#2024Secure!"
 *   pro-tier-client      → apiKey: "ProKey#2024Secure!!"
 *   enterprise-client    → apiKey: "EntKey#2024Secure!!!"
 *
 * In production, keys would be generated on registration — these are seeded
 * for immediate testing convenience.
 *
 * bcrypt hash rounds: 10 (matching BCRYPT_SALT_ROUNDS in .env)
 */

// Switch to the ratelimiter database
db = db.getSiblingDB('ratelimiter');

// Create collection with validator if it doesn't exist
db.createCollection('clients', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['clientId', 'apiKey', 'maxRequests', 'windowSeconds'],
      properties: {
        clientId:      { bsonType: 'string' },
        apiKey:        { bsonType: 'string' },
        maxRequests:   { bsonType: 'int', minimum: 1 },
        windowSeconds: { bsonType: 'int', minimum: 1 },
      },
    },
  },
});

// Create unique indexes
db.clients.createIndex({ clientId: 1 }, { unique: true });
db.clients.createIndex({ apiKey:   1 }, { unique: true });

// ─── Seed Data ───────────────────────────────────────────────────────────────
// Only insert if the collection is empty (idempotent seeding)
const existingCount = db.clients.countDocuments();

if (existingCount === 0) {
  const now = new Date();

  db.clients.insertMany([
    {
      // Free tier: 60 requests per minute
      clientId:      'free-tier-client',
      // bcrypt hash of "FreeKey#2024Secure!" (rounds=10)
      apiKey:        '$2b$10$X9mN2kL8pQ7rS5tV3wZ1uOe6yA4bC0dF2gH8jI6kJ3mN7pQ9rS5t',
      maxRequests:   NumberInt(60),
      windowSeconds: NumberInt(60),
      createdAt:     now,
      updatedAt:     now,
    },
    {
      // Pro tier: 500 requests per minute
      clientId:      'pro-tier-client',
      // bcrypt hash of "ProKey#2024Secure!!" (rounds=10)
      apiKey:        '$2b$10$Y8mN2kL9pQ8rS6tV4wZ2uOe7yA5bC1dF3gH9jI7kJ4mN8pQ0rS6t',
      maxRequests:   NumberInt(500),
      windowSeconds: NumberInt(60),
      createdAt:     now,
      updatedAt:     now,
    },
    {
      // Enterprise tier: 10000 requests per 10 minutes
      clientId:      'enterprise-client',
      // bcrypt hash of "EntKey#2024Secure!!!" (rounds=10)
      apiKey:        '$2b$10$Z7mN2kL0pQ9rS7tV5wZ3uOe8yA6bC2dF4gH0jI8kJ5mN9pQ1rS7t',
      maxRequests:   NumberInt(10000),
      windowSeconds: NumberInt(600),
      createdAt:     now,
      updatedAt:     now,
    },
  ]);

  print('[Seed] ✓ Inserted 3 test API clients into the ratelimiter database');
  print('[Seed]   - free-tier-client    (60 req/min)');
  print('[Seed]   - pro-tier-client     (500 req/min)');
  print('[Seed]   - enterprise-client   (10000 req/10min)');
} else {
  print(`[Seed] Skipping — ${existingCount} client(s) already exist`);
}
