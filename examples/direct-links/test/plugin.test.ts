import { readFileSync } from 'node:fs';
import { createHostError } from '@wissel/sdk';
import type { HttpRequest } from '@wissel/sdk';
import { createTestContext } from '@wissel/sdk/testing';
import type { TestResponse } from '@wissel/sdk/testing';
import { describe, expect, it } from 'vitest';

import en from '../public/locales/en.json';
import ru from '../public/locales/ru.json';
import manifest from '../public/manifest.json';
import plugin from '../src/plugin';

import head403 from './fixtures/head-403.json';
import head404 from './fixtures/head-404.json';
import head405 from './fixtures/head-405.json';
import appleMaster from './fixtures/head-apple-master.json';
import appleMedia from './fixtures/head-apple-media.json';
import archiveMp3 from './fixtures/head-archive-mp3.json';
import dash from './fixtures/head-dash.json';
import bothNames from './fixtures/head-disposition-both.json';
import plainName from './fixtures/head-disposition-filename.json';
import muxMaster from './fixtures/head-mux-master.json';
import noExtension from './fixtures/head-no-extension.json';
import page from './fixtures/head-page.json';

/** A context in the language `locale`, whose sites answer every request with `answer`, choosing `chosen` if asked. */
function contextAnswering(answer: (request: HttpRequest) => TestResponse, locale = 'en', chosen: string | null = null) {
  return createTestContext({ manifest, locales: { en, ru }, locale, http: answer, choose: () => chosen });
}

/** The text of the fixture `name`, a playlist recorded as a site served it. */
function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

/** A site that answers `HEAD` with `head` and `GET` with `body` under the same headers, at the same address. */
function playlistSite(head: TestResponse, body: string) {
  return (request: HttpRequest): TestResponse =>
    request.method === 'HEAD' ? head : { url: head.url, headers: head.headers, body };
}

/** `value` written as a rate in `locale`, as the options of the picker write a bandwidth. */
function rate(locale: string, value: number): string {
  return new Intl.NumberFormat(locale, { style: 'unit', unit: 'megabit-per-second', maximumFractionDigits: 1 }).format(
    value
  );
}

/** The plugin's run with the link `url`, the site answering it with `response`: what it requested and queued. */
async function handled(url: string, response: TestResponse) {
  const test = contextAnswering(() => response);

  await plugin.handle(url, test.ctx);

  return test;
}

/**
 * What the plugin's run with the link `url` throws, the site answering it with `response`, in the language `locale`,
 * and the downloads it queued.
 */
async function refusal(url: string, response: TestResponse, locale = 'en') {
  const test = contextAnswering(() => response, locale);
  const error: unknown = await plugin.handle(url, test.ctx).then(
    () => {
      throw new Error('The run did not throw');
    },
    (thrown: unknown) => thrown
  );

  return { error, downloads: test.downloads };
}

