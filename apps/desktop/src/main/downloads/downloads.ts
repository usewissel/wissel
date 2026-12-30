import { link, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createHostError, isHostError } from '@wissel/sdk';
import type { ContainerExtension, DownloadRequest, DownloadTags, KeyState, Stream } from '@wissel/sdk';
import {
  containerExtension,
  MAX_COVER_BYTES,
  MAX_COVER_SIDE,
  MAX_QUEUED_DOWNLOADS,
  sitesAllow,
} from '@wissel/sdk/schemas';

import type { Plugins } from '../plugins';
import { FfmpegError } from '../postprocess';
import type { AssemblyCover, Postprocess } from '../postprocess';

import { createDownloadFolders } from './files';
import type { PartialFile } from './files';
import {
  countHistory,
  countsToRetry,
  downloadedKeys,
  endItems,
  hasItems,
  historyPage,
  insertItem,
  itemsToRetry,
  keyStates,
  requeueItems,
  setThumbnail,
  stopUnfinished,
  storedItem,
} from './history';
import type { CoverFailure, Ending, Failure, StoredItem, ThumbnailType } from './history';
import { fetchPlaylist, fetchSegments, playlistAddresses } from './hls';
import type { HlsFetch } from './hls';
import { PlaylistError } from './playlist';
import type { MediaPlaylist } from './playlist';
import { StatusError } from './status';

/** How many items download at once, in the whole app. */
const RUNNING = 3;

/** How many thumbnails of items are fetched at once, in the whole app. */
const FETCHING_THUMBNAILS = 2;

/** How often, at most, the progress of the items downloading is told, in milliseconds. */
const PROGRESS_INTERVAL = 100;

/** The head of the response to a stream's request: the address it reached, its status, and its body's size, if known. */
export interface StreamHead {
  url: string;
  status: number;
  size: number | null;
}

/** Takes the pieces of a stream's body, one at a time: the next waits until the promise it returns settles. */
export type StreamSink = (bytes: Uint8Array) => Promise<void>;

/** An image fetched from a plugin's site to show: its bytes and their type. */
export interface DownloadImage {
  bytes: Uint8Array;
  type: ThumbnailType;
}

/**
 * The cover of an item as it came from its plugin's site: a JPEG or PNG image to write into its file, with its size in
 * pixels; or why it is none, the status the site answered with, bytes of another type or of no image, or a body or a
 * side larger than the host takes.
 */
export type FetchedCover =
  | { kind: 'image'; bytes: Uint8Array; type: 'image/jpeg' | 'image/png'; width: number; height: number }
  | { kind: 'status'; status: number }
  | { kind: 'type' }
  | { kind: 'too-large' };

/** An item of the queue, not over yet, as the interface shows it. */
export interface QueuedItem {
  id: number;
  plugin: string;
  title?: string;
  /** The path the plugin asked for, relative to its download folder. */
  path: string;
  thumbnail: boolean;
  /** Whether it is downloading, rather than waiting for its turn. */
  downloading: boolean;
}

/**
 * How far an item that is downloading has got: the bytes its stream received, of those its response told, if it told;
 * for an item of several streams, how many of them are downloaded, of how many; for an HLS stream, how many of its
 * segments are, of how many; and once its streams are put together, the share of the result written, if it is known.
 */
export interface Transfer {
  id: number;
  received: number;
  total: number | null;
  streams?: { done: number; count: number };
  segments?: { done: number; count: number };
  assembly?: { fraction: number | null };
}

/** An item of the history, over, as the interface shows it. */
export interface HistoryItem {
  id: number;
  plugin: string;
  title?: string;
  /** The path the plugin asked for, relative to its download folder. */
  path: string;
  thumbnail: boolean;
  endedAt: number;
  ending: Ending;
}

/** How many items the queue holds, and how many the history holds. */
export interface DownloadCounts {
  queue: number;
  history: number;
}

/** How many items retrying every item queued again, and how many of those it would retry the queue did not take. */
export interface RetriedItems {
  queued: number;
  left: number;
}

/**
 * How the items that ended since the queue was last empty ended: how many finished, and how many failed or stopped;
 * those cancelled are not counted.
 */
export interface EmptiedQueue {
  finished: number;
  failed: number;
}

/**
 * What changed: the items of the queue, the progress of those downloading, the history, or which items of the history
 * may be retried, as plugins come to run or no longer may.
 */
export type DownloadsPart = 'queue' | 'transfers' | 'history' | 'retryable';

