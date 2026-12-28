import { readFileSync } from 'node:fs';
import { createHostError } from '@wissel/sdk';
import type { HttpRequest } from '@wissel/sdk';
import { createTestContext } from '@wissel/sdk/testing';
import type { TestContextOptions, TestResponse } from '@wissel/sdk/testing';
import { describe, expect, it } from 'vitest';

import en from '../public/locales/en.json';
import ru from '../public/locales/ru.json';
import manifest from '../public/manifest.json';
import plugin from '../src/plugin';

const FILM = 'AboutBan1935';
const ALBUM = 'the_raven_and_the_philosophy_of_composition_1711_librivox';
const BOOK = 'industrialevolut00wrigrich';
const MISSING = 'wissel-no-such-item';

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

type Options = Pick<TestContextOptions<never>, 'choose' | 'downloaded' | 'http' | 'locale'>;

/** The plugin's run with the link `url` to an item whose metadata are `body`, as `options` say the rest. */
async function handled(url: string, body: string, options: Options = {}) {
  const test = createTestContext({
    manifest,
    locales: { en, ru },
    http: answering(body),
    choose: () => null,
    ...options,
  });

  await plugin.handle(url, test.ctx);

  return test;
}

/** What the plugin's run with the link `url` throws, the metadata it reads being `body`, and what it requested and queued. */
async function refused(url: string, body: string, options: Options = {}) {
  const test = createTestContext({ manifest, locales: { en, ru }, http: answering(body), ...options });
  const error: unknown = await plugin.handle(url, test.ctx).then(
    () => {
      throw new Error('The run did not throw');
    },
    (thrown: unknown) => thrown
  );

  return { error, requests: test.requests, downloads: test.downloads };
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

  it('tells which files of a format were downloaded before, and queues only the others', async () => {
    const downloaded = [`${ALBUM}/ravenphilosophy_00_poe.mp3`, `${ALBUM}/ravenphilosophy_01_poe.mp3`];
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      downloaded,
    });

    expect(test.choices[0].options[4].details).toBe('Files: 3 · downloaded before: 2 of 3');
    expect(test.downloads.map(({ key }) => key)).toEqual([`${ALBUM}/ravenphilosophy_02_poe.mp3`]);
  });

  it('queues every file of a format again when all of them were downloaded before', async () => {
    const downloaded = ['00', '01', '02'].map((track) => `${ALBUM}/ravenphilosophy_${track}_poe.mp3`);
    const test = await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), {
      choose: () => 'vbr-mp3',
      downloaded,
    });

    expect(test.downloads.map(({ key }) => key)).toEqual(downloaded);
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
    const [choice] = (await handled(`https://archive.org/details/${ALBUM}`, recorded(ALBUM), { locale: 'ru' })).choices;

    expect(choice.title).toBe('Сохранить из «The Raven and The Philosophy Of Composition»');
    expect(choice.options[4].details).toBe('Файлов: 3');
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

  it('queues nothing when the user closes the picker', async () => {
    expect((await handled(`https://archive.org/details/${FILM}`, recorded(FILM))).downloads).toEqual([]);
  });
});
