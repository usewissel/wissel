import { defineConfig } from 'electron-vite';

import { HOST_CONTENT_SECURITY_POLICY } from './src/main/window/content-security-policy';

export default defineConfig({
  main: {},
  renderer: {
    server: {
      headers: { 'Content-Security-Policy': HOST_CONTENT_SECURITY_POLICY },
    },
  },
});
