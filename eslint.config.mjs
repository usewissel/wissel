import config from '@urapps/eslint-config';
import { defineConfig } from 'eslint/config';

const sdkStandsAlone = {
  regex: '^@wissel/desktop(/|$)|(^|/)apps/',
  message: 'The SDK depends on nothing in the app (ADR-0006).',
};

export default defineConfig(
  config,
  {
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['packages/sdk/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [sdkStandsAlone] }],
    },
  },
  {
    files: ['packages/sdk/src/**'],
    ignores: [
      'packages/sdk/src/schemas.ts',
      'packages/sdk/src/schemas/**',
      'packages/sdk/src/testing/**',
      'packages/sdk/src/**/*.test.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            sdkStandsAlone,
            {
              regex: '^zod(/|$)|(^|/)(schemas|testing)(\\.js$|/)',
              allowTypeImports: true,
              message: 'What a plugin bundles imports zod, the schemas and the stand-in context only as types.',
            },
          ],
        },
      ],
    },
  },
  { ignores: ['**/out/', '**/dist/'] }
);