/** The host's download queue, its history, and the files plugins write. */
export interface Downloads {
  /**
   * Queues `request`, a download request of the plugin `plugin` that parsed (`ctx.downloads.enqueue`), without waiting
   * for the download. Throws a `HostError`: `forbidden` for a stream or a cover outside the plugin's sites; `too-large`
   * while the queue holds the most items of the plugin it holds.
   */
  enqueue(plugin: string, request: DownloadRequest): void;
  /** Those of `keys` that name an item of the plugin `plugin` that finished, in their order. */
  downloaded(plugin: string, keys: readonly string[]): string[];
  /**
   * What the host knows of each of `keys`, item keys of the plugin `plugin`, in their order (`ctx.downloads.states`):
   * whether an item under it is in the queue, waiting or downloading, whether one finished, and how the last to end
   * ended.
   */
  states(plugin: string, keys: readonly string[]): KeyState[];
  /** Writes a text file of the plugin `plugin` in its download folder (`ctx.files.write`). */
  write(plugin: string, path: string, content: string, signal: AbortSignal): Promise<void>;
  /** At most `limit` items of the queue, in the order they were queued, from the `offset`-th on. */
  queue(offset: number, limit: number): QueuedItem[];
  /** The progress of the items downloading, in the order they were queued. */
  transfers(): Transfer[];
  /** At most `limit` items of the history, the last to end first, from the `offset`-th on. */
  history(offset: number, limit: number): HistoryItem[];
  /** How many items the queue and the history hold. */
  counts(): DownloadCounts;
  /**
   * Calls `listener` with what changed after every change, the progress of the items downloading at most every 100
   * ms, until the returned function is called.
   */
  onChange(listener: (part: DownloadsPart) => void): () => void;
  /**
   * Calls `listener` with how the items that ended since the queue was last empty ended, whenever an item ending leaves
   * the queue empty, until the returned function is called.
   */
  onEmptied(listener: (emptied: EmptiedQueue) => void): () => void;
  /** Cancels the item `id` of the queue; an item no longer in the queue is let be. */
  cancel(id: number): void;
  /** Cancels every item of the queue: those waiting at once, in one change, those downloading as their downloads stop. */
  cancelAll(): void;
  /**
   * Queues again from the start the item `id`, which failed, was cancelled or stopped, if its plugin may run now and the
   * queue takes one more item of it: `unavailable` if its plugin may not run, `full` if the queue holds the most items of
   * the plugin it holds. An item already queued again is let be. Throws for an item that finished, or none.
   */
  retry(id: number): 'queued' | 'unavailable' | 'full';
  /**
   * Queues again from the start the items that failed or stopped of every plugin that may run now, as many of each
   * plugin's as the queue takes, at the end of the queue in the order they were first queued: in one statement of the
   * database and one change. Those cancelled are let be.
   */
  retryAll(): RetriedItems;
  /** How many items of the history may be retried all at once now: those that failed or stopped, of plugins that may run. */
  retryable(): number;
  /** The absolute path the item `id` was saved at, if it finished. */
  file(id: number): string | undefined;
  /** The thumbnail kept for the item `id`, if it has one and its file is still there. */
  thumbnail(id: number): Promise<DownloadImage | undefined>;
  /**
   * Stops every item not over yet as the app quits, and every download with it, and changes the database no more, so
   * that it may be closed. The partial files are deleted when the app next starts.
   */
  close(): void;
}

export interface DownloadsOptions {
  database: DatabaseSync;
  plugins: Pick<Plugins, 'runnable' | 'onChange'>;
  /** The root folder, which holds the download folder of every plugin. */
  root: string;
  /** Marks `file` as a file from the internet. */
  mark(file: string): Promise<void>;
  /** The folder the thumbnails of the items are kept in, a file for each. */
  thumbnails: string;
  /**
   * Requests `stream` in the session of the plugin `plugin`, with no limit on its body, which goes to the sink
   * `receive` gives for the response's head; resolves with the bytes of the body, and stops once `signal` is aborted.
   */
  stream(
    plugin: string,
    stream: Pick<Stream, 'url' | 'headers'>,
    signal: AbortSignal,
    receive: (head: StreamHead) => StreamSink
  ): Promise<number>;
  /** Fetches the image at `url` in the session of the plugin `plugin`, if it is one the host shows. */
  image(plugin: string, url: string, signal: AbortSignal): Promise<DownloadImage | undefined>;
  /**
   * Fetches the image at `url` in the session of the plugin `plugin` as the cover of an item, and resolves with it, or
   * with why it is none; rejects with a `HostError` as a request refused or failed on the way, and once `signal` is
   * aborted.
   */
  cover(plugin: string, url: string, signal: AbortSignal): Promise<FetchedCover>;
  /** Puts the streams of an item together with ffmpeg. */
  postprocess: Pick<Postprocess, 'ready' | 'assemble'>;
}

/** An item of the queue as the module keeps it. */
interface Entry {
  id: number;
  plugin: string;
  title?: string;
  streams: Stream[];
  path: string;
  folder: string;
  tags?: DownloadTags;
  /** The address of the cover its file is to carry. */
  cover?: string;
  thumbnail: boolean;
  /** The download of the item, while it runs. */
  transfer?: Running;
}

/** The cover of an item, kept in a file of the partial folder with its size, or why it could not be had. */
type ItemCover = { kind: 'kept'; cover: AssemblyCover } | { kind: 'failed'; failure: CoverFailure };

/** The cover at an address of a plugin, for the items of the queue that name it. */
interface SharedCover {
  /** How many items of the queue name it. */
  items: number;
  /** Its file and size once kept, or why it could not be had; asked for by the first item to start. */
  outcome?: Promise<ItemCover>;
  /** Stops the fetch of the cover, once no item of the queue names it. */
  fetching: AbortController;
}

/** The thumbnail at `url` of the item `id` of the plugin `plugin`, waiting for its turn to be fetched. */
interface WantedThumbnail {
  id: number;
  plugin: string;
  url: string;
}

