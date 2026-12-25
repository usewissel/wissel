import { defineConfig } from 'vite';

/**
 * Builds the plugin into `dist/`, a folder Wissel loads a plugin from: its code bundled into one ES module,
 * `plugin.js`, next to the manifest, the locale files and the icon, which `public/` holds.
 */
export default defineConfig({
  build: {
    lib: { entry: 'src/plugin.ts', formats: ['es'], fileName: () => 'plugin.js' },
    minify: false,
  },
});
