import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createHostError } from '@wissel/sdk';
import type { HttpRequest, SettingsValuesOf } from '@wissel/sdk';
import { manifestSettings } from '@wissel/sdk/build';
import { createTestContext } from '@wissel/sdk/testing';
import type { TestContextOptions, TestResponse } from '@wissel/sdk/testing';
import { describe, expect, it } from 'vitest';

import en from '../public/locales/en.json';
import ru from '../public/locales/ru.json';
import manifest from '../public/manifest.json';
import plugin from '../src/plugin';
import { settings } from '../src/settings';

const FILM = 'AboutBan1935';
const ALBUM = 'the_raven_and_the_philosophy_of_composition_1711_librivox';
const BOOK = 'industrialevolut00wrigrich';
const MISSING = 'wissel-no-such-item';

/** The plugin's manifest as its build writes it, its settings declared. */
const built = { ...manifest, settings: manifestSettings(settings) };

type Settings = SettingsValuesOf<typeof settings>;

/** The metadata of the item `identifier` as the Internet Archive served them, recorded. */
function recorded(identifier: string): string {
  return readFileSync(new URL(`./fixtures/metadata-${identifier}.json`, import.meta.url), 'utf8');
}

/** The recorded metadata of the item `identifier`, parsed, with `change` made to them. */
function changed(identifier: string, change: (metadata: Record<string, unknown>) => unknown): string {
  return JSON.stringify(change(JSON.parse(recorded(identifier)) as Record<string, unknown>));
}

/** A site that answers every request with `body`, as JSON. */
function answering(body: string) {
  return (request: HttpRequest): TestResponse => ({
    url: request.url,
    headers: { 'content-type': 'application/json' },
    body,
  });
}

type Options = Pick<
  TestContextOptions<Settings>,
  'choose' | 'chooseMany' | 'downloaded' | 'http' | 'locale' | 'settings' | 'states'
>;

/**
 * The plugin's run with the link `url` to an item whose metadata are `body`, as `options` say the rest, and the summary
 * it ends with; unless they say otherwise, the user closes the picker of formats and confirms the files checked at
 * first in the picker of files.
 */
async function handled(url: string, body: string, options: Options = {}) {
  const test = createTestContext<Settings>({
    manifest: built,
    locales: { en, ru },
    http: answering(body),
    choose: () => null,
    chooseMany: (request) => request.options.filter((option) => option.checked).map((option) => option.id),
    ...options,
  });

  const summary = await plugin.handle(url, test.ctx);

  return { ...test, summary };
}

/** What the plugin's run with the link `url` throws, the metadata it reads being `body`, and what it requested and queued. */
async function refused(url: string, body: string, options: Options = {}) {
  const test = createTestContext<Settings>({ manifest: built, locales: { en, ru }, http: answering(body), ...options });
  const error: unknown = await plugin.handle(url, test.ctx).then(
    () => {
      throw new Error('The run did not throw');
    },
    (thrown: unknown) => thrown
  );

  return { error, requests: test.requests, downloads: test.downloads, files: test.files };
}

