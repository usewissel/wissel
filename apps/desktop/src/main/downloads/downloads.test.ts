import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { createHostError } from '@wissel/sdk';
import type { DownloadRequest, Stream } from '@wissel/sdk';
import { MAX_QUEUED_DOWNLOADS } from '@wissel/sdk/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PluginFiles, Plugins } from '../plugins';
import { FfmpegError } from '../postprocess';
import type { Assembly } from '../postprocess';
import { openDatabase } from '../storage';

import { createDownloads } from './downloads';
import type {
  DownloadImage,
  Downloads,
  DownloadsOptions,
  DownloadsPart,
  EmptiedQueue,
  FetchedCover,
  StreamSink,
} from './downloads';
import { endItems, insertItem } from './history';
import type { Ending } from './history';

const PLUGIN = 'example.archive';

const OTHER = 'example.gallery';

const encoder = new TextEncoder();

/** A request of a stream in a plugin's session, played by the test. */
interface StreamCall {
  plugin: string;
  stream: Pick<Stream, 'url' | 'headers'>;
  signal: AbortSignal;
  /** Answers with `status` and a body of `size`, sends `pieces`, and ends the body unless told to keep it open. */
  respond(answer?: { status?: number; size?: number | null; pieces?: string[]; end?: boolean }): Promise<void>;
  /** Fails the request with `error`, as the session fails one. */
  fail(error: Error): void;
}

/** The putting together of an item's streams by ffmpeg, played by the test. */
interface AssemblyCall {
  assembly: Assembly;
  signal: AbortSignal;
  progress(fraction: number): void;
  /** Writes `content` as the result, and resolves. */
  finish(content: string): Promise<void>;
  /** Fails with `error`, as ffmpeg fails. */
  fail(error: Error): void;
}

/** A request of a cover in a plugin's session, played by the test. */
interface CoverCall {
  plugin: string;
  url: string;
  signal: AbortSignal;
  respond(cover: FetchedCover): void;
  fail(error: Error): void;
}

/** The cover of a JPEG image, 300 pixels a side, that the tests answer with. */
const JPEG_COVER: FetchedCover = {
  kind: 'image',
  bytes: encoder.encode('a cover'),
  type: 'image/jpeg',
  width: 300,
  height: 300,
};

const COVER = 'https://archive.org/cover.jpg';

let base: string;
let database: DatabaseSync;
let calls: StreamCall[];
let coverCalls: CoverCall[];
let sites: Map<string, readonly string[]>;
let pluginListeners: (() => void)[];
let images: Map<string, DownloadImage>;
let heldImages: Map<string, (image: DownloadImage | undefined) => void> | null;
let imageRequests: { plugin: string; url: string }[];
let marked: string[];
let changes: DownloadsPart[];
let assemblies: AssemblyCall[];
let ffmpegMissing: boolean;
let created: Downloads | undefined;

const plugins: Pick<Plugins, 'runnable' | 'onChange'> = {
  runnable(id) {
    const declared = sites.get(id);

    return (
      declared && {
        id,
        revision: 1,
        source: 'archive',
        main: 'plugin.js',
        files: {} as PluginFiles,
        sites: declared,
        signIn: [],
      }
    );
  },
  onChange(listener) {
    pluginListeners.push(listener);

    return () => undefined;
  },
};

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'wissel-queue-'));
  database = openDatabase(':memory:');
  calls = [];
  coverCalls = [];
  sites = new Map([
    [PLUGIN, ['archive.org']],
    [OTHER, ['gallery.example']],
  ]);
  pluginListeners = [];
  images = new Map();
  heldImages = null;
  imageRequests = [];
  marked = [];
  changes = [];
  assemblies = [];
  ffmpegMissing = false;
});

afterEach(async () => {
  created?.close();
  created = undefined;
  database.close();
  await rm(base, { recursive: true, force: true });
});

/** Requests a stream as the session does, recording each request in `into` for the test to play. */
function streamInto(into: StreamCall[]): DownloadsOptions['stream'] {
  return (plugin, requested, signal, receive) =>
    new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('The request was cancelled', 'AbortError')), {
        once: true,
      });
      into.push({
        plugin,
        stream: requested,
        signal,
        async respond({ status = 200, size = null, pieces = [], end = true } = {}) {
          let sink: StreamSink;
          let received = 0;

          try {
            sink = receive({ url: requested.url, status, size });
          } catch (error) {
            reject(error as Error);
            return;
          }

          for (const piece of pieces) {
            await sink(encoder.encode(piece));
            received += piece.length;
          }

          if (end) {
            resolve(received);
          }
        },
        fail: reject,
      });
    });
}

/** The queue, recording what it does in the records of the test that creates it. */
function create(): Downloads {
  const [markedHere, callsHere, imageRequestsHere, heldImagesHere] = [marked, calls, imageRequests, heldImages];
  const [assembliesHere, ffmpegMissingHere, coverCallsHere] = [assemblies, ffmpegMissing, coverCalls];
  const downloads = createDownloads({
    database,
    plugins,
    root: join(base, 'Wissel'),
    mark(file) {
      markedHere.push(file);

      return Promise.resolve();
    },
    thumbnails: join(base, 'thumbnails'),
    stream: streamInto(callsHere),
    image(plugin, url) {
      imageRequestsHere.push({ plugin, url });

      return heldImagesHere
        ? new Promise((resolve) => heldImagesHere.set(url, resolve))
        : Promise.resolve(images.get(url));
    },
    cover: (plugin, url, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('The request was cancelled', 'AbortError')), {
          once: true,
        });
        coverCallsHere.push({ plugin, url, signal, respond: resolve, fail: reject });
      }),
    postprocess: {
      ready: () =>
        ffmpegMissingHere
          ? Promise.reject(new FfmpegError('missing', 'ffmpeg is not at /app/ffmpeg'))
          : Promise.resolve(),
      assemble: (assembly, signal, progress) =>
        new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          assembliesHere.push({
            assembly,
            signal,
            progress,
            async finish(content) {
              await writeFile(assembly.output, content);
              resolve();
            },
            fail: reject,
          });
        }),
    },
  });

  downloads.onChange((part) => changes.push(part));
  created = downloads;

  return downloads;
}

/** The request of a file `name` from the plugin's site, saved under the same name, with `fields` over it. */
function file(name: string, fields: Partial<DownloadRequest> = {}): DownloadRequest {
  return { streams: [{ url: `https://archive.org/${name}` }], path: name, ...fields };
}

/**
 * Makes every image the queue created next asks for wait until the test answers it, through the answer kept under its
 * address in the map given.
 */
function holdImages(): Map<string, (image: DownloadImage | undefined) => void> {
  const held = new Map<string, (image: DownloadImage | undefined) => void>();

  heldImages = held;

  return held;
}

/** Changes the plugins as `change` does, and tells the listeners of the plugins. */
function changePlugins(change: () => void): void {
  change();

  for (const listener of pluginListeners) {
    listener();
  }
}

/** The error `queue` throws. */
function refusal(queue: () => void): unknown {
  try {
    queue();
  } catch (error) {
    return error;
  }

  throw new Error('Nothing was thrown');
}

/** The names in the folder of the files not saved yet. */
function partialNames(): Promise<string[]> {
  return readdir(join(base, 'Wissel', '.partial'));
}

/** The request of the stream of `url`, once it is made. */
function callFor(url: string): Promise<StreamCall> {
  return vi.waitFor(() => {
    const call = calls.find((candidate) => candidate.stream.url === url);

    if (!call) {
      throw new Error(`No request of ${url} yet`);
    }

    return call;
  });
}

/** The request of the cover at `url`, once the queue makes it. */
function coverCallFor(url: string): Promise<CoverCall> {
  return vi.waitFor(() => {
    const call = coverCalls.find((candidate) => candidate.url === url);

    if (!call) {
      throw new Error(`No request of the cover ${url} yet`);
    }

    return call;
  });
}

/** The putting together of the `index`-th item to have its streams put together, once ffmpeg is asked for it. */
function assemblyAt(index: number): Promise<AssemblyCall> {
  return vi.waitFor(() => {
    const assembly = assemblies.at(index);

    if (!assembly) {
      throw new Error(`Nothing is put together as the ${index}-th yet`);
    }

    return assembly;
  });
}

