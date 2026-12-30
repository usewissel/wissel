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
  downloads: ['plugins', 'postprocess', 'storage'],
  ipc: ['downloads', 'matching', 'picker', 'plugins', 'runtime', 'settings', 'signin', 'window'],
  matching: ['plugins'],
  picker: ['plugins', 'storage'],
  plugins: ['storage'],
  postprocess: [],
  runtime: ['plugins'],
  sessions: ['plugins'],
  settings: ['plugins', 'storage'],
  signin: ['plugins'],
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

/** The screens and the panels of the host interface, by folder, none of which imports another (ADR-0018). */
const rendererViews = { screens: ['home'], panels: ['downloads'] };

/** Refuses imports of the screens and the panels of the host interface other than `view`. */
function otherViews(view) {
  const others = Object.values(rendererViews)
    .flat()
    .filter((other) => other !== view);

  return {
    regex: `^(\\.\\./)+((screens|panels)/)?(${others.join('|')})(/|$)`,
    message:
      'A screen or a panel of the host interface imports no other screen or panel; what they share lives in components/ (ADR-0018).',
  };
}

const electronAndNode = {
  regex: '^(electron(/.*)?|node:.*)$',
  message:
    'Code that runs in a sandboxed Chromium page, the host interface or a sandbox, reaches neither Electron nor Node.',
};

const zodAtRunTime = {
  regex: '^zod(/|$)|^@wissel/sdk/(schemas|testing)$|(^|/)shared/sandbox/messages$',
  allowTypeImports: true,
  message:
    'zod stays outside the bundles of preloads and of the sandbox, so what imports it is imported only as types.',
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
      'packages/sdk/src/build/**',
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
            {
              regex: '^node:',
              message: 'What a plugin bundles runs in its sandbox, which has no Node.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['examples/*/src/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\.|@wissel/sdk$)',
              message:
                'A plugin in examples/ imports only @wissel/sdk, as a plugin outside this repository would (ADR-0018).',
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
      'no-restricted-imports': ['error', { patterns: [otherProcesses('main', 'renderer', 'sandbox'), zodAtRunTime] }],
    },
  },
  {
    files: ['apps/desktop/src/renderer/**'],
    extends: [reactConfig],
    rules: {
      'no-restricted-imports': ['error', { patterns: [otherProcesses('main', 'preload', 'sandbox'), electronAndNode] }],
    },
  },
  ...Object.entries(rendererViews).flatMap(([folder, views]) =>
    views.map((view) => ({
      files: [`apps/desktop/src/renderer/${folder}/${view}/**`],
      rules: {
        'no-restricted-imports': [
          'error',
          { patterns: [otherProcesses('main', 'preload', 'sandbox'), electronAndNode, otherViews(view)] },
        ],
      },
    }))
  ),
  {
    files: ['apps/desktop/src/sandbox/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [otherProcesses('main', 'preload', 'renderer'), electronAndNode, zodAtRunTime] },
      ],
    },
  },
  {
    files: ['apps/desktop/src/shared/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [otherProcesses('main', 'preload', 'renderer', 'sandbox'), electronAndNode] },
      ],
    },
  },
  { ignores: ['**/out/', '**/dist/', '.tmp/'] }
);