describe('Internet Archive', () => {
  it("reads the item's metadata and asks which format to save, under a question of the item's kind", async () => {
    const test = await handled(`https://archive.org/details/${FILM}`, recorded(FILM));
    const [choice] = test.choices;

    expect(test.requests).toEqual([{ url: `https://archive.org/metadata/${FILM}` }]);
    expect(choice.title).toBe('Save from “About Bananas”');
    expect(choice.rememberAs).toBe('format-movies');
    expect(choice.options.map(({ id }) => id)).toEqual([
      'cinepack',
      'mpeg2',
      '256kb-real-media',
      '64kb-real-media',
      'hires-mpeg4',
      'mp3',
      'h-264',
      'ogg-video',
      '512kb-mpeg4',
    ]);
    expect(choice.options[6]).toEqual({ id: 'h-264', label: 'h.264', details: 'AboutBan1935.mp4', size: 68512128 });
    expect(test.downloads).toEqual([]);
  });

  it('queues the file of the format chosen in a folder named after the item, with its key and the image of the item', async () => {
    const test = await handled(`https://archive.org/details/${FILM}/AboutBan1935.mp4?start=10`, recorded(FILM), {
      choose: () => 'h-264',
    });

    expect(test.requests).toEqual([{ url: `https://archive.org/metadata/${FILM}` }]);
    expect(test.downloads).toEqual([
      {
        streams: [{ url: `https://archive.org/download/${FILM}/AboutBan1935.mp4` }],
        path: 'About Bananas/AboutBan1935.mp4',
        key: `${FILM}/AboutBan1935.mp4`,
        title: 'AboutBan1935.mp4',
        thumbnail: `https://archive.org/services/img/${FILM}`,
      },
    ]);
  });

  it('asks nothing more of a format of one file', async () => {
    const test = await handled(`https://archive.org/details/${FILM}`, recorded(FILM), { choose: () => 'h-264' });

    expect(test.manyChoices).toEqual([]);
    expect(test.downloads).toHaveLength(1);
  });

  it('asks which files of the format chosen to save, each checked at first, with no question to remember', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), { choose: () => 'vbr-mp3' });

    expect(test.choices[0].rememberAs).toBe('format-audio');
    expect(test.manyChoices).toEqual([
      {
        title: 'Which VBR MP3 files to save',
        options: [
          {
            id: `${ALBUM}/ravenphilosophy_00_poe.mp3`,
            label: '00 - Foreword',
            details: 'ravenphilosophy_00_poe.mp3',
            size: 1875456,
            checked: true,
          },
          {
            id: `${ALBUM}/ravenphilosophy_01_poe.mp3`,
            label: '01 - The Philosophy Of Composition',
            details: 'ravenphilosophy_01_poe.mp3',
            size: 28749312,
            checked: true,
          },
          {
            id: `${ALBUM}/ravenphilosophy_02_poe.mp3`,
            label: '02 - The Raven',
            details: 'ravenphilosophy_02_poe.mp3',
            size: 7892480,
            checked: true,
          },
        ],
      },
    ]);
  });

  it('queues only the files the user checks, in the order of the item', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      chooseMany: () => [`${ALBUM}/ravenphilosophy_02_poe.mp3`, `${ALBUM}/ravenphilosophy_00_poe.mp3`],
    });

    expect(test.downloads.map(({ key }) => key)).toEqual([
      `${ALBUM}/ravenphilosophy_00_poe.mp3`,
      `${ALBUM}/ravenphilosophy_02_poe.mp3`,
    ]);
  });

  it("queues no file, and writes the item's metadata, when the user checks none", async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      chooseMany: () => [],
    });

    expect(test.downloads).toEqual([]);
    expect([...test.files.keys()]).toEqual([`The Raven and The Philosophy Of Composition/${ALBUM}.json`]);
  });

  it('queues nothing, and writes nothing, when the user closes the picker of files', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      chooseMany: () => null,
    });

    expect(test.downloads).toEqual([]);
    expect(test.files).toEqual(new Map());
  });

  it('names a file with no title by its name, and tells the folders it is in', async () => {
    const body = changed(ALBUM, (item) => ({
      ...item,
      files: [
        { name: 'disc 1/one.mp3', format: 'VBR MP3', source: 'derivative', size: '5' },
        { name: 'two.mp3', format: 'VBR MP3', source: 'derivative', size: '7' },
      ],
    }));
    const test = await handled(`https://archive.org/details/${ALBUM}`, body, { choose: () => 'vbr-mp3' });

    expect(test.manyChoices[0].options).toEqual([
      { id: `${ALBUM}/disc 1/one.mp3`, label: 'one.mp3', details: 'disc 1/one.mp3', size: 5, checked: true },
      { id: `${ALBUM}/two.mp3`, label: 'two.mp3', size: 7, checked: true },
    ]);
  });

  it('asks which files to save of a format of 100 files, and nothing more of one of 101, queuing those neither downloaded nor in the queue', async () => {
    const files = Array.from({ length: 101 }, (_, index) => ({
      name: `track${index}.mp3`,
      format: 'VBR MP3',
      source: 'derivative',
      size: '1',
    }));
    const hundred = await handled(
      `https://archive.org/details/${ALBUM}`,
      changed(ALBUM, (item) => ({ ...item, files: files.slice(0, 100) })),
      { choose: () => 'vbr-mp3' }
    );
    const more = await handled(
      `https://archive.org/details/${ALBUM}`,
      changed(ALBUM, (item) => ({ ...item, files })),
      {
        choose: () => 'vbr-mp3',
        downloaded: [`${ALBUM}/track0.mp3`],
        states: [{ key: `${ALBUM}/track1.mp3`, queued: true, downloaded: false }],
      }
    );

    expect(hundred.manyChoices[0].options).toHaveLength(100);
    expect(more.manyChoices).toEqual([]);
    expect(more.downloads).toHaveLength(99);
    expect(more.downloads[0].key).toBe(`${ALBUM}/track2.mp3`);
  });

  it('offers the files of an album by format, and queues every file of the format chosen under its title', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), { choose: () => 'vbr-mp3' });
    const [choice] = test.choices;

    expect(choice.rememberAs).toBe('format-audio');
    expect(choice.options.map(({ id }) => id)).toEqual([
      'audiobook',
      '128kbps-mp3',
      'jpeg',
      'text-pdf',
      'vbr-mp3',
      'ogg-vorbis',
      '64kbps-mp3',
      'djvutxt',
      'single-page-processed-jp2-zip',
    ]);
    expect(choice.options[4]).toEqual({ id: 'vbr-mp3', label: 'VBR MP3', details: 'Files: 3', size: 38517248 });
    expect(test.downloads.map(({ path, title }) => ({ path, title }))).toEqual([
      { path: 'The Raven and The Philosophy Of Composition/ravenphilosophy_00_poe.mp3', title: '00 - Foreword' },
      {
        path: 'The Raven and The Philosophy Of Composition/ravenphilosophy_01_poe.mp3',
        title: '01 - The Philosophy Of Composition',
      },
      { path: 'The Raven and The Philosophy Of Composition/ravenphilosophy_02_poe.mp3', title: '02 - The Raven' },
    ]);
  });

  it("writes into each MP3 of an album the tags the metadata tell of it, and the item's own image as its cover", async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), { choose: () => 'vbr-mp3' });

    expect(test.downloads[2]).toEqual({
      streams: [{ url: `https://archive.org/download/${ALBUM}/ravenphilosophy_02_poe.mp3` }],
      path: 'The Raven and The Philosophy Of Composition/ravenphilosophy_02_poe.mp3',
      key: `${ALBUM}/ravenphilosophy_02_poe.mp3`,
      title: '02 - The Raven',
      thumbnail: `https://archive.org/services/img/${ALBUM}`,
      tags: {
        title: '02 - The Raven',
        artist: 'Edgar Allan Poe',
        album: 'The Raven and The Philosophy Of Composition',
        albumArtist: 'Edgar Allan Poe',
        track: { number: 3 },
        date: '2017-11-10',
        genre: 'speech',
      },
      cover: `https://archive.org/download/${ALBUM}/ravenphilosophy_1711.jpg`,
    });
    expect(test.downloads.map(({ tags }) => tags?.track)).toEqual([{ number: 1 }, { number: 2 }, { number: 3 }]);
  });

  it('writes no tags and no cover into a file of another format', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'ogg-vorbis',
    });

    expect(test.downloads).toHaveLength(3);

    for (const download of test.downloads) {
      expect(download).not.toHaveProperty('tags');
      expect(download).not.toHaveProperty('cover');
    }
  });

  it('writes the tags with no cover when the item has no image its uploader gave', async () => {
    const body = changed(ALBUM, (item) => ({
      ...item,
      files: (item.files as { format: string }[]).filter(({ format }) => format !== 'JPEG'),
    }));
    const test = await handled(`https://archive.org/details/${ALBUM}`, body, { choose: () => 'vbr-mp3' });

    expect(test.downloads[0]).toHaveProperty('tags');
    expect(test.downloads[0]).not.toHaveProperty('cover');
  });

  it('writes no tags and no cover as the settings say', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      settings: { tags: false },
    });

    expect(test.downloads).toHaveLength(3);

    for (const download of test.downloads) {
      expect(download).not.toHaveProperty('tags');
      expect(download).not.toHaveProperty('cover');
    }
  });

  it('tells which files of a format were downloaded before, and checks only the others at first', async () => {
    const downloaded = [`${ALBUM}/ravenphilosophy_00_poe.mp3`, `${ALBUM}/ravenphilosophy_01_poe.mp3`];
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      downloaded,
    });

    expect(test.choices[0].options[4].details).toBe('Files: 3 · downloaded before: 2 of 3');
    expect(test.manyChoices[0].options.map(({ details, checked }) => ({ details, checked }))).toEqual([
      { details: 'ravenphilosophy_00_poe.mp3 · downloaded before', checked: false },
      { details: 'ravenphilosophy_01_poe.mp3 · downloaded before', checked: false },
      { details: 'ravenphilosophy_02_poe.mp3', checked: true },
    ]);
    expect(test.downloads.map(({ key }) => key)).toEqual([`${ALBUM}/ravenphilosophy_02_poe.mp3`]);
  });

  it('checks every file of a format at first when all of them were downloaded before', async () => {
    const downloaded = ['00', '01', '02'].map((track) => `${ALBUM}/ravenphilosophy_${track}_poe.mp3`);
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      downloaded,
    });

    expect(test.manyChoices[0].options.map(({ checked }) => checked)).toEqual([true, true, true]);
    expect(test.downloads.map(({ key }) => key)).toEqual(downloaded);
  });

  it('offers no file of the format that is in the queue, and tells how many are in its title, so that Select all queues none of them again', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      chooseMany: (request) => request.options.map((option) => option.id),
      states: [{ key: `${ALBUM}/ravenphilosophy_00_poe.mp3`, queued: true, downloaded: false }],
    });

    expect(test.choices[0].options[4].details).toBe('Files: 3 · in the queue: 1 of 3');
    expect(test.manyChoices[0].title).toBe('Which VBR MP3 files to save (in the queue already: 1)');
    expect(test.manyChoices[0].options.map(({ id, checked }) => ({ id, checked }))).toEqual([
      { id: `${ALBUM}/ravenphilosophy_01_poe.mp3`, checked: true },
      { id: `${ALBUM}/ravenphilosophy_02_poe.mp3`, checked: true },
    ]);
    expect(test.downloads.map(({ key }) => key)).toEqual([
      `${ALBUM}/ravenphilosophy_01_poe.mp3`,
      `${ALBUM}/ravenphilosophy_02_poe.mp3`,
    ]);
  });

  it.each(['failed', 'cancelled', 'stopped'] as const)(
    'checks at first a file whose last download %s, as one never downloaded',
    async (ended) => {
      const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
        choose: () => 'vbr-mp3',
        downloaded: [`${ALBUM}/ravenphilosophy_01_poe.mp3`, `${ALBUM}/ravenphilosophy_02_poe.mp3`],
        states: [{ key: `${ALBUM}/ravenphilosophy_00_poe.mp3`, queued: false, downloaded: false, ended }],
      });

      expect(test.manyChoices[0].options.map(({ details, checked }) => ({ details, checked }))).toEqual([
        { details: 'ravenphilosophy_00_poe.mp3', checked: true },
        { details: 'ravenphilosophy_01_poe.mp3 · downloaded before', checked: false },
        { details: 'ravenphilosophy_02_poe.mp3 · downloaded before', checked: false },
      ]);
    }
  );

  it.each([
    [
      'every file of the format is',
      [0, 1, 2].map((track) => ({
        key: `${ALBUM}/ravenphilosophy_0${track}_poe.mp3`,
        queued: true,
        downloaded: false,
      })),
      'Files: 3 · in the queue: 3 of 3',
    ],
    [
      'every file not downloaded before is',
      [
        {
          key: `${ALBUM}/ravenphilosophy_00_poe.mp3`,
          queued: false,
          downloaded: true,
          ended: 'finished' as const,
        },
        { key: `${ALBUM}/ravenphilosophy_01_poe.mp3`, queued: true, downloaded: false },
        { key: `${ALBUM}/ravenphilosophy_02_poe.mp3`, queued: true, downloaded: false },
      ],
      'Files: 3 · downloaded before: 1 of 3 · in the queue: 2 of 3',
    ],
  ])(
    "asks nothing more and queues nothing when %s in the queue, ending with a summary and writing the item's metadata",
    async (_case, states, details) => {
      const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
        choose: () => 'vbr-mp3',
        states,
      });

      expect(test.choices[0].options[4].details).toBe(details);
      expect(test.manyChoices).toEqual([]);
      expect(test.downloads).toEqual([]);
      expect([...test.files.keys()]).toEqual([`The Raven and The Philosophy Of Composition/${ALBUM}.json`]);
      expect(test.summary).toBe('Nothing to queue: every file of VBR MP3 is in the queue or was downloaded');
    }
  );

  it('queues no file of a format of one file that is in the queue, and tells so in its details and in the summary', async () => {
    const test = await handled(`https://archive.org/details/${FILM}`, recorded(FILM), {
      choose: () => 'h-264',
      states: [{ key: `${FILM}/AboutBan1935.mp4`, queued: true, downloaded: true, ended: 'finished' }],
    });

    expect(test.choices[0].options[6].details).toBe('AboutBan1935.mp4 · downloaded before · in the queue');
    expect(test.downloads).toEqual([]);
    expect(test.summary).toBe('Nothing to queue: every file of h.264 is in the queue or was downloaded');
  });

  it('ends a run that queues files with no summary', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), { choose: () => 'vbr-mp3' });

    expect(test.downloads).toHaveLength(3);
    expect(test.summary).toBeUndefined();
  });

  it('tells that the one file of a format was downloaded before', async () => {
    const test = await handled(`https://archive.org/details/${FILM}`, recorded(FILM), {
      downloaded: [`${FILM}/AboutBan1935.mp4`],
    });

    expect(test.choices[0].options[6].details).toBe('AboutBan1935.mp4 · downloaded before');
  });

  it('offers a book in the formats a reader saves, none of those the Internet Archive keeps for its own work', async () => {
    const [choice] = (await handled(`https://archive.org/details/${BOOK}`, recorded(BOOK))).choices;

    expect(choice.rememberAs).toBe('format-texts');
    expect(choice.options.map(({ label }) => label)).toEqual([
      'DjVu',
      'Text PDF',
      'Grayscale PDF',
      'DjVuTXT',
      'Single Page Processed JP2 ZIP',
      'Single Page Processed JPEG ZIP',
    ]);
  });

  it('asks in the language of the user', async () => {
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      locale: 'ru',
      choose: () => 'vbr-mp3',
    });
    const [choice] = test.choices;

    expect(choice.title).toBe('Сохранить из «The Raven and The Philosophy Of Composition»');
    expect(choice.options[4].details).toBe('Файлов: 3');
    expect(test.manyChoices[0].title).toBe('Какие файлы VBR MP3 сохранить');
  });

  it.each([
    ['an item there is none of', MISSING, recorded(MISSING), `The Internet Archive has no item ${MISSING}`],
    ['an item out of view', FILM, '{"is_dark":true}', `The Internet Archive has taken the item ${FILM} out of view`],
    [
      'a collection',
      FILM,
      changed(FILM, (item) => ({ ...item, metadata: { ...(item.metadata as object), mediatype: 'collection' } })),
      en['errors.collection'],
    ],
    [
      'an item whose files are restricted',
      ALBUM,
      changed(ALBUM, (item) => ({
        ...item,
        files: (item.files as object[]).map((file) => ({ ...file, private: 'true' })),
      })),
      en['errors.restricted'],
    ],
    [
      'an item with no file to save',
      ALBUM,
      changed(ALBUM, (item) => ({
        ...item,
        files: (item.files as { format: string }[]).filter(({ format }) => format === 'Metadata'),
      })),
      en['errors.empty'],
    ],
  ])('refuses %s with a plain Error the user reads, and queues nothing', async (_case, identifier, body, message) => {
    const { error, downloads } = await refused(`https://archive.org/details/${identifier}`, body);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'Error', message });
    expect(downloads).toEqual([]);
  });

  it('refuses a link that names no item, before asking the Internet Archive', async () => {
    const { error, requests } = await refused('https://archive.org/details/', recorded(FILM));

    expect(error).toMatchObject({ name: 'Error', message: en['errors.link'] });
    expect(requests).toEqual([]);
  });

  it('tells the user when the Internet Archive answers with another status, or cannot be reached', async () => {
    const busy = await refused(`https://archive.org/details/${FILM}`, '', {
      http: (request) => ({ url: request.url, status: 503 }),
    });
    const down = await refused(`https://archive.org/details/${FILM}`, '', {
      http: () => {
        throw createHostError({ code: 'network', message: 'net::ERR_CONNECTION_RESET' });
      },
    });

    expect(busy.error).toMatchObject({ message: 'The Internet Archive answered 503' });
    expect(down.error).toMatchObject({
      message: 'The Internet Archive could not be reached: net::ERR_CONNECTION_RESET',
      cause: { code: 'network' },
    });
  });

  it('queues nothing, and writes nothing, when the user closes the picker', async () => {
    const test = await handled(`https://archive.org/details/${FILM}`, recorded(FILM));

    expect(test.downloads).toEqual([]);
    expect(test.files).toEqual(new Map());
  });

  it("writes the item's metadata beside its files, in a JSON file named after its identifier", async () => {
    const test = await handled(`https://archive.org/details/${FILM}`, recorded(FILM), { choose: () => 'h-264' });
    const { metadata } = JSON.parse(recorded(FILM)) as { metadata: unknown };

    expect([...test.files.keys()]).toEqual([`About Bananas/${FILM}.json`]);
    expect(JSON.parse(test.files.get(`About Bananas/${FILM}.json`) ?? '')).toEqual(metadata);
  });

  it('saves the files with no folder of the item, and writes no metadata, as the settings say', async () => {
    const flat = await handled(`https://archive.org/details/${FILM}`, recorded(FILM), {
      choose: () => 'h-264',
      settings: { itemFolder: false },
    });
    const bare = await handled(`https://archive.org/details/${FILM}`, recorded(FILM), {
      choose: () => 'h-264',
      settings: { metadata: false },
    });

    expect(flat.downloads).toMatchObject([{ path: 'AboutBan1935.mp4' }]);
    expect([...flat.files.keys()]).toEqual([`${FILM}.json`]);
    expect(bare.downloads).toMatchObject([{ path: 'About Bananas/AboutBan1935.mp4' }]);
    expect(bare.files).toEqual(new Map());
  });

  it('keeps the key and the path of a file within what the host takes, for long names, a long title and folders', async () => {
    const name = `${'d'.repeat(250)}/${'e'.repeat(250)}/${'f'.repeat(300)}.mp4`;
    const body = changed(FILM, (item) => ({
      ...item,
      metadata: { ...(item.metadata as object), title: 'T'.repeat(400) },
      files: [{ name, format: 'h.264', source: 'derivative', size: '10' }],
    }));
    const test = await handled(`https://archive.org/details/${FILM}`, body, { choose: () => 'h-264' });
    const [{ key, path }] = test.downloads;

    expect(key).toBe(`${FILM}/${createHash('sha256').update(name).digest('hex')}`);
    expect(new TextEncoder().encode(path).length).toBeLessThanOrEqual(512);
    expect(path).toMatch(/^T+\/d+\/e+\/f+\.mp4$/);
  });

  it('tells the user how many files were queued when the queue takes no more, and writes no metadata', async () => {
    const files = Array.from({ length: 10_001 }, (_, index) => ({
      name: `track${index}.mp3`,
      format: 'VBR MP3',
      source: 'derivative',
      size: '1',
    }));
    const body = changed(ALBUM, (item) => ({ ...item, files }));
    const {
      error,
      downloads,
      files: written,
    } = await refused(`https://archive.org/details/${ALBUM}`, body, {
      choose: () => 'vbr-mp3',
    });

    expect(error).toMatchObject({
      name: 'Error',
      message: 'The queue takes no more downloads of this plugin for now: 10000 of the 10001 files were queued',
      cause: { code: 'too-large' },
    });
    expect(downloads).toHaveLength(10_000);
    expect(written).toEqual(new Map());
  });
});
