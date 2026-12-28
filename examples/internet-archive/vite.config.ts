import { writeSettings } from '@wissel/sdk/build';
import { defineConfig } from 'vite';

import { settings } from './src/settings.ts';

/**
 * Builds the plugin into `dist/`, a folder Wissel loads a plugin from: its code bundled into one ES module,
 * `plugin.js`, next to the manifest, the locale files and the icon, which `public/` holds, and into which the settings
 * and their texts are written once the bundle is. `npm run watch` builds it again on every change, with its source map
 * inlined, for the sandbox's DevTools to show the TypeScript. The settings are read once, when Vite loads this file,
 * and the plugin's code imports only their type, so under `npm run watch` a change to `src/settings.ts` reaches `dist/`
 * only once the watch is started again.
 */
export default defineConfig({
  build: {
    lib: { entry: 'src/plugin.ts', formats: ['es'], fileName: () => 'plugin.js' },
    minify: false,
  },
  plugins: [{ name: 'wissel-settings', writeBundle: ({ dir = 'dist' }) => writeSettings(settings, dir) }],
});