describe('direct links', () => {
  it('asks the site for the headers alone, and queues the link itself under the name of the address it reached', async () => {
    const url = 'https://archive.org/download/AboutBan1935/AboutBan1935.mp3';
    const test = await handled(url, archiveMp3);

    expect(test.requests).toEqual([{ url, method: 'HEAD' }]);
    expect(test.downloads).toEqual([{ streams: [{ url }], path: 'AboutBan1935.mp3', title: 'AboutBan1935.mp3' }]);
  });

  it('names the file as Content-Disposition does, filename* before filename', async () => {
    expect((await handled(bothNames.url, bothNames)).downloads).toMatchObject([{ path: 'Отчёт.pdf' }]);
    expect((await handled(plainName.url, plainName)).downloads).toMatchObject([{ path: 'notes.txt' }]);
  });

  it('gives a name with no extension the extension of its media type', async () => {
    expect((await handled(noExtension.url, noExtension)).downloads).toMatchObject([{ path: 'png.png' }]);
  });

  it.each([
    ['403', head403],
    ['405', head405],
  ])('queues a file whose site answers HEAD with %s under the name of its address alone', async (status, response) => {
    const test = await handled(response.url, response);

    expect(test.downloads).toEqual([{ streams: [{ url: response.url }], path: status, title: status }]);
  });

  it.each([
    ['a web page', page, en['errors.page']],
    ['a DASH stream', dash, en['errors.dash']],
    ['a file the site does not have', head404, 'The site has no file at this link: it answered 404'],
  ])('refuses %s with a plain Error the user reads, and queues nothing', async (_case, response, message) => {
    const { error, downloads } = await refusal(response.url, response);

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({ name: 'Error', message });
    expect(downloads).toEqual([]);
  });

  it('tells the user in their language', async () => {
    expect((await refusal(page.url, page, 'ru')).error).toMatchObject({ message: ru['errors.page'] });
  });

  it('refuses a DASH stream by the extension of its address, whatever its media type', async () => {
    const url = 'https://cdn.example.com/films/film.MPD';

    expect((await refusal(url, { url, headers: { 'content-type': 'application/octet-stream' } })).error).toMatchObject({
      message: en['errors.dash'],
    });
  });

  it('refuses a file whose site answers with another status', async () => {
    const url = 'https://cdn.example.com/film.mp4';

    expect((await refusal(url, { url, status: 503 })).error).toMatchObject({
      message: 'The site answered 503 and gave no file',
    });
  });

  it('tells the user an address outside the public internet is not reachable, with the refusal as its cause', async () => {
    const url = 'http://localhost:8080/film.mp4';
    const { error } = await refusal(url, { url });

    expect(error).toMatchObject({ name: 'Error', message: en['errors.forbidden'], cause: { code: 'forbidden' } });
  });

  it('tells the user a site could not be reached, and why', async () => {
    const test = contextAnswering(() => {
      throw createHostError({ code: 'network', message: 'net::ERR_NAME_NOT_RESOLVED' });
    });

    await expect(plugin.handle('https://cdn.example.com/film.mp4', test.ctx)).rejects.toMatchObject({
      name: 'Error',
      message: 'The site could not be reached: net::ERR_NAME_NOT_RESOLVED',
    });
  });
});

