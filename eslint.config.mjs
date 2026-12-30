import { baseConfig, reactConfig } from '@scaleos/config/eslint';

const STORAGE_MESSAGE =
  'Do not use browser storage in the web app. Session state lives in the httpOnly cookie; keep UI state in memory.';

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
  {
    files: ['apps/web/src/**/*.{ts,tsx}', 'apps/console/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: STORAGE_MESSAGE },
        { name: 'sessionStorage', message: STORAGE_MESSAGE },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'localStorage', message: STORAGE_MESSAGE },
        { object: 'window', property: 'sessionStorage', message: STORAGE_MESSAGE },
        { object: 'globalThis', property: 'localStorage', message: STORAGE_MESSAGE },
        { object: 'globalThis', property: 'sessionStorage', message: STORAGE_MESSAGE },
      ],
    },
  },
];