/** A thumbnail kept for the item `id`, in its file, of the type `type`. */
interface KeptThumbnail {
  id: number;
  type: ThumbnailType;
}

/** The download of an item while it runs, stopped by aborting its controller with how the item ends. */
interface Running {
  controller: AbortController;
  /** The address the request of its stream reached, once its response came. */
  url?: string;
  received: number;
  total: number | null;
  streams?: { done: number; count: number };
  /** How many segments of the HLS stream it downloads are done, of how many. */
  segments?: { done: number; count: number };
  /** The playlists of its streams, by their order, once read: one for an HLS stream, none for another. */
  playlists?: (MediaPlaylist | undefined)[];
  assembly?: { fraction: number | null };
}

/**
 * Keeps the host's download queue in `database`, one for every plugin, and downloads its items, three at a time in the
 * order they were queued, each as a stream of its plugin's session written to a partial file and saved in the plugin's
 * download folder (`createDownloadFolders`). The streams of an item of several are downloaded one after another, each
 * to a file of its own in the item's partial folder, and put together with ffmpeg in the container its path names, as
 * is the one stream of an item with tags or a cover, which ffmpeg writes into the result; ffmpeg is looked for, and the
 * cover fetched, before the first of them. A cover is fetched in its plugin's session once for each address of a plugin
 * while items of the queue name it, and kept in a file of the partial folder for them all; one that could not be had
 * leaves them all without it, each finishing with why. It is let go of, and its file deleted, once no item names it. An
 * item left without its cover with nothing else for ffmpeg to write, one plain stream and no tags, is saved as its
 * stream comes. The segments of an HLS stream are joined into its file (`fetchSegments`), and the playlists of an item
 * are all read, and every address they name checked against its plugin's sites, before its first segment. The progress
 * of an item lives in memory alone; the database learns when an item is queued and how it ended. An item stops once its
 * plugin may no longer run, or once its plugin's sites no longer take an address it is still to download from; reading
 * the plugin again or updating it does not stop it otherwise. Items an earlier run of the app left not over are stopped
 * as quit, and their partial files deleted, when it starts. The thumbnails of the items are fetched two at a time, in
 * the order the items were queued, and each address of a plugin once for the app's run unless it could not be had: the
 * items after the first that name it get the first one's file as a hard link.
 */
