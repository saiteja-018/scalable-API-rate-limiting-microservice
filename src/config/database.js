'use strict';

const mongoose = require('mongoose');
const config = require('./env');

let isConnected = false;

/**
 * Establishes a Mongoose connection to MongoDB.
 * Implements retry logic for container startup sequencing.
 */
async function connectDatabase(retries = 10, intervalMs = 3000) {
  if (isConnected) return;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await mongoose.connect(config.mongoUri, {
        serverSelectionTimeoutMS: 5000,
        socketTimeoutMS: 45000,
      });

      isConnected = true;
      console.log(`[MongoDB] Connected to ${config.mongoUri}`);

      mongoose.connection.on('error', (err) => {
        console.error('[MongoDB] Runtime error:', err.message);
        isConnected = false;
      });

      mongoose.connection.on('disconnected', () => {
        console.warn('[MongoDB] Disconnected');
        isConnected = false;
      });

      return;
    } catch (err) {
      console.warn(`[MongoDB] Connection attempt ${attempt}/${retries} failed: ${err.message}`);
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      } else {
        throw new Error(`[MongoDB] Could not connect after ${retries} attempts: ${err.message}`);
      }
    }
  }
}

/**
 * Gracefully close the MongoDB connection (called on SIGTERM).
 */
async function closeDatabase() {
  if (isConnected) {
    await mongoose.connection.close();
    isConnected = false;
    console.log('[MongoDB] Connection closed gracefully');
  }
}

module.exports = { connectDatabase, closeDatabase };