/** The putting together of the streams of the first item that has them put together, once ffmpeg is asked for it. */
function assemblyOnce(): Promise<AssemblyCall> {
  return vi.waitFor(() => {
    const [assembly] = assemblies;

    if (!assembly) {
      throw new Error('Nothing is put together yet');
    }

    return assembly;
  });
}

/** A request of a video stream and an audio stream from the plugin's site, put together at `path`. */
function videoAndAudio(path = 'Films/film.mkv'): DownloadRequest {
  return {
    streams: [
      { url: 'https://archive.org/video', headers: { Referer: 'https://archive.org/' } },
      { url: 'https://archive.org/audio' },
    ],
    path,
  };
}

/** Waits until the queue is empty and gives the endings of the history, the last to end first. */
async function historyOnceDone(downloads: Downloads) {
  await vi.waitFor(() => expect(downloads.queue(0, 10)).toEqual([]));

  return downloads.history(0, 100).map(({ path, ending }) => ({ path, ending }));
}

describe('createDownloads', () => {
  describe('queueing', () => {
    it("queues a download, downloads it in its plugin's session, and saves it at its path", async () => {
      const downloads = create();

      downloads.enqueue(
        PLUGIN,
        file('Films/film.mp4', {
          streams: [{ url: 'https://archive.org/film.mp4', headers: { Referer: 'https://archive.org/' } }],
          key: 'film',
          title: 'A film',
        })
      );

      expect(downloads.queue(0, 10)).toEqual([
        { id: 1, plugin: PLUGIN, title: 'A film', path: 'Films/film.mp4', thumbnail: false, downloading: true },
      ]);

      const call = await callFor('https://archive.org/film.mp4');

      expect(call).toMatchObject({
        plugin: PLUGIN,
        stream: { url: 'https://archive.org/film.mp4', headers: { Referer: 'https://archive.org/' } },
      });
      expect(marked).toEqual([join(base, 'Wissel', '.partial', '1')]);

      await call.respond({ size: 4, pieces: ['fi', 'lm'] });

      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'Films/film.mp4', ending: { kind: 'finished', savedPath: 'Films/film.mp4', size: 4 } },
      ]);
      expect(downloads.history(0, 1)).toEqual([
        expect.objectContaining({
          id: 1,
          plugin: PLUGIN,
          title: 'A film',
          thumbnail: false,
          endedAt: expect.any(Number),
        }),
      ]);
      expect(downloads.file(1)).toBe(join(base, 'Wissel', PLUGIN, 'Films', 'film.mp4'));
      expect(await readFile(join(base, 'Wissel', PLUGIN, 'Films', 'film.mp4'), 'utf8')).toBe('film');
      expect(await partialNames()).toEqual([]);
      expect(downloads.downloaded(PLUGIN, ['other', 'film'])).toEqual(['film']);
      expect(downloads.downloaded(OTHER, ['film'])).toEqual([]);
      expect(changes).toContain('history');
    });

    it('downloads three items at a time, in the order they were queued', async () => {
      const downloads = create();

      for (const name of ['a', 'b', 'c', 'd']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      await vi.waitFor(() => expect(calls).toHaveLength(3));

      expect(downloads.queue(0, 10).map((item) => item.downloading)).toEqual([true, true, true, false]);
      expect(calls.map((call) => call.stream.url).sort()).toEqual([
        'https://archive.org/a',
        'https://archive.org/b',
        'https://archive.org/c',
      ]);

      await (await callFor('https://archive.org/b')).respond();

      await callFor('https://archive.org/d');
    });

    it('gives the items of the queue from an offset, in the order they were queued', () => {
      const downloads = create();

      for (const name of ['a', 'b', 'c', 'd', 'e']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      expect(downloads.queue(2, 2).map(({ id, downloading }) => ({ id, downloading }))).toEqual([
        { id: 3, downloading: true },
        { id: 4, downloading: false },
      ]);
      expect(downloads.queue(4, 10).map(({ id }) => id)).toEqual([5]);
      expect(downloads.queue(5, 10)).toEqual([]);
    });

    it('counts the items of the queue and of the history as they are queued, end and are queued again', async () => {
      insertItem(database, {
        plugin: PLUGIN,
        streams: [{ url: 'https://archive.org/left' }],
        path: 'left',
        folder: join(base, 'Wissel', PLUGIN),
        queuedAt: 1,
      });

      const downloads = create();

      expect(downloads.counts()).toEqual({ queue: 0, history: 1 });

      for (const name of ['a', 'b', 'c', 'd', 'e']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      downloads.cancel(6);

      expect(downloads.counts()).toEqual({ queue: 4, history: 2 });

      await vi.waitFor(() => expect(calls).toHaveLength(3));
      changePlugins(() => sites.delete(PLUGIN));

      expect(downloads.counts()).toEqual({ queue: 3, history: 3 });

      await vi.waitFor(() => expect(downloads.counts()).toEqual({ queue: 0, history: 6 }));
      changePlugins(() => sites.set(PLUGIN, ['archive.org']));
      downloads.retry(1);

      expect(downloads.counts()).toEqual({ queue: 1, history: 5 });
    });

    it("refuses a cover outside the plugin's sites as forbidden", () => {
      const downloads = create();

      expect(
        refusal(() => downloads.enqueue(PLUGIN, file('x.mp3', { cover: 'https://example.com/x.jpg' })))
      ).toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: 'ctx.downloads.enqueue was refused: https://example.com/x.jpg is not on a site the plugin declares',
      });
      expect(downloads.counts().queue).toBe(0);
    });

    it("refuses a stream outside the plugin's sites as forbidden", () => {
      expect(
        refusal(() => create().enqueue(PLUGIN, file('x', { streams: [{ url: 'https://example.com/x' }] })))
      ).toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: 'ctx.downloads.enqueue was refused: https://example.com/x is not on a site the plugin declares',
      });
    });

    it("refuses an item any of whose streams is outside the plugin's sites as forbidden", () => {
      const streams = [{ url: 'https://archive.org/video' }, { url: 'https://example.com/audio' }];

      expect(refusal(() => create().enqueue(PLUGIN, file('x.mkv', { streams })))).toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: 'ctx.downloads.enqueue was refused: https://example.com/audio is not on a site the plugin declares',
      });
    });

    it('refuses a download past the most the queue holds of a plugin, and takes those of another', async () => {
      const downloads = create();

      for (let index = 0; index < MAX_QUEUED_DOWNLOADS; index++) {
        downloads.enqueue(PLUGIN, file(`${index}`));
      }

      expect(refusal(() => downloads.enqueue(PLUGIN, file('one more')))).toMatchObject({
        name: 'HostError',
        code: 'too-large',
      });

      downloads.enqueue(OTHER, { streams: [{ url: 'https://gallery.example/x' }], path: 'x' });

      expect(downloads.counts().queue).toBe(MAX_QUEUED_DOWNLOADS + 1);

      await vi.waitFor(() => expect(calls).toHaveLength(3));
    });

    it('takes downloads of a plugin again once its items are over, cancelled or stopped', async () => {
      const downloads = create();
      const fill = () => {
        for (let index = 0; index < MAX_QUEUED_DOWNLOADS; index++) {
          downloads.enqueue(PLUGIN, file(`${index}`));
        }
      };

      fill();
      downloads.cancel(MAX_QUEUED_DOWNLOADS);
      downloads.enqueue(PLUGIN, file('in place of the one cancelled'));

      expect(refusal(() => downloads.enqueue(PLUGIN, file('one more')))).toMatchObject({ code: 'too-large' });

      await vi.waitFor(() => expect(calls).toHaveLength(3));
      changePlugins(() => sites.delete(PLUGIN));
      changePlugins(() => sites.set(PLUGIN, ['archive.org']));
      await vi.waitFor(() => expect(downloads.queue(0, 10)).toEqual([]));
      fill();

      expect(refusal(() => downloads.enqueue(PLUGIN, file('one more')))).toMatchObject({ code: 'too-large' });
    });
  });

  describe('how an item ends', () => {
    it('fails an item whose site answers with a status it does not take, and discards its partial file', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('film.mp4'));
      await (await callFor('https://archive.org/film.mp4')).respond({ status: 404 });

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'film.mp4',
          ending: {
            kind: 'failed',
            failure: {
              kind: 'status',
              status: 404,
              message: 'https://archive.org/film.mp4 answered with the status 404',
            },
          },
        },
      ]);
      expect(await partialNames()).toEqual([]);
    });

    it.each(['forbidden', 'network'] as const)(
      'fails an item whose request the session tells as %s, with its message',
      async (code) => {
        const downloads = create();
        const message = `A download failed: what the session tells as ${code}`;

        downloads.enqueue(PLUGIN, file('film.mp4'));
        (await callFor('https://archive.org/film.mp4')).fail(createHostError({ code, message }));

        expect(await historyOnceDone(downloads)).toEqual([
          { path: 'film.mp4', ending: { kind: 'failed', failure: { kind: code, message } } },
        ]);
        expect(await partialNames()).toEqual([]);
      }
    );

    it('fails an item it cannot save, and discards its partial file', async () => {
      const downloads = create();

      await mkdir(join(base, 'Wissel', PLUGIN), { recursive: true });
      await writeFile(join(base, 'Wissel', PLUGIN, 'Films'), 'a file');
      downloads.enqueue(PLUGIN, file('Films/film.mp4'));
      await (await callFor('https://archive.org/Films/film.mp4')).respond({ pieces: ['film'] });

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'Films/film.mp4',
          ending: {
            kind: 'failed',
            failure: { kind: 'file', message: 'The path Films/film.mp4 leads through Films, which is not a folder' },
          },
        },
      ]);
      expect(await partialNames()).toEqual([]);
    });

    it("fails an item whose partial file cannot be made, with the system's code", async () => {
      const downloads = create();

      await writeFile(join(base, 'Wissel'), 'a file where the root should be');
      downloads.enqueue(PLUGIN, file('film.mp4'));

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'film.mp4',
          ending: { kind: 'failed', failure: { kind: 'file', message: expect.any(String), code: expect.any(String) } },
        },
      ]);
      expect(calls).toEqual([]);
    });

    it('cancels an item waiting for its turn at once, before any request of it', async () => {
      const downloads = create();

      for (const name of ['a', 'b', 'c', 'd']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      downloads.cancel(4);

      expect(downloads.queue(0, 10).map((item) => item.id)).toEqual([1, 2, 3]);
      expect(downloads.history(0, 10)).toEqual([expect.objectContaining({ id: 4, ending: { kind: 'cancelled' } })]);

      await vi.waitFor(() => expect(calls).toHaveLength(3));
      await Promise.all(calls.map((call) => call.respond()));
      await historyOnceDone(downloads);

      expect(calls).toHaveLength(3);
    });

    it('cancels a download, stopping its request, discarding its partial file, and starting the next', async () => {
      const downloads = create();

      for (const name of ['a', 'b', 'c', 'd']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      const call = await callFor('https://archive.org/a');

      await call.respond({ pieces: ['half'], end: false });
      downloads.cancel(1);

      expect(call.signal.aborted).toBe(true);

      await callFor('https://archive.org/d');

      expect(downloads.history(0, 10)).toEqual([expect.objectContaining({ id: 1, ending: { kind: 'cancelled' } })]);
      expect(await partialNames()).not.toContain('1');
    });

    it('lets be a cancel of an item no longer in the queue', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a'));
      await (await callFor('https://archive.org/a')).respond();
      await historyOnceDone(downloads);

      downloads.cancel(1);
      downloads.cancel(7);

      expect(downloads.history(0, 10)).toEqual([
        expect.objectContaining({ id: 1, ending: expect.objectContaining({ kind: 'finished' }) }),
      ]);
    });
  });

  describe("an item's plugin", () => {
    it('stops the items of a plugin that may no longer run, and keeps those of another', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a'));
      downloads.enqueue(OTHER, { streams: [{ url: 'https://gallery.example/b' }], path: 'b' });
      downloads.enqueue(PLUGIN, file('c'));
      downloads.enqueue(PLUGIN, file('d'));
      await vi.waitFor(() => expect(calls).toHaveLength(3));

      changePlugins(() => sites.delete(PLUGIN));

      await vi.waitFor(() => expect(downloads.queue(0, 10).map((item) => item.id)).toEqual([2]));

      expect((await callFor('https://archive.org/a')).signal.aborted).toBe(true);
      expect((await callFor('https://gallery.example/b')).signal.aborted).toBe(false);
      expect((await callFor('https://archive.org/c')).signal.aborted).toBe(true);
      expect(
        downloads
          .history(0, 10)
          .map(({ id, ending }) => ({ id, ending }))
          .sort((left, right) => left.id - right.id)
      ).toEqual([
        { id: 1, ending: { kind: 'stopped', reason: 'plugin' } },
        { id: 3, ending: { kind: 'stopped', reason: 'plugin' } },
        { id: 4, ending: { kind: 'stopped', reason: 'plugin' } },
      ]);
      expect(calls).toHaveLength(3);
    });

    it('ends the waiting items of a plugin that may no longer run in one change of the queue and the history', async () => {
      const downloads = create();

      for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      await vi.waitFor(() => expect(calls).toHaveLength(3));
      changes.length = 0;
      changePlugins(() => sites.delete(PLUGIN));

      expect(changes).toEqual(['queue', 'history', 'retryable']);
      expect(downloads.queue(0, 10).map((item) => item.id)).toEqual([1, 2, 3]);
      expect(downloads.history(0, 10).map(({ id, ending }) => ({ id, ending }))).toEqual([
        { id: 6, ending: { kind: 'stopped', reason: 'plugin' } },
        { id: 5, ending: { kind: 'stopped', reason: 'plugin' } },
        { id: 4, ending: { kind: 'stopped', reason: 'plugin' } },
      ]);

      await vi.waitFor(() => expect(downloads.queue(0, 10)).toEqual([]));
    });

    it('keeps downloading when its plugin is read again or updated with the same sites', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a'));

      const call = await callFor('https://archive.org/a');

      await call.respond({ pieces: ['half'], end: false });
      changePlugins(() => undefined);

      expect(call.signal.aborted).toBe(false);
      expect(downloads.queue(0, 10)).toHaveLength(1);
    });

    it("stops a download once its plugin's sites no longer take the address it downloads from", async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a'));

      const call = await callFor('https://archive.org/a');

      await call.respond({ pieces: ['half'], end: false });
      changePlugins(() => sites.set(PLUGIN, ['gallery.example']));

      expect(call.signal.aborted).toBe(true);
      expect(await historyOnceDone(downloads)).toEqual([{ path: 'a', ending: { kind: 'stopped', reason: 'plugin' } }]);
    });

    it("stops a download once its plugin's sites no longer take its address, before its response comes", async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a'));

      const call = await callFor('https://archive.org/a');

      changePlugins(() => sites.set(PLUGIN, ['gallery.example']));

      expect(call.signal.aborted).toBe(true);
      expect(await historyOnceDone(downloads)).toEqual([{ path: 'a', ending: { kind: 'stopped', reason: 'plugin' } }]);
    });

    it('retries an item from the start, at the end of the queue, once its plugin may run again', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a'));
      await (await callFor('https://archive.org/a')).respond({ status: 500 });
      await historyOnceDone(downloads);

      changePlugins(() => sites.delete(PLUGIN));

      expect(downloads.retry(1)).toBe('unavailable');

      changePlugins(() => sites.set(PLUGIN, ['archive.org']));

      expect(downloads.retry(1)).toBe('queued');
      expect(downloads.retry(1)).toBe('queued');
      expect(downloads.queue(0, 10)).toEqual([expect.objectContaining({ id: 1, downloading: true })]);
      expect(downloads.history(0, 10)).toEqual([]);

      await vi.waitFor(() => expect(calls).toHaveLength(2));
      await calls[1].respond({ pieces: ['again'] });

      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'a', ending: { kind: 'finished', savedPath: 'a', size: 5 } },
      ]);
    });

    it('refuses to retry an item that finished, or no item', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a'));
      await (await callFor('https://archive.org/a')).respond();
      await historyOnceDone(downloads);

      expect(() => downloads.retry(1)).toThrow('The download item 1 finished');
      expect(() => downloads.retry(2)).toThrow('There is no download item 2');
    });
  });

  describe('every item at once', () => {
    const failed: Ending = { kind: 'failed', failure: { kind: 'network', message: 'net::ERR_FAILED' } };

    /** Keeps an item of `plugin` from its site, numbered in the order it was kept, that ended as `ending`. */
    function ended(plugin: string, ending: Ending): number {
      const id = insertItem(database, {
        plugin,
        streams: [{ url: `https://${plugin === OTHER ? 'gallery.example' : 'archive.org'}/kept` }],
        path: 'kept',
        folder: join(base, 'Wissel', plugin),
        queuedAt: 1,
      });

      endItems(database, [id], ending, 2);

      return id;
    }

    it('retries the items that failed or stopped of plugins that may run, at the end of the queue in the order they were first queued, in one change', () => {
      const first = ended(PLUGIN, failed);

      ended(PLUGIN, { kind: 'cancelled' });

      const second = ended(OTHER, { kind: 'stopped', reason: 'quit' });

      ended(PLUGIN, { kind: 'finished', savedPath: 'kept', size: 1 });

      const third = ended(PLUGIN, { kind: 'stopped', reason: 'plugin' });

      ended('example.gone', failed);

      const downloads = create();

      expect(downloads.retryable()).toBe(3);

      downloads.enqueue(PLUGIN, file('a'));
      changes.length = 0;

      expect(downloads.retryAll()).toEqual({ queued: 3, left: 0 });
      expect(downloads.queue(0, 10).map(({ id }) => id)).toEqual([7, first, second, third]);
      expect(changes.filter((part) => part === 'history')).toEqual(['history']);
      expect(downloads.counts()).toEqual({ queue: 4, history: 3 });
      expect(downloads.retryable()).toBe(0);
      expect(
        downloads
          .history(0, 10)
          .map(({ ending }) => ending.kind)
          .sort()
      ).toEqual(['cancelled', 'failed', 'finished']);
    });

    it('retries as many items of a plugin as the queue takes, and tells how many it left', () => {
      const [first, second, third] = [ended(PLUGIN, failed), ended(PLUGIN, failed), ended(PLUGIN, failed)];
      const other = ended(OTHER, failed);
      const downloads = create();

      for (let index = 0; index < MAX_QUEUED_DOWNLOADS - 1; index++) {
        downloads.enqueue(PLUGIN, file(`${index}`));
      }

      expect(downloads.retryAll()).toEqual({ queued: 2, left: 2 });
      expect(downloads.queue(MAX_QUEUED_DOWNLOADS - 1, 10).map(({ id }) => id)).toEqual([first, other]);
      expect(downloads.retry(second)).toBe('full');
      expect(downloads.retryable()).toBe(2);
      expect(downloads.history(0, 10).map(({ id }) => id)).toEqual([third, second]);
    });

    it('cancels every item, those waiting in one change and those downloading as their downloads stop', async () => {
      const downloads = create();

      for (const name of ['a', 'b', 'c', 'd', 'e']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      await vi.waitFor(() => expect(calls).toHaveLength(3));
      changes.length = 0;
      downloads.cancelAll();

      expect(changes).toEqual(['queue', 'history']);
      expect(calls.map((call) => call.signal.aborted)).toEqual([true, true, true]);

      await vi.waitFor(() => expect(downloads.counts()).toEqual({ queue: 0, history: 5 }));

      expect(downloads.history(0, 10).map(({ ending }) => ending)).toEqual(Array(5).fill({ kind: 'cancelled' }));
      expect(downloads.retryAll()).toEqual({ queued: 0, left: 0 });
      expect(calls).toHaveLength(3);
    });

    it('counts the items that may be retried of the plugins that may run, and tells when the plugins change', () => {
      ended(PLUGIN, failed);
      ended(OTHER, { kind: 'stopped', reason: 'plugin' });

      const downloads = create();

      expect(downloads.retryable()).toBe(2);

      changes.length = 0;
      changePlugins(() => sites.delete(OTHER));

      expect(downloads.retryable()).toBe(1);
      expect(changes).toEqual(['retryable']);
    });
  });

  describe('once the queue is empty', () => {
    it('tells how the items that ended since it was last empty ended, those cancelled left out', async () => {
      const downloads = create();
      const emptied: EmptiedQueue[] = [];

      downloads.onEmptied((ended) => emptied.push(ended));

      for (const name of ['a', 'b', 'c', 'd']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      downloads.cancel(4);
      await (await callFor('https://archive.org/a')).respond();
      await (await callFor('https://archive.org/b')).respond({ status: 500 });

      expect(emptied).toEqual([]);

      await (await callFor('https://archive.org/c')).respond();
      await vi.waitFor(() => expect(emptied).toEqual([{ finished: 2, failed: 1 }]));

      downloads.enqueue(PLUGIN, file('e'));
      downloads.enqueue(PLUGIN, file('f'));
      await vi.waitFor(() => expect(calls).toHaveLength(5));
      changePlugins(() => sites.delete(PLUGIN));

      await vi.waitFor(() =>
        expect(emptied).toEqual([
          { finished: 2, failed: 1 },
          { finished: 0, failed: 2 },
        ])
      );
    });

    it('tells nothing as the app quits', async () => {
      const downloads = create();
      const emptied: EmptiedQueue[] = [];

      downloads.onEmptied((ended) => emptied.push(ended));
      downloads.enqueue(PLUGIN, file('a'));
      await callFor('https://archive.org/a');
      downloads.close();
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(emptied).toEqual([]);
    });
  });

  describe('when the app starts', () => {
    it('stops the items an earlier run left not over as quit, and deletes the partial files it left', async () => {
      const item = {
        plugin: PLUGIN,
        streams: [{ url: 'https://archive.org/a' }],
        folder: join(base, 'Wissel', PLUGIN),
      };

      insertItem(database, { ...item, path: 'a', queuedAt: 1 });
      insertItem(database, { ...item, path: 'b', queuedAt: 2 });
      await mkdir(join(base, 'Wissel', '.partial'), { recursive: true });
      await writeFile(join(base, 'Wissel', '.partial', '1'), 'left by the run before');

      const downloads = create();

      expect(downloads.queue(0, 10)).toEqual([]);
      expect(downloads.history(0, 10).map(({ ending }) => ending)).toEqual([
        { kind: 'stopped', reason: 'quit' },
        { kind: 'stopped', reason: 'quit' },
      ]);

      await vi.waitFor(() => expect(stat(join(base, 'Wissel', '.partial'))).rejects.toMatchObject({ code: 'ENOENT' }));
    });

    it('stops every item not over yet as the app quits, and every download with it', async () => {
      const downloads = create();

      for (const name of ['a', 'b', 'c', 'd']) {
        downloads.enqueue(PLUGIN, file(name));
      }

      await vi.waitFor(() => expect(calls).toHaveLength(3));

      downloads.close();

      expect(calls.map((call) => call.signal.aborted)).toEqual([true, true, true]);
      expect(downloads.history(0, 10).map(({ ending }) => ending)).toEqual(
        Array(4).fill({ kind: 'stopped', reason: 'quit' })
      );

      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(calls).toHaveLength(3);
    });

    it('touches no folder while it keeps no item', async () => {
      create();

      await expect(stat(join(base, 'Wissel'))).rejects.toMatchObject({ code: 'ENOENT' });
    });
  });

  describe('streams put together', () => {
    it('downloads the streams one after another, each to a file, puts them together and saves the result, marked', async () => {
      const downloads = create();
      const folder = join(base, 'Wissel', '.partial', '1');

      downloads.enqueue(PLUGIN, videoAndAudio());

      const video = await callFor('https://archive.org/video');

      expect(video.stream).toEqual({ url: 'https://archive.org/video', headers: { Referer: 'https://archive.org/' } });
      expect(calls).toHaveLength(1);

      await video.respond({ pieces: ['vid'] });
      await (await callFor('https://archive.org/audio')).respond({ pieces: ['aud'] });

      const assembly = await assemblyOnce();

      expect(assembly.assembly).toEqual({
        inputs: [join(folder, '0'), join(folder, '1')],
        output: join(folder, 'result'),
        container: '.mkv',
      });
      expect(await readFile(join(folder, '0'), 'utf8')).toBe('vid');
      expect(await readFile(join(folder, '1'), 'utf8')).toBe('aud');
      expect(marked).toEqual([]);

      await assembly.finish('a film');

      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'Films/film.mkv', ending: { kind: 'finished', savedPath: 'Films/film.mkv', size: 6 } },
      ]);
      expect(marked).toEqual([join(folder, 'result')]);
      expect(await readFile(join(base, 'Wissel', PLUGIN, 'Films', 'film.mkv'), 'utf8')).toBe('a film');
      expect(await partialNames()).toEqual([]);
    });

    it('puts them together in the container the extension of the path names, in any case', async () => {
      create().enqueue(PLUGIN, videoAndAudio('film.MP4'));

      await (await callFor('https://archive.org/video')).respond();
      await (await callFor('https://archive.org/audio')).respond();

      expect((await assemblyOnce()).assembly.container).toBe('.mp4');
    });

    it('tells how many streams are downloaded, then the share of the result written', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, videoAndAudio());

      const video = await callFor('https://archive.org/video');

      expect(downloads.transfers()).toEqual([{ id: 1, received: 0, total: null, streams: { done: 0, count: 2 } }]);

      await video.respond({ size: 3, pieces: ['vid'] });

      const audio = await callFor('https://archive.org/audio');

      expect(downloads.transfers()).toEqual([{ id: 1, received: 0, total: null, streams: { done: 1, count: 2 } }]);

      await audio.respond({ size: 2, pieces: ['au'] });

      const assembly = await assemblyOnce();

      expect(downloads.transfers()).toEqual([
        { id: 1, received: 2, total: 2, streams: { done: 2, count: 2 }, assembly: { fraction: null } },
      ]);

      assembly.progress(0.4);

      expect(downloads.transfers()).toEqual([
        { id: 1, received: 2, total: 2, streams: { done: 2, count: 2 }, assembly: { fraction: 0.4 } },
      ]);

      changes = [];
      await vi.waitFor(() => expect(changes).toEqual(['transfers']));
    });

    it('fails an item as ffmpeg is not there before it requests any of its streams', async () => {
      ffmpegMissing = true;

      const downloads = create();

      downloads.enqueue(PLUGIN, videoAndAudio());

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'Films/film.mkv',
          ending: {
            kind: 'failed',
            failure: { kind: 'ffmpeg', reason: 'missing', message: 'ffmpeg is not at /app/ffmpeg' },
          },
        },
      ]);
      expect(calls).toEqual([]);
    });

    it('fails an item ffmpeg fails to put together, and discards its partial folder', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, videoAndAudio());
      await (await callFor('https://archive.org/video')).respond({ pieces: ['vid'] });
      await (await callFor('https://archive.org/audio')).respond({ pieces: ['aud'] });
      (await assemblyOnce()).fail(new FfmpegError('failed', 'ffmpeg exited with the code 1: Invalid data'));

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'Films/film.mkv',
          ending: {
            kind: 'failed',
            failure: { kind: 'ffmpeg', reason: 'failed', message: 'ffmpeg exited with the code 1: Invalid data' },
          },
        },
      ]);
      expect(await partialNames()).toEqual([]);
      expect(await readdir(join(base, 'Wissel'))).toEqual(['.partial']);
    });

    it('fails an item whose stream fails, puts nothing together, and discards its partial folder', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, videoAndAudio());
      await (await callFor('https://archive.org/video')).respond({ pieces: ['vid'] });
      (await callFor('https://archive.org/audio')).fail(
        createHostError({ code: 'network', message: 'A download: https://archive.org/audio broke off' })
      );

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'Films/film.mkv',
          ending: {
            kind: 'failed',
            failure: { kind: 'network', message: 'A download: https://archive.org/audio broke off' },
          },
        },
      ]);
      expect(assemblies).toEqual([]);
      expect(await partialNames()).toEqual([]);
    });

    it('cancels an item while its streams are put together, stopping ffmpeg, and discards its partial folder', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, videoAndAudio());
      await (await callFor('https://archive.org/video')).respond();
      await (await callFor('https://archive.org/audio')).respond();

      const assembly = await assemblyOnce();

      downloads.cancel(1);

      expect(assembly.signal.aborted).toBe(true);
      expect(await historyOnceDone(downloads)).toEqual([{ path: 'Films/film.mkv', ending: { kind: 'cancelled' } }]);
      await vi.waitFor(async () => expect(await partialNames()).toEqual([]));
    });

    it('stops an item while its streams are put together as the app quits, stopping ffmpeg', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, videoAndAudio());
      await (await callFor('https://archive.org/video')).respond();
      await (await callFor('https://archive.org/audio')).respond();

      const assembly = await assemblyOnce();

      downloads.close();

      expect(assembly.signal.aborted).toBe(true);
      expect(downloads.history(0, 10).map(({ ending }) => ending)).toEqual([{ kind: 'stopped', reason: 'quit' }]);
    });

    it("stops an item once its plugin's sites no longer take a stream it is still to download", async () => {
      sites.set(PLUGIN, ['archive.org', 'cdn.archive.org']);

      const downloads = create();

      downloads.enqueue(PLUGIN, {
        streams: [{ url: 'https://archive.org/video' }, { url: 'https://cdn.archive.org/audio' }],
        path: 'film.mkv',
      });

      const video = await callFor('https://archive.org/video');

      await video.respond({ pieces: ['half'], end: false });
      changePlugins(() => sites.set(PLUGIN, ['archive.org']));

      expect(video.signal.aborted).toBe(true);
      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'film.mkv', ending: { kind: 'stopped', reason: 'plugin' } },
      ]);
    });

    it("puts the streams together once its plugin's sites no longer take those it downloaded", async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, videoAndAudio());
      await (await callFor('https://archive.org/video')).respond();
      await (await callFor('https://archive.org/audio')).respond();

      const assembly = await assemblyOnce();

      changePlugins(() => sites.set(PLUGIN, ['gallery.example']));

      expect(assembly.signal.aborted).toBe(false);

      await assembly.finish('a film');

      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'Films/film.mkv', ending: { kind: 'finished', savedPath: 'Films/film.mkv', size: 6 } },
      ]);
    });

    it('puts the one stream of an item with tags through ffmpeg, which writes them into the result', async () => {
      const downloads = create();
      const folder = join(base, 'Wissel', '.partial', '1');
      const tags = { title: 'Ворон', artist: 'Edgar Allan Poe', track: { number: 3, total: 12 } };

      downloads.enqueue(PLUGIN, file('Album/03 The Raven.mp3', { tags }));
      await (await callFor('https://archive.org/Album/03 The Raven.mp3')).respond({ pieces: ['mp3'] });

      const assembly = await assemblyOnce();

      expect(assembly.assembly).toEqual({
        inputs: [join(folder, '0')],
        output: join(folder, 'result'),
        container: '.mp3',
        tags,
      });
      expect(await readFile(join(folder, '0'), 'utf8')).toBe('mp3');

      await assembly.finish('a tagged track');

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'Album/03 The Raven.mp3',
          ending: { kind: 'finished', savedPath: 'Album/03 The Raven.mp3', size: 14 },
        },
      ]);
      expect(await readFile(join(base, 'Wissel', PLUGIN, 'Album', '03 The Raven.mp3'), 'utf8')).toBe('a tagged track');
    });

    it('looks for ffmpeg before it requests the stream of an item with tags', async () => {
      ffmpegMissing = true;

      const downloads = create();

      downloads.enqueue(PLUGIN, file('Track.mp3', { tags: { title: 'A track' } }));

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'Track.mp3',
          ending: {
            kind: 'failed',
            failure: { kind: 'ffmpeg', reason: 'missing', message: 'ffmpeg is not at /app/ffmpeg' },
          },
        },
      ]);
      expect(calls).toEqual([]);
    });

    it('retries an item with the tags it was queued with', async () => {
      const tags = { title: 'A track', date: '1845' };
      const downloads = create();

      downloads.enqueue(PLUGIN, file('Track.mp3', { tags }));
      (await callFor('https://archive.org/Track.mp3')).fail(createHostError({ code: 'network', message: 'broke off' }));
      await historyOnceDone(downloads);
      calls.length = 0;

      expect(downloads.retry(1)).toBe('queued');

      await (await callFor('https://archive.org/Track.mp3')).respond();

      expect((await assemblyOnce()).assembly.tags).toEqual(tags);
    });

    it('retries an item from the start, downloading every stream again', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, videoAndAudio());
      await (await callFor('https://archive.org/video')).respond();
      (await callFor('https://archive.org/audio')).fail(createHostError({ code: 'network', message: 'broke off' }));
      await historyOnceDone(downloads);
      calls.length = 0;

      expect(downloads.retry(1)).toBe('queued');

      await (await callFor('https://archive.org/video')).respond({ pieces: ['vid'] });
      await (await callFor('https://archive.org/audio')).respond({ pieces: ['aud'] });
      await (await assemblyOnce()).finish('a film');

      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'Films/film.mkv', ending: { kind: 'finished', savedPath: 'Films/film.mkv', size: 6 } },
      ]);
    });
  });

  describe('covers', () => {
    it("fetches the cover of an item in its plugin's session before its stream, and deletes its file once it is over", async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('Track.mp3', { tags: { title: 'A track' }, cover: COVER }));

      const coverCall = await coverCallFor(COVER);

      expect(coverCall.plugin).toBe(PLUGIN);
      expect(calls).toEqual([]);

      coverCall.respond(JPEG_COVER);
      await (await callFor('https://archive.org/Track.mp3')).respond({ pieces: ['mp3'] });

      const assembly = await assemblyOnce();
      const { cover } = assembly.assembly;

      expect(cover).toEqual({
        path: expect.stringMatching(/\/Wissel\/\.partial\/cover-[0-9a-f-]+\.jpg$/),
        width: 300,
        height: 300,
      });
      expect(assembly.assembly.tags).toEqual({ title: 'A track' });
      expect(await readFile(cover?.path as string, 'utf8')).toBe('a cover');

      await assembly.finish('a track with a cover');

      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'Track.mp3', ending: { kind: 'finished', savedPath: 'Track.mp3', size: 20 } },
      ]);
      await vi.waitFor(async () => expect(await partialNames()).toEqual([]));
    });

    it('names the file of a PNG cover as one', async () => {
      create().enqueue(PLUGIN, file('Track.m4a', { cover: COVER }));
      (await coverCallFor(COVER)).respond({ ...JPEG_COVER, type: 'image/png' });
      await (await callFor('https://archive.org/Track.m4a')).respond();

      expect((await assemblyOnce()).assembly.cover?.path).toMatch(/\.png$/);
    });

    it('fetches a cover once for every item of its plugin that names it while the queue holds them', async () => {
      const downloads = create();

      for (let index = 0; index < 5; index++) {
        downloads.enqueue(PLUGIN, file(`${index}.mp3`, { cover: COVER }));
      }

      downloads.enqueue(OTHER, {
        streams: [{ url: 'https://gallery.example/x.mp3' }],
        path: 'x.mp3',
        cover: 'https://gallery.example/cover.jpg',
      });

      (await coverCallFor(COVER)).respond(JPEG_COVER);

      for (let index = 0; index < 5; index++) {
        await (await callFor(`https://archive.org/${index}.mp3`)).respond();
        await (await assemblyAt(index)).finish('a track');
      }

      await vi.waitFor(() => expect(downloads.counts().history).toBe(5));
      await coverCallFor('https://gallery.example/cover.jpg');

      expect(coverCalls.map(({ plugin, url }) => ({ plugin, url }))).toEqual([
        { plugin: PLUGIN, url: COVER },
        { plugin: OTHER, url: 'https://gallery.example/cover.jpg' },
      ]);
      expect(new Set(assemblies.slice(0, 5).map(({ assembly }) => assembly.cover?.path)).size).toBe(1);
      await vi.waitFor(async () => expect(await partialNames()).toEqual([]));
    });

    it('saves without the cover every item that names one it could not have, asking once, each telling why', async () => {
      const downloads = create();
      const tags = { title: 'A track' };

      downloads.enqueue(PLUGIN, file('1.mp3', { key: '1', tags, cover: COVER }));
      downloads.enqueue(PLUGIN, file('2.mp3', { key: '2', tags, cover: COVER }));
      (await coverCallFor(COVER)).respond({ kind: 'status', status: 404 });

      for (const [index, name] of ['1.mp3', '2.mp3'].entries()) {
        await (await callFor(`https://archive.org/${name}`)).respond({ pieces: ['mp3'] });

        const assembly = await assemblyAt(index);

        expect(assembly.assembly.tags).toEqual(tags);
        expect(assembly.assembly).not.toHaveProperty('cover');

        await assembly.finish('a track');
      }

      const coverFailure = {
        reason: 'status',
        status: 404,
        message: 'The cover https://archive.org/cover.jpg answered with the status 404',
      };

      expect(await historyOnceDone(downloads)).toEqual([
        { path: '2.mp3', ending: { kind: 'finished', savedPath: '2.mp3', size: 7, coverFailure } },
        { path: '1.mp3', ending: { kind: 'finished', savedPath: '1.mp3', size: 7, coverFailure } },
      ]);
      expect(coverCalls).toHaveLength(1);
      expect(downloads.downloaded(PLUGIN, ['1', '2'])).toEqual(['1', '2']);
    });

    it.each([
      [{ kind: 'type' }, 'type', 'The cover https://archive.org/cover.jpg is not a JPEG or PNG image'],
      [
        { kind: 'too-large' },
        'too-large',
        'The cover https://archive.org/cover.jpg is larger than 16 MiB, or than 8192 pixels a side',
      ],
    ] as const)(
      'saves the one plain stream of an item with no tags as it comes once its cover is %j, telling %s',
      async (answer, reason, message) => {
        const downloads = create();

        downloads.enqueue(PLUGIN, file('Track.mp3', { cover: COVER }));
        (await coverCallFor(COVER)).respond(answer);
        await (await callFor('https://archive.org/Track.mp3')).respond({ pieces: ['mp3 as it comes'] });

        expect(await historyOnceDone(downloads)).toEqual([
          {
            path: 'Track.mp3',
            ending: { kind: 'finished', savedPath: 'Track.mp3', size: 15, coverFailure: { reason, message } },
          },
        ]);
        expect(assemblies).toEqual([]);
        expect(await readFile(join(base, 'Wissel', PLUGIN, 'Track.mp3'), 'utf8')).toBe('mp3 as it comes');
      }
    );

    it.each(['forbidden', 'network'] as const)(
      'saves an item without its cover once the request for it is refused or fails on the way as %s',
      async (code) => {
        const downloads = create();

        downloads.enqueue(PLUGIN, file('Track.mp3', { cover: COVER }));
        (await coverCallFor(COVER)).fail(createHostError({ code, message: 'A request for a cover was refused' }));
        await (await callFor('https://archive.org/Track.mp3')).respond({ pieces: ['mp3'] });

        expect(await historyOnceDone(downloads)).toEqual([
          {
            path: 'Track.mp3',
            ending: {
              kind: 'finished',
              savedPath: 'Track.mp3',
              size: 3,
              coverFailure: { reason: code, message: 'A request for a cover was refused' },
            },
          },
        ]);
      }
    );

    it('puts the streams of an item together without its cover once that could not be had', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, { ...videoAndAudio('Films/film.m4a'), cover: COVER });
      (await coverCallFor(COVER)).respond({ kind: 'type' });
      await (await callFor('https://archive.org/video')).respond({ pieces: ['vid'] });
      await (await callFor('https://archive.org/audio')).respond({ pieces: ['aud'] });

      const assembly = await assemblyOnce();

      expect(assembly.assembly.inputs).toHaveLength(2);
      expect(assembly.assembly).not.toHaveProperty('cover');

      await assembly.finish('a film');

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'Films/film.m4a',
          ending: {
            kind: 'finished',
            savedPath: 'Films/film.m4a',
            size: 6,
            coverFailure: {
              reason: 'type',
              message: 'The cover https://archive.org/cover.jpg is not a JPEG or PNG image',
            },
          },
        },
      ]);
    });

    it("fails an item whose cover cannot be kept on the disk, with the system's code, before any request of its stream", async () => {
      const downloads = create();

      await writeFile(join(base, 'Wissel'), 'a file where the root should be');
      downloads.enqueue(PLUGIN, file('Track.mp3', { cover: COVER }));
      (await coverCallFor(COVER)).respond(JPEG_COVER);

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'Track.mp3',
          ending: { kind: 'failed', failure: { kind: 'file', message: expect.any(String), code: expect.any(String) } },
        },
      ]);
      expect(calls).toEqual([]);
    });

    it('retries an item the history holds as failed for its cover, asking for the cover again', async () => {
      const id = insertItem(database, {
        plugin: PLUGIN,
        streams: [{ url: 'https://archive.org/Track.mp3' }],
        path: 'Track.mp3',
        folder: join(base, 'Wissel', PLUGIN),
        cover: COVER,
        queuedAt: 1,
      });
      const failure = {
        kind: 'cover',
        reason: 'status',
        status: 404,
        message: 'The cover https://archive.org/cover.jpg answered with the status 404',
      } as const;

      endItems(database, [id], { kind: 'failed', failure }, 2);

      const downloads = create();

      expect(downloads.history(0, 10)).toMatchObject([{ id, ending: { kind: 'failed', failure } }]);
      expect(downloads.retry(id)).toBe('queued');

      (await coverCallFor(COVER)).respond(JPEG_COVER);
      await (await callFor('https://archive.org/Track.mp3')).respond();

      expect((await assemblyOnce()).assembly.cover).toMatchObject({ width: 300, height: 300 });
    });

    it('stops fetching a cover once no item of the queue names it, and not before', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('1.mp3', { cover: COVER }));
      downloads.enqueue(PLUGIN, file('2.mp3', { cover: COVER }));

      const coverCall = await coverCallFor(COVER);

      downloads.cancel(1);
      await vi.waitFor(() => expect(downloads.counts().queue).toBe(1));

      expect(coverCall.signal.aborted).toBe(false);

      downloads.cancel(2);

      expect(await historyOnceDone(downloads)).toEqual([
        { path: '2.mp3', ending: { kind: 'cancelled' } },
        { path: '1.mp3', ending: { kind: 'cancelled' } },
      ]);
      expect(coverCall.signal.aborted).toBe(true);
    });

    it('stops fetching a cover as the app quits', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('Track.mp3', { cover: COVER }));

      const coverCall = await coverCallFor(COVER);

      downloads.close();

      expect(coverCall.signal.aborted).toBe(true);
    });
  });

  describe('HLS streams', () => {
    /** A media playlist of a segment of 6 seconds and one of 4, at the address of the playlist. */
    const PLAYLIST = '#EXTM3U\n#EXTINF:6,\n0.ts\n#EXTINF:4,\n1.ts\n#EXT-X-ENDLIST\n';

    /** A request of the HLS stream at `url`, put together at `path`. */
    function hls(url = 'https://archive.org/film/index.m3u8', path = 'film.mp4'): DownloadRequest {
      return { streams: [{ url, kind: 'hls', headers: { Referer: 'https://archive.org/' } }], path };
    }

    it('reads its playlist, joins its segments into its file one after another, and puts it together', async () => {
      const downloads = create();
      const folder = join(base, 'Wissel', '.partial', '1');

      downloads.enqueue(PLUGIN, hls());
      await (await callFor('https://archive.org/film/index.m3u8')).respond({ pieces: [PLAYLIST] });

      const first = await callFor('https://archive.org/film/0.ts');

      expect(first.stream).toEqual({
        url: 'https://archive.org/film/0.ts',
        headers: { Referer: 'https://archive.org/' },
      });
      expect(calls).toHaveLength(2);

      await first.respond({ pieces: ['zero|'] });
      await (await callFor('https://archive.org/film/1.ts')).respond({ pieces: ['one'] });

      const assembly = await assemblyOnce();

      expect(assembly.assembly).toEqual({
        inputs: [join(folder, '0')],
        output: join(folder, 'result'),
        container: '.mp4',
        duration: 10,
      });
      expect(await readFile(join(folder, '0'), 'utf8')).toBe('zero|one');

      await assembly.finish('a film');

      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'film.mp4', ending: { kind: 'finished', savedPath: 'film.mp4', size: 6 } },
      ]);
    });

    it('tells how many of its segments are done, and the bytes they hold', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, hls());
      await (await callFor('https://archive.org/film/index.m3u8')).respond({ pieces: [PLAYLIST] });

      const first = await callFor('https://archive.org/film/0.ts');

      expect(downloads.transfers()).toEqual([{ id: 1, received: 0, total: null, segments: { done: 0, count: 2 } }]);

      await first.respond({ pieces: ['zero|'] });
      await callFor('https://archive.org/film/1.ts');

      expect(downloads.transfers()).toEqual([{ id: 1, received: 5, total: null, segments: { done: 1, count: 2 } }]);
    });

    it('reads the playlists of every HLS stream of an item before a segment of any', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, {
        streams: [
          { url: 'https://archive.org/film/video.m3u8', kind: 'hls' },
          { url: 'https://archive.org/film/audio.m3u8', kind: 'hls' },
        ],
        path: 'film.mkv',
      });
      await (
        await callFor('https://archive.org/film/video.m3u8')
      ).respond({
        pieces: ['#EXTM3U\n#EXTINF:6,\nv0.ts\n#EXT-X-ENDLIST\n'],
      });
      await (
        await callFor('https://archive.org/film/audio.m3u8')
      ).respond({
        pieces: ['#EXTM3U\n#EXTINF:6.5,\na0.aac\n#EXT-X-ENDLIST\n'],
      });
      await (await callFor('https://archive.org/film/v0.ts')).respond({ pieces: ['video'] });
      await (await callFor('https://archive.org/film/a0.aac')).respond({ pieces: ['audio'] });

      expect(calls.map((call) => call.stream.url)).toEqual([
        'https://archive.org/film/video.m3u8',
        'https://archive.org/film/audio.m3u8',
        'https://archive.org/film/v0.ts',
        'https://archive.org/film/a0.aac',
      ]);
      expect((await assemblyOnce()).assembly).toMatchObject({ container: '.mkv', duration: 6.5 });
    });

    it('fails an item whose playlist the host does not download, and requests nothing more', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, hls());
      await (
        await callFor('https://archive.org/film/index.m3u8')
      ).respond({
        pieces: ['#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n'],
      });

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'film.mp4',
          ending: {
            kind: 'failed',
            failure: {
              kind: 'playlist',
              reason: 'master',
              message: expect.stringMatching(/^https:\/\/archive\.org\/film\/index\.m3u8 is a master playlist/),
            },
          },
        },
      ]);
      expect(calls).toHaveLength(1);
      expect(assemblies).toEqual([]);
    });

    it("refuses an item whose playlist names an address outside its plugin's sites, before a segment", async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, hls());
      await (
        await callFor('https://archive.org/film/index.m3u8')
      ).respond({
        pieces: ['#EXTM3U\n#EXTINF:6,\n0.ts\n#EXTINF:6,\nhttps://example.com/1.ts\n#EXT-X-ENDLIST\n'],
      });

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'film.mp4',
          ending: {
            kind: 'failed',
            failure: {
              kind: 'forbidden',
              message: 'A download was refused: https://example.com/1.ts is not on a site the plugin declares',
            },
          },
        },
      ]);
      expect(calls).toHaveLength(1);
    });

    it('fails an item whose playlist answers with a status it does not take', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, hls());
      await (await callFor('https://archive.org/film/index.m3u8')).respond({ status: 404 });

      expect(await historyOnceDone(downloads)).toEqual([
        {
          path: 'film.mp4',
          ending: {
            kind: 'failed',
            failure: {
              kind: 'status',
              status: 404,
              message: 'https://archive.org/film/index.m3u8 answered with the status 404',
            },
          },
        },
      ]);
    });

    it("stops an item once its plugin's sites no longer take a segment it is still to request", async () => {
      sites.set(PLUGIN, ['archive.org', 'cdn.archive.org']);

      const downloads = create();

      downloads.enqueue(PLUGIN, hls());
      await (
        await callFor('https://archive.org/film/index.m3u8')
      ).respond({
        pieces: ['#EXTM3U\n#EXTINF:6,\n0.ts\n#EXTINF:6,\nhttps://cdn.archive.org/1.ts\n#EXT-X-ENDLIST\n'],
      });

      const first = await callFor('https://archive.org/film/0.ts');

      changePlugins(() => sites.set(PLUGIN, ['archive.org']));

      expect(first.signal.aborted).toBe(true);
      expect(await historyOnceDone(downloads)).toEqual([
        { path: 'film.mp4', ending: { kind: 'stopped', reason: 'plugin' } },
      ]);
    });

    it("goes on once its plugin's sites no longer take the segments it is done with", async () => {
      sites.set(PLUGIN, ['archive.org', 'cdn.archive.org']);

      const downloads = create();

      downloads.enqueue(PLUGIN, hls());
      await (
        await callFor('https://archive.org/film/index.m3u8')
      ).respond({
        pieces: ['#EXTM3U\n#EXTINF:6,\nhttps://cdn.archive.org/0.ts\n#EXTINF:6,\n1.ts\n#EXT-X-ENDLIST\n'],
      });
      await (await callFor('https://cdn.archive.org/0.ts')).respond({ pieces: ['zero|'] });

      const second = await callFor('https://archive.org/film/1.ts');

      changePlugins(() => sites.set(PLUGIN, ['archive.org']));

      expect(second.signal.aborted).toBe(false);
    });
  });

  describe('progress', () => {
    it('tells how far the items downloading have got, at most every 100 ms', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a'));
      downloads.enqueue(PLUGIN, file('b'));

      const call = await callFor('https://archive.org/a');

      await callFor('https://archive.org/b');
      changes = [];
      await call.respond({ size: 10, pieces: ['abc', 'def'], end: false });

      expect(downloads.transfers()).toEqual([
        { id: 1, received: 6, total: 10 },
        { id: 2, received: 0, total: null },
      ]);
      expect(changes).toEqual([]);

      await vi.waitFor(() => expect(changes).toEqual(['transfers']));
    });
  });

  describe('thumbnails', () => {
    it("fetches the thumbnail of an item when it is queued, in its plugin's session, and keeps it", async () => {
      const downloads = create();
      const thumbnail: DownloadImage = { bytes: encoder.encode('a PNG'), type: 'image/png' };

      images.set('https://archive.org/thumbnail.png', thumbnail);
      downloads.enqueue(PLUGIN, file('a', { thumbnail: 'https://archive.org/thumbnail.png' }));

      expect(imageRequests).toEqual([{ plugin: PLUGIN, url: 'https://archive.org/thumbnail.png' }]);

      await vi.waitFor(() => expect(downloads.queue(0, 10)).toEqual([expect.objectContaining({ thumbnail: true })]));

      expect(await downloads.thumbnail(1)).toEqual({ bytes: Buffer.from('a PNG'), type: 'image/png' });

      await rm(join(base, 'thumbnails', '1'));

      expect(await downloads.thumbnail(1)).toBeUndefined();
    });

    it('leaves an item without a thumbnail that cannot be had', async () => {
      const downloads = create();

      downloads.enqueue(PLUGIN, file('a', { thumbnail: 'https://archive.org/missing.png' }));

      await vi.waitFor(() => expect(imageRequests).toHaveLength(1));

      expect(downloads.queue(0, 10)).toEqual([expect.objectContaining({ thumbnail: false })]);
      expect(await downloads.thumbnail(1)).toBeUndefined();
    });

    it('fetches two thumbnails at a time, in the order their items were queued', async () => {
      const held = holdImages();
      const downloads = create();

      for (const name of ['a', 'b', 'c', 'd']) {
        downloads.enqueue(PLUGIN, file(name, { thumbnail: `https://archive.org/${name}.png` }));
      }

      expect(imageRequests.map(({ url }) => url)).toEqual(['https://archive.org/a.png', 'https://archive.org/b.png']);

      held.get('https://archive.org/b.png')?.(undefined);

      await vi.waitFor(() => expect(imageRequests).toHaveLength(3));

      expect(imageRequests[2].url).toBe('https://archive.org/c.png');

      held.get('https://archive.org/a.png')?.(undefined);

      await vi.waitFor(() => expect(imageRequests).toHaveLength(4));

      expect(imageRequests[3].url).toBe('https://archive.org/d.png');
    });

    it('fetches the thumbnail at an address of a plugin once, and gives its file to every item that names it', async () => {
      const held = holdImages();
      const downloads = create();
      const cover = 'https://archive.org/cover.jpg';

      for (const name of ['a', 'b', 'c']) {
        downloads.enqueue(PLUGIN, file(name, { thumbnail: cover }));
      }

      downloads.enqueue(PLUGIN, file('d', { thumbnail: 'https://archive.org/d.png' }));

      expect(imageRequests.map(({ url }) => url)).toEqual([cover, 'https://archive.org/d.png']);

      held.get(cover)?.({ bytes: encoder.encode('a JPEG'), type: 'image/jpeg' });
      downloads.enqueue(PLUGIN, file('e', { thumbnail: cover }));

      await vi.waitFor(() =>
        expect(downloads.queue(0, 10).map(({ thumbnail }) => thumbnail)).toEqual([true, true, true, false, true])
      );

      expect(imageRequests).toHaveLength(2);

      for (const id of [1, 2, 3, 5]) {
        expect(await downloads.thumbnail(id)).toEqual({ bytes: Buffer.from('a JPEG'), type: 'image/jpeg' });
      }

      const first = await stat(join(base, 'thumbnails', '1'));

      expect(first.nlink).toBe(4);
      expect((await stat(join(base, 'thumbnails', '5'))).ino).toBe(first.ino);
    });

    it("fetches the thumbnail at an address once for each plugin, in the plugin's session", async () => {
      const downloads = create();
      const cover = 'https://archive.org/cover.jpg';

      images.set(cover, { bytes: encoder.encode('a JPEG'), type: 'image/jpeg' });
      downloads.enqueue(PLUGIN, file('a', { thumbnail: cover }));
      downloads.enqueue(OTHER, { streams: [{ url: 'https://gallery.example/b' }], path: 'b', thumbnail: cover });

      await vi.waitFor(() => expect(downloads.queue(0, 10).map(({ thumbnail }) => thumbnail)).toEqual([true, true]));

      expect(imageRequests).toEqual([
        { plugin: PLUGIN, url: cover },
        { plugin: OTHER, url: cover },
      ]);
    });

    it('leaves without a thumbnail the items that waited for one that could not be had, and fetches it again for an item queued later', async () => {
      const downloads = create();
      const cover = 'https://archive.org/cover.jpg';

      downloads.enqueue(PLUGIN, file('a', { thumbnail: cover }));
      downloads.enqueue(PLUGIN, file('b', { thumbnail: cover }));
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(imageRequests).toHaveLength(1);

      images.set(cover, { bytes: encoder.encode('a JPEG'), type: 'image/jpeg' });
      downloads.enqueue(PLUGIN, file('c', { thumbnail: cover }));

      await vi.waitFor(() =>
        expect(downloads.queue(0, 10).map(({ thumbnail }) => thumbnail)).toEqual([false, false, true])
      );

      expect(imageRequests).toHaveLength(2);
    });

    it('fetches no thumbnail of a plugin that may no longer run when its turn comes', async () => {
      const held = holdImages();
      const downloads = create();

      for (const name of ['a', 'b', 'c']) {
        downloads.enqueue(PLUGIN, file(name, { thumbnail: `https://archive.org/${name}.png` }));
      }

      downloads.enqueue(OTHER, {
        streams: [{ url: 'https://gallery.example/d' }],
        path: 'd',
        thumbnail: 'https://gallery.example/d.png',
      });
      changePlugins(() => sites.delete(PLUGIN));
      held.get('https://archive.org/a.png')?.(undefined);
      held.get('https://archive.org/b.png')?.(undefined);

      await vi.waitFor(() =>
        expect(imageRequests.map(({ url }) => url)).toEqual([
          'https://archive.org/a.png',
          'https://archive.org/b.png',
          'https://gallery.example/d.png',
        ])
      );
    });

    it('fetches no thumbnail once the queue is closed, and keeps none that comes after', async () => {
      const held = holdImages();
      const downloads = create();

      for (const name of ['a', 'b', 'c']) {
        downloads.enqueue(PLUGIN, file(name, { thumbnail: `https://archive.org/${name}.png` }));
      }

      downloads.close();
      held.get('https://archive.org/a.png')?.({ bytes: encoder.encode('a PNG'), type: 'image/png' });
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(imageRequests).toHaveLength(2);
      expect(await downloads.thumbnail(1)).toBeUndefined();
    });
  });

  it('tells what it knows of the keys of a plugin as its items are queued and end', async () => {
    const downloads = create();

    downloads.enqueue(PLUGIN, file('a.mp4', { key: 'a' }));

    expect(downloads.states(PLUGIN, ['a', 'b'])).toEqual([
      { key: 'a', queued: true, downloaded: false },
      { key: 'b', queued: false, downloaded: false },
    ]);

    await (await callFor('https://archive.org/a.mp4')).respond({ pieces: ['a film'] });
    await historyOnceDone(downloads);

    expect(downloads.states(PLUGIN, ['a'])).toEqual([{ key: 'a', queued: false, downloaded: true, ended: 'finished' }]);
    expect(downloads.states(OTHER, ['a'])).toEqual([{ key: 'a', queued: false, downloaded: false }]);
  });

  it("writes a plugin's text file in its download folder, marked", async () => {
    const downloads = create();

    await downloads.write(PLUGIN, 'film.json', '{}', new AbortController().signal);

    expect(await readFile(join(base, 'Wissel', PLUGIN, 'film.json'), 'utf8')).toBe('{}');
    expect(marked).toEqual([expect.stringMatching(/\.partial\/write-/)]);
  });
});
