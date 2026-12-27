import { writeSettings } from '@wissel/sdk/build';
import { defineConfig } from 'vite';

import { settings } from './src/settings';

/**
 * Builds the plugin into `dist/`, a folder Wissel loads a plugin from: its code bundled into one ES module,
 * `plugin.js`, next to the manifest, the locale files and the icon, which `public/` holds, and into which the settings
 * and their texts are written once the bundle is.
 */
export default defineConfig({
  build: {
    lib: { entry: 'src/plugin.ts', formats: ['es'], fileName: () => 'plugin.js' },
    minify: false,
  },
  plugins: [{ name: 'wissel-settings', writeBundle: ({ dir = 'dist' }) => writeSettings(settings, dir) }],
});
