import { defineConfig } from 'vitest/config';

// Independent of vite.config.ts: an invalid ambient PORT must not break the test run.
export default defineConfig({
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
