'use strict';

/**
 * Centralized error handler middleware.
 * Must be the LAST middleware registered in Express.
 */
function errorHandler(err, req, res, _next) {
  console.error('[ErrorHandler]', {
    message: err.message,
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined,
    url: req.originalUrl,
    method: req.method,
  });

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    return res.status(400).json({
      error: 'Validation error',
      details: Object.values(err.errors).map((e) => e.message),
    });
  }

  // Mongoose duplicate key (shouldn't normally reach here — caught in service layer)
  if (err.code === 11000) {
    return res.status(409).json({ error: 'Resource already exists' });
  }

  // Generic internal server error
  const statusCode = err.statusCode || err.status || 500;
  return res.status(statusCode).json({
    error: process.env.NODE_ENV === 'production' ? 'Internal server error' : err.message,
  });
}

module.exports = errorHandler;