describe('direct links to HLS streams', () => {
  const APPLE = 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/';

  /** The plugin's run with the link `url` to a playlist `body` at `head`, the user choosing `chosen` in `locale`. */
  async function streamed(head: TestResponse, body: string, chosen: string | null = null, locale = 'en') {
    const test = contextAnswering(playlistSite(head, body), locale, chosen);

    await plugin.handle(head.url ?? '', test.ctx);

    return test;
  }

  it('offers the variants of a master playlist under quality, each video with each audio codec, the best first', async () => {
    const test = await streamed(appleMaster, fixture('apple-master.m3u8'));
    const [choice] = test.choices;
    const heights = ['1080p60', '720p60', '540p60', '432p', '360p', '270p'];

    expect(test.requests.map(({ method }) => method)).toEqual(['HEAD', undefined]);
    expect(choice).toMatchObject({ title: 'Choose a quality', rememberAs: 'quality' });
    expect(choice.options.map(({ id }) => id)).toEqual([
      ...heights.flatMap((height) => ['aac', 'ac3', 'eac3'].map((audio) => `${height}-h264-${audio}`)),
      'audio',
    ]);
    expect(choice.options[0]).toEqual({
      id: '1080p60-h264-aac',
      label: '1080p60',
      details: `1920×1080 · H.264 · AAC · ${rate('en', 7.968416)}`,
    });
    expect(choice.options.at(-1)).toEqual({ id: 'audio', label: 'Audio only', details: 'AAC' });
    expect(test.downloads).toEqual([]);
  });

  it("queues the variant chosen of the highest bandwidth, with its group's audio as a second stream", async () => {
    const test = await streamed(appleMaster, fixture('apple-master.m3u8'), '1080p60-h264-ac3');

    expect(test.downloads).toEqual([
      {
        streams: [
          { url: `${APPLE}v9/prog_index.m3u8`, kind: 'hls' },
          { url: `${APPLE}a2/prog_index.m3u8`, kind: 'hls' },
        ],
        path: 'img_bipbop_adv_example_fmp4.mp4',
        title: 'img_bipbop_adv_example_fmp4.mp4',
      },
    ]);
  });

  it('queues audio alone from the audio the best video plays with, in an M4A file', async () => {
    const test = await streamed(appleMaster, fixture('apple-master.m3u8'), 'audio');

    expect(test.downloads).toEqual([
      {
        streams: [{ url: `${APPLE}a1/prog_index.m3u8`, kind: 'hls' }],
        path: 'img_bipbop_adv_example_fmp4.m4a',
        title: 'img_bipbop_adv_example_fmp4.m4a',
      },
    ]);
  });

  it('asks in the language of the user', async () => {
    const [choice] = (await streamed(appleMaster, fixture('apple-master.m3u8'), null, 'ru')).choices;

    expect(choice.title).toBe(ru['variants.title']);
    expect(choice.options[0].details).toBe(`1920×1080 · H.264 · AAC · ${rate('ru', 7.968416)}`);
    expect(choice.options.at(-1)?.label).toBe(ru['variants.audio']);
  });

  it('queues a variant whose audio it carries itself as one stream', async () => {
    const test = await streamed(muxMaster, fixture('mux-master.m3u8'), '720p-h264-aac');

    expect(test.choices[0].options.map(({ id }) => id)).toEqual([
      '1080p-h264-aac',
      '720p-h264-aac',
      '480p-h264-aac',
      '288p-h264-aac',
      '184p-h264-aac',
    ]);
    expect(test.downloads).toEqual([
      {
        streams: [{ url: 'https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8', kind: 'hls' }],
        path: 'x36xhzz.mp4',
        title: 'x36xhzz.mp4',
      },
    ]);
  });

  it('queues nothing when the user closes the picker', async () => {
    expect((await streamed(appleMaster, fixture('apple-master.m3u8'), null)).downloads).toEqual([]);
  });

  it('queues a media playlist that has ended as one stream, without asking', async () => {
    const test = await streamed(appleMedia, fixture('apple-media.m3u8'));

    expect(test.choices).toEqual([]);
    expect(test.downloads).toEqual([
      { streams: [{ url: appleMedia.url, kind: 'hls' }], path: 'v2.mp4', title: 'v2.mp4' },
    ]);
  });

  it('reads a playlist by the extension of its address when the site takes no HEAD', async () => {
    const url = 'https://cdn.example.com/films/film.m3u8';
    const test = await streamed({ url, status: 405 }, fixture('apple-media.m3u8'));

    expect(test.downloads).toEqual([{ streams: [{ url, kind: 'hls' }], path: 'film.mp4', title: 'film.mp4' }]);
  });

  it('saves a plain M3U list of files as a file', async () => {
    const url = 'https://radio.example/list.m3u';
    const head = { url, headers: { 'content-type': 'audio/x-mpegurl' } };
    const test = await streamed(head, '#EXTM3U\n#EXTINF:215,Artist - Track\nhttps://radio.example/track.mp3\n');

    expect(test.downloads).toEqual([{ streams: [{ url }], path: 'list.m3u', title: 'list.m3u' }]);
  });

  it.each([
    ['a live stream', appleMedia, fixture('apple-media.m3u8').replace('#EXT-X-ENDLIST', ''), en['errors.live']],
    ['what is no playlist', { url: 'https://cdn.example.com/x.m3u8' }, '<!doctype html>', en['errors.notPlaylist']],
    [
      'a master playlist with variables',
      { url: 'https://cdn.example.com/master.m3u8' },
      '#EXTM3U\n#EXT-X-DEFINE:NAME="cdn",VALUE="cdn.example.com"\n#EXT-X-STREAM-INF:BANDWIDTH=1\n{$cdn}.m3u8\n',
      en['errors.variables'],
    ],
    [
      'a master playlist that offers no variant',
      { url: 'https://cdn.example.com/master.m3u8' },
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nftp://cdn.example.com/x.m3u8\n',
      en['errors.noStreams'],
    ],
  ])('refuses %s, and queues nothing', async (_case, head, body, message) => {
    const test = contextAnswering(playlistSite(head, body));

    await expect(plugin.handle(head.url, test.ctx)).rejects.toMatchObject({ name: 'Error', message });
    expect(test.downloads).toEqual([]);
  });
});
