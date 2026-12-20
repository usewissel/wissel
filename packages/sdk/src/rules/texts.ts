import type { Manifest } from '../schemas/manifest/manifest.js';

/**
 * The keys of the texts that `manifest` refers to, without their percent signs: its name and description, the label
 * and description of each setting, and the labels of the options of a choice. Each key comes once, in the order the
 * manifest first names it.
 */
export function textKeys(manifest: Manifest): string[] {
  const refs = [manifest.name, manifest.description];

  for (const setting of manifest.settings) {
    refs.push(setting.label);

    if (setting.description !== undefined) {
      refs.push(setting.description);
    }

    if (setting.type === 'choice') {
      refs.push(...setting.options.map((option) => option.label));
    }
  }

  return [...new Set(refs.map((ref) => ref.slice(1, -1)))];
}
