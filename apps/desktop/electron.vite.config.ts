import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';

import { HOST_CONTENT_SECURITY_POLICY } from './src/main/window/content-security-policy';

export default defineConfig({
  main: {},
  preload: {
    build: {
      rolldownOptions: {
        input: { host: resolve(import.meta.dirname, 'src/preload/host.ts') },
        output: { format: 'cjs' },
      },
    },
  },
  renderer: {
    server: {
      headers: { 'Content-Security-Policy': HOST_CONTENT_SECURITY_POLICY },
    },
  },
});
