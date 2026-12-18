import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {},
  preload: {
    build: {
      rolldownOptions: {
        input: { sandbox: resolve(import.meta.dirname, 'src/preload/sandbox.ts') },
        output: { format: 'cjs' },
      },
    },
  },
  renderer: {},
});
