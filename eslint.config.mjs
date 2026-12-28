import { baseConfig, reactConfig } from '@scaleon/config/eslint';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '.pnpm-store/**',
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      'database/src/generated/**',
      '**/*.d.ts',
      'packages/*/src/*.js',
      'packages/*/src/*.js.map',
      '.mlai/**',
      '.tmp*/**',
      '**/*.config.*',
      'scripts/**',
    ],
  },
  ...baseConfig,
  ...reactConfig,
];
