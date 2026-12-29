import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { Setting } from '@wissel/sdk';

import { archiveSizeProblem, readArchive } from './archive';
import { checkPlugin, iconType } from './check';
import type { Check, CheckedPlugin, Refusal } from './check';
import { cleanUpCopies, copyFolder, removeCopies, writeCopy } from './installs';
import { asksForMore, markPermissions } from './permissions';
import type { MarkedPermissions } from './permissions';
import { archiveFiles, folderFiles } from './plugin-files';
import type { PluginFiles } from './plugin-files';
import type { Problem } from './problems';
import { deletePlugin, listPlugins, savePlugin, setPluginEnabled } from './registry';
import type { PluginRecord } from './registry';
import { pickLocale, textFor } from './texts';
import { watchFolder } from './watcher';

/**
 * Whether an installed plugin can run: it is ready; it asks for more than the user granted and waits for their
 * consent; it is built for other versions of Wissel; or its files do not pass the check.
 */
export type PluginStatus =
  | { kind: 'ready' }
  | { kind: 'needs-consent' }
  | { kind: 'incompatible'; apiVersion: string }
  | { kind: 'invalid'; problems: Problem[] };

/** A plugin's name and description in the user's language, and its version. */
export interface PluginDetails {
  name: string;
  description: string;
  version: string;
}

/** An installed plugin as the host shows it. */
export interface InstalledPlugin {
  id: string;
  source: { kind: 'archive' } | { kind: 'folder'; path: string };
  enabled: boolean;
  /** The details of the plugin's files as they read now, or `null` while they do not pass the check. */
  details: PluginDetails | null;
  status: PluginStatus;
  /** Whether the plugin's files declare settings, which they do only while they pass the check. */
  hasSettings: boolean;
  /** The sign-in pages the plugin's files declare, none while they do not pass the check. */
  signIn: string[];
  /**
   * A number that grows whenever the plugin's files are read again. It comes from one counter for every plugin, so
   * it never repeats for an id while the host runs, not even for a plugin removed and installed again.
   */
  revision: number;
}

/** The match patterns of an installed plugin's manifest, as its files read at `revision`. */
export interface PluginPatterns {
  id: string;
  revision: number;
  matches: readonly string[];
}

/** An installed plugin that may run: its code, among its files as they read at `revision`, and the sites it may reach. */
export interface RunnablePlugin {
  id: string;
  revision: number;
  /** Where the plugin is loaded from: the host's copy of an archive, or a folder of the plugin's author. */
  source: 'archive' | 'folder';
  /** The path of the plugin's code among its files. */
  main: string;
  files: PluginFiles;
  /** The sites its manifest declares, which the user has granted. */
  sites: readonly string[];
  /** The sign-in pages its manifest declares, which the user has granted. */
  signIn: readonly string[];
}

/** The settings an installed plugin declares, and their texts in the user's language. */
export interface PluginSettings {
  /** The settings of the plugin's manifest, in the order the host draws them. */
  settings: readonly Setting[];
  /**
   * The text that `ref`, a reference of the manifest such as `%settings.quality%`, refers to in the user's language,
   * or in the plugin's default language where the user's has no such text.
   */
  text(ref: string): string;
}

/** The texts of an installed plugin's locale files in the user's language, as a run of the plugin gets them. */
export interface PluginTexts {
  /** The language of the texts: the tag of the locale file the host shows the plugin's name and settings in. */
  locale: string;
  /** The texts of that file by key, over those of the plugin's default language, which fill in what it lacks. */
  texts: Record<string, string>;
}

/** The icon of a plugin: its bytes and their content type. */
export interface PluginIcon {
  bytes: Uint8Array;
  type: 'image/png' | 'image/svg+xml';
}

/** A plugin held for the user to review before it is installed. */
export interface Review {
  token: string;
  id: string;
  details: PluginDetails;
  source: { kind: 'archive'; file: string } | { kind: 'folder'; path: string };
  /**
   * The installed plugin with the same id, which installing this one replaces. `signIn` tells whether installing it
   * hands this one the sign-ins of the installed plugin: the user granted that plugin sign-in pages, and this one comes
   * from elsewhere than the folder that plugin is loaded from.
   */
  replaces: { version: string; source: 'archive' | 'folder'; older: boolean; signIn: boolean } | null;
  permissions: MarkedPermissions;
}

