'use strict';

const mongoose = require('mongoose');

const clientSchema = new mongoose.Schema(
  {
    /**
     * Human-readable unique identifier for the API client.
     * Examples: "stripe-webhook-service", "mobile-app-v2"
     */
    clientId: {
      type: String,
      required: [true, 'clientId is required'],
      unique: true,
      trim: true,
      minlength: [3, 'clientId must be at least 3 characters'],
      maxlength: [128, 'clientId must be at most 128 characters'],
      match: [/^[a-zA-Z0-9_-]+$/, 'clientId may only contain letters, digits, hyphens, and underscores'],
    },

    /**
     * bcrypt-hashed API key. NEVER stored or returned as plain-text.
     */
    apiKey: {
      type: String,
      required: [true, 'apiKey is required'],
      unique: true,
      select: false, // excluded from queries by default for safety
    },

    /**
     * Maximum tokens (requests) the bucket can hold.
     */
    maxRequests: {
      type: Number,
      required: [true, 'maxRequests is required'],
      min: [1, 'maxRequests must be at least 1'],
      max: [1000000, 'maxRequests must not exceed 1,000,000'],
    },

    /**
     * Time window in seconds that corresponds to the fill rate.
     * Rate = maxRequests / windowSeconds tokens per second.
     */
    windowSeconds: {
      type: Number,
      required: [true, 'windowSeconds is required'],
      min: [1, 'windowSeconds must be at least 1'],
      max: [86400, 'windowSeconds must not exceed 86400 (24 hours)'],
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

// Hide sensitive fields when serialising to JSON
clientSchema.set('toJSON', {
  transform(_doc, ret) {
    delete ret.apiKey;
    delete ret._id;
    return ret;
  },
});

const Client = mongoose.model('Client', clientSchema);

module.exports = Client;