export function createDownloads({
  database,
  plugins,
  root,
  mark,
  thumbnails,
  stream,
  image,
  cover,
  postprocess,
}: DownloadsOptions): Downloads {
  const folders = createDownloadFolders({ root, mark });
  const entries: Entry[] = [];
  const entriesById = new Map<number, Entry>();
  /** How many items of each plugin the queue holds, for the plugins it holds any of. */
  const queuedByPlugin = new Map<string, number>();
  /** The entries downloading, in the order they started, which is the order they were queued. */
  const running = new Set<Entry>();
  const listeners = new Set<(part: DownloadsPart) => void>();
  const emptiedListeners = new Set<(emptied: EmptiedQueue) => void>();
  /** How the items that ended since the queue was last empty ended. */
  let since: EmptiedQueue = { finished: 0, failed: 0 };
  const wantedThumbnails: WantedThumbnail[] = [];
  /**
   * The thumbnails fetched and kept, or being fetched, by plugin and address. One that could not be had or kept is let
   * go, so that an item queued later fetches it again.
   */
  const keptThumbnails = new Map<string, Promise<KeptThumbnail | undefined>>();
  const thumbnailFetches = new AbortController();
  let fetchingThumbnails = 0;
  /** The covers the items of the queue name, by plugin and address. */
  const covers = new Map<string, SharedCover>();
  let progressTimer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;

  stopUnfinished(database, Date.now());

  /** How many items the history holds, counted as items end and are queued again. */
  let historyCount = countHistory(database);

  if (hasItems(database)) {
    // A clearing that fails is tried again at the first access to the root.
    void folders.clear().catch(() => undefined);
  }

  plugins.onChange(() => {
    if (closed) {
      return;
    }

    const ending: Ending = { kind: 'stopped', reason: 'plugin' };
    const sitesByPlugin = new Map<string, readonly string[] | undefined>();
    const waiting: Entry[] = [];

    for (const entry of entries) {
      if (!sitesByPlugin.has(entry.plugin)) {
        sitesByPlugin.set(entry.plugin, plugins.runnable(entry.plugin)?.sites);
      }

      const sites = sitesByPlugin.get(entry.plugin);
      const ahead = entry.transfer ? addressesAhead(entry, entry.transfer) : [];

      if (sites !== undefined && ahead.every((url) => sitesAllow(sites, new URL(url).hostname))) {
        continue;
      }

      if (entry.transfer) {
        entry.transfer.controller.abort(ending);
      } else {
        waiting.push(entry);
      }
    }

    endWaiting(waiting, ending);
    notify('retryable');
    pump();
  });

  /** Puts `entry` at the end of the queue. */
  function add(entry: Entry): void {
    entries.push(entry);
    entriesById.set(entry.id, entry);
    queuedByPlugin.set(entry.plugin, (queuedByPlugin.get(entry.plugin) ?? 0) + 1);

    if (entry.cover !== undefined) {
      const key = coverKey(entry.plugin, entry.cover);
      const shared = covers.get(key) ?? { items: 0, fetching: new AbortController() };

      shared.items += 1;
      covers.set(key, shared);
    }
  }

  /** Lets go of `entry`, which has already been taken out of `entries`. */
  function forget(entry: Entry): void {
    const queued = (queuedByPlugin.get(entry.plugin) ?? 0) - 1;

    entriesById.delete(entry.id);
    running.delete(entry);

    if (queued > 0) {
      queuedByPlugin.set(entry.plugin, queued);
    } else {
      queuedByPlugin.delete(entry.plugin);
    }

    if (entry.cover !== undefined) {
      letGoOfCover(coverKey(entry.plugin, entry.cover));
    }
  }

  /**
   * Counts one item less that names the cover under `key`, and, once none does, lets it go: stops its fetch and
   * deletes its file.
   */
  function letGoOfCover(key: string): void {
    const shared = covers.get(key) as SharedCover;

    shared.items -= 1;

    if (shared.items > 0) {
      return;
    }

    covers.delete(key);
    shared.fetching.abort();
    void shared.outcome
      ?.then((outcome) => (outcome.kind === 'kept' ? folders.discardCover(outcome.cover.path) : undefined))
      .catch(() => undefined);
  }

  function notify(part: DownloadsPart): void {
    for (const listener of listeners) {
      listener(part);
    }
  }

  /** Counts `count` items more that ended as `ending`, and tells the listeners once that leaves the queue empty. */
  function counted(ending: Ending, count: number): void {
    if (ending.kind === 'finished') {
      since.finished += count;
    }

    if (ending.kind === 'failed' || ending.kind === 'stopped') {
      since.failed += count;
    }

    if (entries.length > 0) {
      return;
    }

    const emptied = since;

    since = { finished: 0, failed: 0 };

    for (const listener of emptiedListeners) {
      listener(emptied);
    }
  }

  function progressed(): void {
    progressTimer ??= setTimeout(() => {
      progressTimer = undefined;
      notify('transfers');
    }, PROGRESS_INTERVAL);
  }

  /** Ends `entry` as `ending` tells, and takes it out of the queue. */
  function ended(entry: Entry, ending: Ending): void {
    endItems(database, [entry.id], ending, Date.now());
    entries.splice(entries.indexOf(entry), 1);
    forget(entry);
    historyCount += 1;
    notify('queue');
    notify('history');

    if (entry.transfer) {
      notify('transfers');
    }

    counted(ending, 1);
  }

  /**
   * Ends as `ending` tells the entries `waiting`, none of which is downloading, and takes them out of the queue: in one
   * statement of the database, and one change of the queue and of the history.
   */
  function endWaiting(waiting: readonly Entry[], ending: Ending): void {
    if (waiting.length === 0) {
      return;
    }

    const over = new Set(waiting);
    let kept = 0;

    endItems(
      database,
      waiting.map((entry) => entry.id),
      ending,
      Date.now()
    );

    for (const entry of entries) {
      if (!over.has(entry)) {
        entries[kept] = entry;
        kept += 1;
      }
    }

    entries.length = kept;
    waiting.forEach(forget);
    historyCount += waiting.length;
    notify('queue');
    notify('history');
    counted(ending, waiting.length);
  }

  /** Ends `entry` as `ending` tells: at once while it waits for its turn, once its download stops while it runs. */
  function stop(entry: Entry, ending: Ending): void {
    if (entry.transfer) {
      entry.transfer.controller.abort(ending);
    } else {
      ended(entry, ending);
    }
  }

  /** Starts the items waiting for their turn, in their order, while fewer than three are downloading. */
  function pump(): void {
    for (const entry of entries) {
      if (running.size >= RUNNING) {
        break;
      }

      if (!entry.transfer) {
        start(entry);
      }
    }
  }

  function start(entry: Entry): void {
    const transfer: Running = { controller: new AbortController(), received: 0, total: null };
    const { signal } = transfer.controller;

    entry.transfer = transfer;
    running.add(entry);
    notify('queue');
    notify('transfers');

    void download(entry, transfer)
      .catch((error: unknown) => endingOf(error, signal))
      .then((ending) => {
        if (!closed) {
          ended(entry, ending);
          pump();
        }
      });
  }

  /** Downloads the streams of `entry` and saves what they make, and resolves with how the item ended. */
  function download(entry: Entry, transfer: Running): Promise<Ending> {
    return putTogether(entry) ? downloadTogether(entry, transfer) : downloadFile(entry, transfer);
  }

  /**
   * Downloads the one stream of `entry` into its partial file and saves it, and resolves with how the item ended: when
   * it finishes, with `coverFailure`, if its cover could not be had. A partial file that is not saved is discarded.
   */
  async function downloadFile(entry: Entry, transfer: Running, coverFailure?: CoverFailure): Promise<Ending> {
    const { signal } = transfer.controller;
    let partial: PartialFile;
    let size: number;

    try {
      partial = await folders.open(entry.id);
    } catch (error) {
      return endingOf(error, signal);
    }

    try {
      size = await fetchStream(entry, entry.streams[0], transfer, partial);
    } catch (error) {
      await partial.close();
      await folders.discard(entry.id);

      return endingOf(error, signal);
    }

    try {
      await partial.close();

      return {
        kind: 'finished',
        savedPath: await folders.save(entry.id, entry.folder, entry.path),
        size,
        ...(coverFailure && { coverFailure }),
      };
    } catch (error) {
      await folders.discard(entry.id);

      return endingOf(error, signal);
    }
  }

  /**
   * Downloads the streams of `entry`, one after another, each into a file of its own in the item's partial folder, puts
   * them together with ffmpeg and saves the result, and resolves with how the item ended. ffmpeg is looked for, the
   * cover fetched, and the playlists of its HLS streams read, before the first stream is requested. An item whose
   * cover could not be had goes on without it, and finishes telling why; with nothing else for ffmpeg to write, it is
   * saved as its one stream comes. A partial folder whose result is not saved is discarded.
   */
  async function downloadTogether(entry: Entry, transfer: Running): Promise<Ending> {
    const { signal } = transfer.controller;
    const count = entry.streams.length;
    let itemCover: ItemCover | undefined;
    let playlists: (MediaPlaylist | undefined)[];

    try {
      await postprocess.ready();
      itemCover = entry.cover === undefined ? undefined : await coverOf(entry.plugin, entry.cover, signal);
    } catch (error) {
      return endingOf(error, signal);
    }

    const coverFailure = itemCover?.kind === 'failed' ? itemCover.failure : undefined;

    if (coverFailure && !putTogetherWithoutCover(entry)) {
      return downloadFile(entry, transfer, coverFailure);
    }

    try {
      playlists = await readPlaylists(entry, transfer);
    } catch (error) {
      return endingOf(error, signal);
    }

    try {
      const folder = await folders.openFolder(entry.id);
      const inputs: string[] = [];

      for (const index of entry.streams.keys()) {
        const input = join(folder, String(index));
        const partial = await folders.create(input);

        delete transfer.url;
        delete transfer.segments;
        transfer.received = 0;
        transfer.total = null;

        if (count > 1) {
          transfer.streams = { done: index, count };
        }

        progressed();

        try {
          await fetchInto(entry, index, transfer, partial);
        } finally {
          await partial.close();
        }

        inputs.push(input);
      }

      const result = join(folder, 'result');
      const durations = playlists.flatMap((playlist) => (playlist ? [playlist.duration] : []));

      if (count > 1) {
        transfer.streams = { done: count, count };
      }

      transfer.assembly = { fraction: null };
      progressed();
      await postprocess.assemble(
        {
          inputs,
          output: result,
          container: containerExtension(entry.path) as ContainerExtension,
          ...(durations.length > 0 && { duration: Math.max(...durations) }),
          ...(entry.tags && { tags: entry.tags }),
          ...(itemCover?.kind === 'kept' && { cover: itemCover.cover }),
        },
        signal,
        (fraction) => {
          transfer.assembly = { fraction };
          progressed();
        }
      );

      const { size } = await stat(result);

      return {
        kind: 'finished',
        savedPath: await folders.saveResult(entry.id, result, entry.folder, entry.path),
        size,
        ...(coverFailure && { coverFailure }),
      };
    } catch (error) {
      await folders.discard(entry.id);

      return endingOf(error, signal);
    }
  }

  /**
   * The cover at `url` of the plugin `plugin`, in a file of the partial folder, with its size, or why it could not be
   * had: fetched by the first item of the queue that names it to ask, and kept while items name it. Rejects as its file
   * could not be kept, and with the reason of `signal` once `signal` is aborted.
   */
  function coverOf(plugin: string, url: string, signal: AbortSignal): Promise<ItemCover> {
    const shared = covers.get(coverKey(plugin, url)) as SharedCover;

    if (!shared.outcome) {
      shared.outcome = keepCover(plugin, url, shared.fetching.signal);
      // Every item that asks for the cover is told why its file could not be kept; none may have asked yet.
      void shared.outcome.catch(() => undefined);
    }

    return untilAborted(shared.outcome, signal);
  }

  /**
   * Fetches the cover at `url` of the plugin `plugin` and keeps it in a file of the partial folder, and resolves with
   * the file and the size of the image, or with why there is none to keep: the request for it is refused or fails on
   * the way, or what it answers is no image the host writes. Rejects as the file cannot be kept.
   */
  async function keepCover(plugin: string, url: string, signal: AbortSignal): Promise<ItemCover> {
    let fetched: FetchedCover;

    try {
      fetched = await cover(plugin, url, signal);
    } catch (error) {
      if (isHostError(error) && error.code === 'forbidden') {
        return { kind: 'failed', failure: { reason: 'forbidden', message: error.message } };
      }

      if (isHostError(error) && error.code === 'network') {
        return { kind: 'failed', failure: { reason: 'network', message: error.message } };
      }

      throw error;
    }

    if (fetched.kind === 'status') {
      const message = `The cover ${url} answered with the status ${fetched.status}`;

      return { kind: 'failed', failure: { reason: 'status', status: fetched.status, message } };
    }

    if (fetched.kind === 'type') {
      return { kind: 'failed', failure: { reason: 'type', message: `The cover ${url} is not a JPEG or PNG image` } };
    }

    if (fetched.kind === 'too-large') {
      const message = `The cover ${url} is larger than ${MAX_COVER_BYTES / 2 ** 20} MiB, or than ${MAX_COVER_SIDE} pixels a side`;

      return { kind: 'failed', failure: { reason: 'too-large', message } };
    }

    const path = await folders.keepCover(fetched.bytes, fetched.type === 'image/png' ? '.png' : '.jpg');

    return { kind: 'kept', cover: { path, width: fetched.width, height: fetched.height } };
  }

  /**
   * Reads the playlist of every HLS stream of `entry`, one after another, keeping them in `transfer` as they come, and
   * resolves with them by the order of the streams. Refuses as `forbidden` an item one of whose playlists names an
   * address outside its plugin's sites, before a segment of any is requested.
   */
  async function readPlaylists(entry: Entry, transfer: Running): Promise<(MediaPlaylist | undefined)[]> {
    const playlists: (MediaPlaylist | undefined)[] = [];

    transfer.playlists = playlists;

    for (const requested of entry.streams) {
      playlists.push(
        requested.kind === 'hls' ? await fetchPlaylist(hlsFetch(entry, requested, transfer), requested.url) : undefined
      );
    }

    const sites = plugins.runnable(entry.plugin)?.sites ?? [];
    const outside = playlists
      .flatMap((playlist) => (playlist ? playlistAddresses(playlist) : []))
      .find((url) => !sitesAllow(sites, new URL(url).hostname));

    if (outside !== undefined) {
      throw createHostError({
        code: 'forbidden',
        message: `A download was refused: ${outside} is not on a site the plugin declares`,
      });
    }

    return playlists;
  }

  /**
   * Downloads the stream `index` of `entry` into `partial`, telling how far it has got in `transfer`: an HLS stream as
   * the segments of its playlist, read before, any other as the body of its request.
   */
  async function fetchInto(entry: Entry, index: number, transfer: Running, partial: PartialFile): Promise<void> {
    const requested = entry.streams[index];
    const playlist = transfer.playlists?.[index];

    if (!playlist) {
      await fetchStream(entry, requested, transfer, partial);
      return;
    }

    const segments = playlist.segments.length;

    transfer.segments = { done: 0, count: segments };
    await fetchSegments(hlsFetch(entry, requested, transfer), playlist, partial, (done, bytes) => {
      transfer.segments = { done, count: segments };
      transfer.received = bytes;
      progressed();
    });
  }

  /** What the HLS stream `requested` of `entry` is fetched with, in its plugin's session, with its headers. */
  function hlsFetch(entry: Entry, requested: Stream, transfer: Running): HlsFetch {
    const { signal } = transfer.controller;

    return {
      request: (resource, receive) => stream(entry.plugin, resource, signal, receive),
      ...(requested.headers && { headers: requested.headers }),
      signal,
    };
  }

  /**
   * Requests `requested`, a stream of `entry`, in its plugin's session and writes its body to `partial`, telling how
   * far it has got in `transfer`, and resolves with the bytes the body held.
   */
  function fetchStream(entry: Entry, requested: Stream, transfer: Running, partial: PartialFile): Promise<number> {
    const { url, headers } = requested;

    return stream(entry.plugin, { url, headers }, transfer.controller.signal, (head) => {
      if (head.status < 200 || head.status >= 300) {
        throw new StatusError(head.status, head.url);
      }

      transfer.url = head.url;
      transfer.total = head.size;

      return async (bytes) => {
        await partial.append(bytes);
        transfer.received += bytes.length;
        progressed();
      };
    });
  }

  /**
   * Fetches the thumbnails waiting, in the order their items were queued, while fewer than two are being fetched. One
   * whose plugin may no longer run when its turn comes is not fetched. Nor is one at an address an earlier item of its
   * plugin fetched its thumbnail from, or is fetching it from: the item gets that thumbnail once it is kept, and takes no
   * turn of the two.
   */
  function pumpThumbnails(): void {
    while (!closed && fetchingThumbnails < FETCHING_THUMBNAILS) {
      const wanted = wantedThumbnails.shift();

      if (!wanted) {
        return;
      }

      if (!plugins.runnable(wanted.plugin)) {
        continue;
      }

      const key = `${wanted.plugin} ${wanted.url}`;
      const fetching = keptThumbnails.get(key);

      if (fetching) {
        void shareThumbnail(wanted.id, fetching).catch(() => undefined);
        continue;
      }

      const kept = keepThumbnail(wanted).catch(() => undefined);

      keptThumbnails.set(key, kept);
      fetchingThumbnails += 1;
      void kept.then((thumbnail) => {
        if (!thumbnail) {
          keptThumbnails.delete(key);
        }

        fetchingThumbnails -= 1;
        pumpThumbnails();
      });
    }
  }

  /**
   * Fetches the thumbnail at `url` of the item `id` in the session of its plugin `plugin`, and keeps it. An item whose
   * thumbnail cannot be had or kept stays without one, and so does one whose thumbnail comes once the queue is closed.
   */
  async function keepThumbnail({ id, plugin, url }: WantedThumbnail): Promise<KeptThumbnail | undefined> {
    const fetched = await image(plugin, url, thumbnailFetches.signal);

    if (!fetched || closed) {
      return undefined;
    }

    await mkdir(thumbnails, { recursive: true });
    await writeFile(join(thumbnails, String(id)), fetched.bytes);
    thumbnailKept(id, fetched.type);

    return { id, type: fetched.type };
  }

  /**
   * Gives the item `id` the thumbnail `kept` holds once it is kept, as a hard link to its file. The item stays without
   * one if that thumbnail could not be had or kept, or comes once the queue is closed.
   */
  async function shareThumbnail(id: number, kept: Promise<KeptThumbnail | undefined>): Promise<void> {
    const thumbnail = await kept;

    if (!thumbnail || closed) {
      return;
    }

    await link(join(thumbnails, String(thumbnail.id)), join(thumbnails, String(id)));
    thumbnailKept(id, thumbnail.type);
  }

  /** Records that the item `id` has a thumbnail of the type `type`, as a change of the queue or of the history. */
  function thumbnailKept(id: number, type: ThumbnailType): void {
    setThumbnail(database, id, type);

    const entry = entriesById.get(id);

    if (entry) {
      entry.thumbnail = true;
      notify('queue');
    } else {
      notify('history');
    }
  }

  return {
    enqueue(plugin, request) {
      const sites = plugins.runnable(plugin)?.sites ?? [];
      const outside = [
        ...request.streams.map((requested) => requested.url),
        ...(request.cover ? [request.cover] : []),
      ].find((url) => !sitesAllow(sites, new URL(url).hostname));

      if (outside !== undefined) {
        throw createHostError({
          code: 'forbidden',
          message: `ctx.downloads.enqueue was refused: ${outside} is not on a site the plugin declares`,
        });
      }

      if ((queuedByPlugin.get(plugin) ?? 0) >= MAX_QUEUED_DOWNLOADS) {
        throw createHostError({
          code: 'too-large',
          message: `ctx.downloads.enqueue was refused: the queue holds at most ${MAX_QUEUED_DOWNLOADS} downloads of a plugin that are not over`,
        });
      }

      const folder = folders.folderOf(plugin);
      const id = insertItem(database, {
        plugin,
        key: request.key,
        title: request.title,
        streams: request.streams,
        path: request.path,
        folder,
        tags: request.tags,
        cover: request.cover,
        queuedAt: Date.now(),
      });

      add({
        id,
        plugin,
        ...(request.title !== undefined && { title: request.title }),
        streams: request.streams,
        path: request.path,
        folder,
        ...(request.tags !== undefined && { tags: request.tags }),
        ...(request.cover !== undefined && { cover: request.cover }),
        thumbnail: false,
      });
      notify('queue');

      if (request.thumbnail !== undefined) {
        wantedThumbnails.push({ id, plugin, url: request.thumbnail });
        pumpThumbnails();
      }

      pump();
    },
    downloaded: (plugin, keys) => downloadedKeys(database, plugin, keys),
    states: (plugin, keys) => keyStates(database, plugin, keys),
    write: (plugin, path, content, signal) => folders.write(plugin, path, content, signal),
    queue: (offset, limit) =>
      entries.slice(offset, offset + limit).map(({ id, plugin, title, path, thumbnail, transfer }) => ({
        id,
        plugin,
        ...(title !== undefined && { title }),
        path,
        thumbnail,
        downloading: transfer !== undefined,
      })),
    transfers: () =>
      [...running].flatMap(({ id, transfer }) =>
        transfer
          ? [
              {
                id,
                received: transfer.received,
                total: transfer.total,
                ...(transfer.streams && { streams: transfer.streams }),
                ...(transfer.segments && { segments: transfer.segments }),
                ...(transfer.assembly && { assembly: transfer.assembly }),
              },
            ]
          : []
      ),
    history: (offset, limit) => historyPage(database, offset, limit).map(historyItemOf),
    counts: () => ({ queue: entries.length, history: historyCount }),
    onChange(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    onEmptied(listener) {
      emptiedListeners.add(listener);

      return () => {
        emptiedListeners.delete(listener);
      };
    },
    cancel(id) {
      const entry = entriesById.get(id);

      if (entry) {
        stop(entry, { kind: 'cancelled' });
      }
    },
    cancelAll() {
      const ending: Ending = { kind: 'cancelled' };

      for (const entry of running) {
        entry.transfer?.controller.abort(ending);
      }

      endWaiting(
        entries.filter((entry) => !entry.transfer),
        ending
      );
    },
    retry(id) {
      const item = storedItem(database, id);

      if (!item) {
        throw new Error(`There is no download item ${id}`);
      }

      if (item.state.kind === 'finished') {
        throw new Error(`The download item ${id} finished; only one that failed, was cancelled or stopped is retried`);
      }

      if (item.state.kind === 'queued') {
        return 'queued';
      }

      if (!plugins.runnable(item.plugin)) {
        return 'unavailable';
      }

      if ((queuedByPlugin.get(item.plugin) ?? 0) >= MAX_QUEUED_DOWNLOADS) {
        return 'full';
      }

      requeueItems(database, [id], Date.now());
      add(entryOf(item));
      historyCount -= 1;
      notify('queue');
      notify('history');
      pump();

      return 'queued';
    },
    retryAll() {
      const retried: StoredItem[] = [];
      let left = 0;

      for (const [plugin, count] of countsToRetry(database)) {
        if (plugins.runnable(plugin)) {
          const room = MAX_QUEUED_DOWNLOADS - (queuedByPlugin.get(plugin) ?? 0);
          const items = room > 0 ? itemsToRetry(database, plugin, room) : [];

          for (const item of items) {
            retried.push(item);
          }

          left += count - items.length;
        }
      }

      if (retried.length > 0) {
        retried.sort((first, second) => first.id - second.id);
        requeueItems(
          database,
          retried.map((item) => item.id),
          Date.now()
        );
        retried.forEach((item) => add(entryOf(item)));
        historyCount -= retried.length;
        notify('queue');
        notify('history');
        pump();
      }

      return { queued: retried.length, left };
    },
    retryable() {
      let count = 0;

      for (const [plugin, items] of countsToRetry(database)) {
        if (plugins.runnable(plugin)) {
          count += items;
        }
      }

      return count;
    },
    file(id) {
      const item = storedItem(database, id);

      return item?.state.kind === 'finished' ? join(item.folder, item.state.savedPath) : undefined;
    },
    async thumbnail(id) {
      const item = storedItem(database, id);

      if (item?.thumbnail === undefined) {
        return undefined;
      }

      try {
        return { bytes: await readFile(join(thumbnails, String(id))), type: item.thumbnail };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          return undefined;
        }

        throw error;
      }
    },
    close() {
      closed = true;
      clearTimeout(progressTimer);
      thumbnailFetches.abort();

      for (const shared of covers.values()) {
        shared.fetching.abort();
      }

      stopUnfinished(database, Date.now());

      for (const entry of entries) {
        entry.transfer?.controller.abort({ kind: 'stopped', reason: 'quit' } satisfies Ending);
      }
    },
  };
}

