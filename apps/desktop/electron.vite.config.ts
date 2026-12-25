import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import type { Plugin } from 'vite';

import { HOST_CONTENT_SECURITY_POLICY } from './src/main/window/content-security-policy';

/**
 * Sends the host interface's Content Security Policy with every response of the dev server, a `304` included, so that
 * a page revalidated from the cache runs under the policy of now rather than the one it was cached with.
 */
function contentSecurityPolicy(): Plugin {
  return {
    name: 'wissel:content-security-policy',
    configureServer(server) {
      server.middlewares.use((_request, response, next) => {
        response.setHeader('Content-Security-Policy', HOST_CONTENT_SECURITY_POLICY);
        next();
      });
    },
  };
}

export default defineConfig({
  main: {},
  preload: {
    build: {
      rolldownOptions: {
        input: {
          host: resolve(import.meta.dirname, 'src/preload/host.ts'),
          sandbox: resolve(import.meta.dirname, 'src/preload/sandbox.ts'),
        },
        output: { format: 'cjs' },
      },
    },
  },
  renderer: {
    plugins: [contentSecurityPolicy()],
  },
});
