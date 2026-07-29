'use strict';

require('dotenv').config();

const { createApp } = require('./app');
const { connectDatabase, closeDatabase } = require('./config/database');
const { getRedisClient, closeRedis } = require('./config/redis');
const { loadLuaScript } = require('./services/rateLimitService');
const config = require('./config/env');

async function start() {
  console.log('[Server] Starting rate-limiting microservice…');

  // 1. Connect to MongoDB
  await connectDatabase();

  // 2. Ensure Redis is ready
  const redis = getRedisClient();
  await redis.ping(); // throws if Redis is unreachable
  console.log('[Server] Redis ping successful');

  // 3. Pre-load the Lua script into Redis (EVALSHA is faster than EVAL)
  await loadLuaScript();

  // 4. Start Express
  const app = createApp();
  const server = app.listen(config.port, () => {
    console.log(`[Server] Listening on port ${config.port} (${config.nodeEnv})`);
  });

  // ─── Graceful Shutdown ───────────────────────────────────────────────────
  const shutdown = async (signal) => {
    console.log(`\n[Server] ${signal} received — shutting down gracefully…`);

    server.close(async () => {
      try {
        await closeDatabase();
        await closeRedis();
        console.log('[Server] Graceful shutdown complete');
        process.exit(0);
      } catch (err) {
        console.error('[Server] Error during shutdown:', err.message);
        process.exit(1);
      }
    });

    // Force exit if graceful shutdown takes too long
    setTimeout(() => {
      console.error('[Server] Forced exit after timeout');
      process.exit(1);
    }, 10000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));

  process.on('unhandledRejection', (reason) => {
    console.error('[Server] Unhandled rejection:', reason);
  });

  process.on('uncaughtException', (err) => {
    console.error('[Server] Uncaught exception:', err.message);
    process.exit(1);
  });
}

start().catch((err) => {
  console.error('[Server] Fatal startup error:', err.message);
  process.exit(1);
});