/** How an item whose download stopped with `error` ends: as its download was stopped, if it was, or as failed. */
function endingOf(error: unknown, signal: AbortSignal): Ending {
  if (signal.aborted) {
    return signal.reason as Ending;
  }

  return { kind: 'failed', failure: failureOf(error) };
}

/**
 * Whether the streams of `entry` are put together in one file with ffmpeg, rather than saved as the one stream comes:
 * several streams, an HLS stream, or one with tags or a cover to write.
 */
function putTogether(entry: Entry): boolean {
  return putTogetherWithoutCover(entry) || entry.cover !== undefined;
}

/** Whether the streams of `entry` go through ffmpeg even without a cover: several, an HLS stream, or tags. */
function putTogetherWithoutCover({ streams, tags }: Entry): boolean {
  return streams.length > 1 || streams.some((requested) => requested.kind === 'hls') || tags !== undefined;
}

/** The key the cover at `url` of the plugin `plugin` is shared under: each plugin fetches it in its own session. */
function coverKey(plugin: string, url: string): string {
  return `${plugin} ${url}`;
}

/** `promise`, or a rejection with the reason of `signal` once `signal` is aborted before it settles. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }

    function onAbort(): void {
      reject(signal.reason);
    }

    signal.addEventListener('abort', onAbort, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * The addresses the download of `entry`, running as `transfer`, is still to reach: those its stream is to request,
 * and those of the streams after it. A stream whose playlist is read is to request what its playlist names, from the
 * segment it is at; a stream it is downloading otherwise its address, or the one its request reached once its response
 * came; a stream after it its address. None once its streams are put together.
 */