export type ReviewOutcome = { kind: 'refused'; refusal: Refusal } | { kind: 'review'; review: Review };

/** The plugins the host has installed, and how they are installed, updated and removed. */
export interface Plugins {
  /** The installed plugins, in the order they were first installed. */
  list(): InstalledPlugin[];
  /**
   * The match patterns of the installed plugins whose files pass the check, switched on or off, in the order they were
   * first installed.
   */
  patterns(): PluginPatterns[];
  /** The installed plugin `id` as it may run, while it is switched on and ready. */
  runnable(id: string): RunnablePlugin | undefined;
  /** The settings of the installed plugin `id` while its files pass the check, switched on or off. */
  settings(id: string): PluginSettings | undefined;
  /** The texts of the installed plugin `id` in the user's language while its files pass the check, switched on or off. */
  texts(id: string): PluginTexts | undefined;
  /** Calls `listener` after every change to the installed plugins, until the returned function is called. */
  onChange(listener: () => void): () => void;
  /** Checks the archive in the file `file` and holds it for review, in place of the plugin held before. */
  reviewArchive(file: string): Promise<ReviewOutcome>;
  /** Checks the plugin in the folder `folder` and holds it for review, in place of the plugin held before. */
  reviewFolder(folder: string): Promise<ReviewOutcome>;
  /** Checks again, and holds for review, the folder that the installed plugin `id` is loaded from. */
  reviewInstalled(id: string): Promise<ReviewOutcome>;
  /**
   * Installs the plugin held for review under `token`, with the permissions its manifest asks for granted. A plugin
   * with the same id is replaced and its data kept, its being switched on or off included.
   */
  install(token: string): Promise<void>;
  /** Lets go of the plugin held for review under `token`. */
  dismiss(token: string): void;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  /** Uninstalls the plugin `id`: its record and its copy go, a folder it was loaded from stays. */
  remove(id: string): Promise<void>;
  /** The icon of the installed plugin `id`, while its files pass the check. */
  icon(id: string): Promise<PluginIcon | undefined>;
  /** The icon of the plugin held for review under `token`. */
  reviewIcon(token: string): Promise<PluginIcon | undefined>;
  /** Stops watching the folders of plugins. */
  close(): void;
}

export interface PluginsOptions {
  database: DatabaseSync;
  /** The folder of plugins in the host's data, where the copies of archives are unpacked. */
  folder: string;
  /** The version of Wissel, which the `apiVersion` of a plugin must allow. */
  appVersion: string;
  /** The user's languages, most preferred first, which the texts of plugins are shown in. */
  languages: readonly string[];
  /** Watches the folder of a plugin loaded from a folder; `watchFolder` by default. */
  watch?: typeof watchFolder;
}

interface Entry {
  record: PluginRecord;
  files: PluginFiles;
  check: Check;
  revision: number;
  stopWatching?: () => void;
}

interface Pending {
  token: string;
  plugin: CheckedPlugin;
  files: PluginFiles;
  source: { kind: 'archive'; file: string; files: ReadonlyMap<string, Uint8Array> } | { kind: 'folder'; path: string };
}

/**
 * Loads the installed plugins from `options.database`, after deleting from the folder of plugins every copy their
 * records do not name, and starts watching the folders of the plugins loaded from folders: a change to one has the
 * plugin read again. Every change to the plugins runs alone, one after another.
 */
