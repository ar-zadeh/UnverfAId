import { defineConfig } from 'vitest/config';

// Independent of vite.config.ts: an invalid ambient PORT must not break the test run.
// envDir: false stops Vite from loading .env, .env.local, .env.test and .env.test.local
// into import.meta.env and process.env, so Project-root values never reach test workers.
export default defineConfig({
  envDir: false,
  test: {
    include: ['tests/**/*.test.ts'],
    exclude: ['node_modules/**', 'dist/**', 'build/**', '.tmp/**'],
    environment: 'node',
    passWithNoTests: false,
    testTimeout: 15_000,
    hookTimeout: 15_000,
    teardownTimeout: 15_000,
    unstubEnvs: true,
    unstubGlobals: true,
    restoreMocks: true,
    reporters: ['default', './tests/helpers/require-tests-reporter.ts'],
  },
});
