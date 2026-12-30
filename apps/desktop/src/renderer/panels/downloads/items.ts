import type { InstalledPlugin } from '../../../shared/ipc/plugins';

/** What a download item is called: its title, or else the name of the file at the end of its path. */
export function itemTitle({ title, path }: { title?: string; path: string }): string {
  return title ?? path.slice(path.lastIndexOf('/') + 1);
}

/** The name of the plugin `id` among `plugins`, or its id while its files do not pass the check or once it is removed. */
export function pluginName(plugins: readonly InstalledPlugin[], id: string): string {
  return plugins.find((plugin) => plugin.id === id)?.details?.name ?? id;
}

/** Whether the plugin `id` among `plugins` may run now: installed, switched on and ready. */
export function pluginRunnable(plugins: readonly InstalledPlugin[], id: string): boolean {
  return plugins.some((plugin) => plugin.id === id && plugin.enabled && plugin.status.kind === 'ready');
}