export async function loadPlugins(options: PluginsOptions): Promise<Plugins> {
  const { database, folder, appVersion, languages, watch = watchFolder } = options;
  const records = listPlugins(database);
  const entries = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let pending: Pending | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let lastRevision = 0;

  await cleanUpCopies(folder, records);

  for (const entry of await Promise.all(records.map((record) => load(record)))) {
    entries.set(entry.record.id, entry);
  }

  /** Reads the plugin `record` from its files, at a revision above every one given before. */
  async function load(record: PluginRecord): Promise<Entry> {
    const revision = nextRevision();
    const files = folderFiles(record.source === 'archive' ? copyFolder(folder, record.id, record.path) : record.path);
    const check = await checkInstalled(files, appVersion);
    const stopWatching = record.source === 'folder' ? watch(record.path, () => reload(record.id)) : undefined;

    return { record, files, check, revision, stopWatching };
  }

  function reload(id: string): Promise<void> {
    return exclusive(async () => {
      const entry = entries.get(id);

      if (!entry) {
        return;
      }

      entries.set(id, { ...entry, check: await checkInstalled(entry.files, appVersion), revision: nextRevision() });
      notify();
    });
  }

  /** A revision above every one given before, to any plugin. */
  function nextRevision(): number {
    lastRevision += 1;

    return lastRevision;
  }

  async function hold(source: Pending['source'], files: PluginFiles): Promise<ReviewOutcome> {
    const check = await checkPlugin(files, appVersion);

    if (!check.ok) {
      return { kind: 'refused', refusal: check.refusal };
    }

    pending = { token: randomUUID(), plugin: check.plugin, files, source };

    return { kind: 'review', review: reviewOf(pending) };
  }

  function reviewOf({ token, plugin, source }: Pending): Review {
    const { manifest } = plugin;
    const existing = entries.get(manifest.id);

    return {
      token,
      id: manifest.id,
      details: detailsOf(plugin, languages),
      source: source.kind === 'archive' ? { kind: 'archive', file: basename(source.file) } : source,
      replaces: existing ? replaced(existing, manifest.version, source) : null,
      permissions: markPermissions(existing?.record.grantedPermissions, manifest.permissions),
    };
  }

  /** Takes the plugin held for review under `token` out of holding. */
  function take(token: string): Pending {
    if (pending?.token !== token) {
      throw new Error('No plugin is held for review under this token');
    }

    const held = pending;

    pending = undefined;

    return held;
  }

  /**
   * The record of the plugin `held` once installed in place of `existing`, its copy written first if it comes from an
   * archive.
   */
  async function recordOf({ plugin, source }: Pending, existing: Entry | undefined): Promise<PluginRecord> {
    const { manifest } = plugin;

    return {
      id: manifest.id,
      version: manifest.version,
      source: source.kind,
      path: source.kind === 'archive' ? await writeCopy(folder, manifest.id, source.files) : source.path,
      enabled: existing?.record.enabled ?? true,
      grantedPermissions: manifest.permissions,
    };
  }

  function exclusive<T>(task: () => T | Promise<T>): Promise<T> {
    const result = queue.then(task);

    queue = result.catch(() => undefined);

    return result;
  }

  function required(id: string): Entry {
    const entry = entries.get(id);

    if (!entry) {
      throw new Error(`No plugin ${id} is installed`);
    }

    return entry;
  }

  function notify(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    list: () => [...entries.values()].map((entry) => installedPlugin(entry, languages)),
    patterns: () =>
      [...entries.values()].flatMap((entry) => {
        const plugin = passingPlugin(entry);

        return plugin ? [{ id: entry.record.id, revision: entry.revision, matches: plugin.manifest.matches }] : [];
      }),
    runnable(id) {
      const entry = entries.get(id);

      if (!entry?.record.enabled || !entry.check.ok || statusOf(entry.record, entry.check).kind !== 'ready') {
        return undefined;
      }

      const { main, permissions } = entry.check.plugin.manifest;

      return {
        id,
        revision: entry.revision,
        source: entry.record.source,
        main,
        files: entry.files,
        sites: permissions.sites,
        signIn: permissions.signIn.map(({ url }) => url),
      };
    },
    settings(id) {
      const entry = entries.get(id);
      const plugin = entry && passingPlugin(entry);

      if (!plugin) {
        return undefined;
      }

      const locale = localeOf(plugin, languages);

      return { settings: plugin.manifest.settings, text: (ref) => textFor(plugin, locale, ref) };
    },
    texts(id) {
      const entry = entries.get(id);
      const plugin = entry && passingPlugin(entry);

      if (!plugin) {
        return undefined;
      }

      const locale = localeOf(plugin, languages);
      const { locales, manifest } = plugin;

      return { locale, texts: { ...locales.get(manifest.defaultLocale), ...locales.get(locale) } };
    },
    onChange(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    async reviewArchive(file) {
      const sizeProblem = archiveSizeProblem((await stat(file)).size);

      if (sizeProblem) {
        return { kind: 'refused', refusal: { kind: 'invalid', problems: [sizeProblem] } };
      }

      const read = readArchive(await readFile(file));

      if (!read.ok) {
        return { kind: 'refused', refusal: { kind: 'invalid', problems: read.problems } };
      }

      return hold({ kind: 'archive', file, files: read.files }, archiveFiles(read.files));
    },
    reviewFolder: (path) => hold({ kind: 'folder', path }, folderFiles(path)),
    reviewInstalled(id) {
      const entry = entries.get(id);

      if (entry?.record.source !== 'folder') {
        return Promise.reject(new Error(`No plugin ${id} is loaded from a folder`));
      }

      return hold({ kind: 'folder', path: entry.record.path }, entry.files);
    },
    install(token) {
      return exclusive(async () => {
        const held = take(token);
        const existing = entries.get(held.plugin.manifest.id);
        const record = await recordOf(held, existing);
        const entry = await load(record);

        if (held.source.kind === 'archive' && !copyMatches(entry, held.plugin)) {
          await removeCopies(folder, record.id, archiveCopyOf(existing));
          throw new Error(copyMismatch(record.id, entry.check));
        }

        savePlugin(database, record);
        existing?.stopWatching?.();
        entries.set(record.id, entry);

        if (record.source === 'archive' || existing?.record.source === 'archive') {
          await removeCopies(folder, record.id, archiveCopyOf(entry));
        }

        notify();
      });
    },
    dismiss(token) {
      if (pending?.token === token) {
        pending = undefined;
      }
    },
    setEnabled(id, enabled) {
      return exclusive(() => {
        const entry = required(id);

        setPluginEnabled(database, id, enabled);
        entries.set(id, { ...entry, record: { ...entry.record, enabled } });
        notify();
      });
    },
    remove(id) {
      return exclusive(async () => {
        const entry = required(id);

        deletePlugin(database, id);
        entry.stopWatching?.();
        entries.delete(id);

        if (entry.record.source === 'archive') {
          await removeCopies(folder, id);
        }

        notify();
      });
    },
    icon(id) {
      const entry = entries.get(id);
      const plugin = entry && passingPlugin(entry);

      return entry && plugin ? iconOf(entry.files, plugin) : Promise.resolve(undefined);
    },
    reviewIcon(token) {
      return pending?.token === token ? iconOf(pending.files, pending.plugin) : Promise.resolve(undefined);
    },
    close() {
      for (const entry of entries.values()) {
        entry.stopWatching?.();
      }
    },
  };
}

/**
 * Checks the installed plugin whose files are `files` for Wissel `appVersion`, as `checkPlugin` does. Files that cannot
 * be read do not pass either, with the error as a problem of the plugin as a whole.
 */
async function checkInstalled(files: PluginFiles, appVersion: string): Promise<Check> {
  try {
    return await checkPlugin(files, appVersion);
  } catch (error) {
    const message = `The plugin's files could not be read: ${error instanceof Error ? error.message : String(error)}`;

    return { ok: false, refusal: { kind: 'invalid', problems: [{ file: null, path: null, message }] } };
  }
}

/** The plugin that `entry` holds, if its files pass the check as the plugin it is installed as. */
function passingPlugin({ record, check }: Entry): CheckedPlugin | undefined {
  const status = statusOf(record, check);

  return check.ok && (status.kind === 'ready' || status.kind === 'needs-consent') ? check.plugin : undefined;
}

async function iconOf(files: PluginFiles, { manifest }: CheckedPlugin): Promise<PluginIcon | undefined> {
  const type = iconType(manifest.icon);
  const read = await files.read(manifest.icon);

  return type && read.ok ? { bytes: read.bytes, type } : undefined;
}

function installedPlugin(entry: Entry, languages: readonly string[]): InstalledPlugin {
  const { record, check } = entry;
  const plugin = passingPlugin(entry);

  return {
    id: record.id,
    source: record.source === 'archive' ? { kind: 'archive' } : { kind: 'folder', path: record.path },
    enabled: record.enabled,
    details: plugin ? detailsOf(plugin, languages) : null,
    status: statusOf(record, check),
    hasSettings: plugin !== undefined && plugin.manifest.settings.length > 0,
    signIn: plugin?.manifest.permissions.signIn.map(({ url }) => url) ?? [],
    revision: entry.revision,
  };
}

/**
 * The status of the installed plugin `record` whose files were checked as `check`. Files that pass the check under
 * another id than the record's do not pass, since a plugin's id never changes (ADR-0017); a manifest that asks for
 * more than the record grants waits for consent (Lifecycle, item 6).
 */
function statusOf(record: PluginRecord, check: Check): PluginStatus {
  if (!check.ok) {
    return check.refusal.kind === 'incompatible'
      ? { kind: 'incompatible', apiVersion: check.refusal.apiVersion }
      : { kind: 'invalid', problems: check.refusal.problems };
  }

  const { manifest } = check.plugin;

  if (manifest.id !== record.id) {
    return {
      kind: 'invalid',
      problems: [
        {
          file: 'manifest.json',
          path: 'id',
          message: `The plugin was installed as ${record.id}, and the id of a plugin never changes`,
        },
      ],
    };
  }

  return asksForMore(record.grantedPermissions, manifest.permissions) ? { kind: 'needs-consent' } : { kind: 'ready' };
}

/** Whether the copy loaded as `entry` holds the manifest of `plugin`, the plugin reviewed. */
function copyMatches(entry: Entry, plugin: CheckedPlugin): boolean {
  return entry.check.ok && isDeepStrictEqual(entry.check.plugin.manifest, plugin.manifest);
}

/**
 * The message that refuses the copy of the plugin `id` written to the disk, checked as `check`, as not the plugin
 * reviewed: with what keeps its files from passing the check, when they do not.
 */
function copyMismatch(id: string, check: Check): string {
  const message = `The copy of ${id} written to the disk is not the plugin that was reviewed`;

  if (check.ok) {
    return message;
  }

  const { refusal } = check;

  return refusal.kind === 'incompatible'
    ? `${message}: it is built for Wissel ${refusal.apiVersion}`
    : `${message}: ${refusal.problems.map(problemText).join('; ')}`;
}

/** `problem` on one line: the file and the place in it that it is about, then its message. */
function problemText({ file, path, message }: Problem): string {
  const where = [file, path].filter((part) => part !== null).join(' › ');

  return where ? `${where}: ${message}` : message;
}

/** The name of the copy that `entry` is loaded from, if it is installed from an archive. */
function archiveCopyOf(entry: Entry | undefined): string | undefined {
  return entry?.record.source === 'archive' ? entry.record.path : undefined;
}

function detailsOf(plugin: CheckedPlugin, languages: readonly string[]): PluginDetails {
  const { manifest } = plugin;
  const locale = localeOf(plugin, languages);

  return {
    name: textFor(plugin, locale, manifest.name),
    description: textFor(plugin, locale, manifest.description),
    version: manifest.version,
  };
}

/**
 * The installed plugin `existing` as a review of the plugin of `version` from `source` tells of it: its version, which
 * is that of its files if they pass the check and the one the user agreed to otherwise; its source; whether `version`
 * is older; and whether its sign-ins pass to the plugin from `source`, which they do unless the user granted it no
 * sign-in page or `source` is the folder it is loaded from.
 */
function replaced({ record, check }: Entry, version: string, source: Pending['source']): Review['replaces'] {
  const installed = check.ok ? check.plugin.manifest.version : record.version;
  const sameFolder = source.kind === 'folder' && record.source === 'folder' && record.path === source.path;

  return {
    version: installed,
    source: record.source,
    older: compareCores(version, installed) < 0,
    signIn: record.grantedPermissions.signIn.length > 0 && !sameFolder,
  };
}

/** Compares the major, minor and patch versions of `a` and `b`, leaving their pre-release and build out. */
function compareCores(a: string, b: string): number {
  const [aCore, bCore] = [a, b].map((version) => version.split(/[-+]/)[0].split('.').map(Number));

  for (let index = 0; index < 3; index += 1) {
    if (aCore[index] !== bCore[index]) {
      return aCore[index] - bCore[index];
    }
  }

  return 0;
}

/** The language of `plugin` to show its texts in to a user whose languages are `languages`. */
function localeOf(plugin: CheckedPlugin, languages: readonly string[]): string {
  return pickLocale([...plugin.locales.keys()], languages, plugin.manifest.defaultLocale);
}
