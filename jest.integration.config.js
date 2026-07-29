/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/tests/integration/**/*.test.js'],

  // Runs BEFORE test framework and test files are loaded.
  // Sets environment variables so config modules read the right values.
  setupFiles: ['./tests/integration/jest.setup.js'],

  verbose: true,
  testTimeout: 30000,
  runInBand: true,   // integration tests must run serially (shared DB state)
  forceExit: true,

  collectCoverageFrom: ['src/**/*.js', '!src/server.js'],
  coverageReporters: ['text', 'lcov'],
};
