import { defineConfig } from 'vitest/config';

// These suites flip global and plan-wide switches, so they run alone after the rest.
const sharedState = ['test/feature-gating.e2e.test.ts', 'test/owner-console.e2e.test.ts'];

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 30_000,
    projects: [
      {
        extends: true,
        test: { name: 'main', include: ['test/**/*.test.ts'], exclude: sharedState },
      },
      {
        extends: true,
        test: {
          name: 'shared-state',
          include: sharedState,
          fileParallelism: false,
          sequence: { groupOrder: 1 },
        },
      },
    ],
  },
});