function addressesAhead(entry: Entry, transfer: Running): string[] {
  if (transfer.assembly) {
    return [];
  }

  const current = transfer.streams?.done ?? 0;

  return entry.streams.slice(current).flatMap((requested, offset) => {
    const playlist = transfer.playlists?.[current + offset];

    if (playlist) {
      return playlistAddresses(playlist, offset === 0 ? (transfer.segments?.done ?? 0) : 0);
    }

    return [offset === 0 ? (transfer.url ?? requested.url) : requested.url];
  });
}

/** Why a download that stopped with `error` failed. */
function failureOf(error: unknown): Failure {
  if (error instanceof FfmpegError) {
    return { kind: 'ffmpeg', reason: error.reason, message: error.message };
  }

  if (error instanceof PlaylistError) {
    return { kind: 'playlist', reason: error.reason, message: error.message };
  }

  if (error instanceof StatusError) {
    return { kind: 'status', status: error.status, message: error.message };
  }

  if (isHostError(error) && error.code === 'forbidden') {
    return { kind: 'forbidden', message: error.message };
  }

  if (isHostError(error) && error.code === 'network') {
    return { kind: 'network', message: error.message };
  }

  const { code, message } = error as NodeJS.ErrnoException;

  return { kind: 'file', message: String(message), ...(code !== undefined && { code }) };
}

/** The item `item`, which is to be queued again, as an entry of the queue. */
function entryOf(item: StoredItem): Entry {
  return {
    id: item.id,
    plugin: item.plugin,
    ...(item.title !== undefined && { title: item.title }),
    streams: item.streams,
    path: item.path,
    folder: item.folder,
    ...(item.tags !== undefined && { tags: item.tags }),
    ...(item.cover !== undefined && { cover: item.cover }),
    thumbnail: item.thumbnail !== undefined,
  };
}

function historyItemOf(item: StoredItem): HistoryItem {
  return {
    id: item.id,
    plugin: item.plugin,
    ...(item.title !== undefined && { title: item.title }),
    path: item.path,
    thumbnail: item.thumbnail !== undefined,
    endedAt: item.endedAt as number,
    ending: item.state as Ending,
  };
}
