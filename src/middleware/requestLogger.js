'use strict';

const morgan = require('morgan');

/**
 * HTTP request logger using Morgan.
 * - 'dev' format in development (coloured, concise)
 * - 'combined' format in production (Apache-style, for log aggregators)
 */
const requestLogger = morgan(
  process.env.NODE_ENV === 'production' ? 'combined' : 'dev'
);

module.exports = requestLogger;
