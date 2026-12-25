import config from '@urapps/eslint-config';
import reactConfig from '@urapps/eslint-config/react';
import { defineConfig } from 'eslint/config';

const sdkStandsAlone = {
  regex: '^@wissel/desktop(/|$)|(^|/)apps/',
  message: 'The SDK depends on nothing in the app (ADR-0006).',
};

/**
 * The modules of the main process, each with the modules it may import (ADR-0018). A module imports no other module
 * that its row does not name.
 */
const mainModuleImports = {
  downloads: [],
  ipc: ['matching', 'plugins', 'window'],
  matching: ['plugins'],
  plugins: ['storage'],
  postprocess: [],
  runtime: ['plugins'],
  sessions: [],
  settings: [],
  storage: [],
  window: [],
};

const mainModules = Object.keys(mainModuleImports);

/** Refuses imports from the folders of `apps/desktop/src` named, which run in another process. */
function otherProcesses(...folders) {
  return {
    regex: `^(\\.\\./)+(${folders.join('|')})(/|$)`,
    message: 'Code that runs in another process is not imported; what processes share lives in src/shared.',
  };
}

const mainModuleInternals = {
  regex: `^\\.\\.?/(\\.\\./)*(${mainModules.join('|')})/`,
  message: 'A module of the main process is imported through its index.ts, never its internals (ADR-0018).',
};

/** Refuses imports of the modules of the main process that the row of `module` in `mainModuleImports` does not name. */
function modulesNotImportedBy(module) {
  const refused = mainModules.filter((other) => other !== module && !mainModuleImports[module].includes(other));

  return {
    regex: `^(\\.\\./)+(${refused.join('|')})(/|$)`,
    message: `The ${module} module imports only the modules its row in mainModuleImports names (ADR-0018).`,
  };
}

const electronAndNode = {
  regex: '^(electron(/.*)?|node:.*)$',
  message: 'Code that runs in the host interface, a sandboxed Chromium page, reaches neither Electron nor Node.',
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
    ignores: ['packages/sdk/src/schemas/**', 'packages/sdk/src/testing/**', 'packages/sdk/src/**/*.test.ts'],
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
  {
    files: ['apps/desktop/src/main/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [otherProcesses('preload', 'renderer'), mainModuleInternals] }],
    },
  },
  ...mainModules.map((module) => ({
    files: [`apps/desktop/src/main/${module}/**`],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [otherProcesses('preload', 'renderer'), mainModuleInternals, modulesNotImportedBy(module)] },
      ],
    },
  })),
  {
    files: ['apps/desktop/src/preload/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [otherProcesses('main', 'renderer')] }],
    },
  },
  {
    files: ['apps/desktop/src/renderer/**'],
    extends: [reactConfig],
    rules: {
      'no-restricted-imports': ['error', { patterns: [otherProcesses('main', 'preload'), electronAndNode] }],
    },
  },
  {
    files: ['apps/desktop/src/shared/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [otherProcesses('main', 'preload', 'renderer'), electronAndNode] },
      ],
    },
  },
  { ignores: ['**/out/', '**/dist/'] }
);
