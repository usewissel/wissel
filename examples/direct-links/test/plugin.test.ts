import { createHostError } from '@wissel/sdk';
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
import archiveMp3 from './fixtures/head-archive-mp3.json';
import dash from './fixtures/head-dash.json';
import bothNames from './fixtures/head-disposition-both.json';
import plainName from './fixtures/head-disposition-filename.json';
import noExtension from './fixtures/head-no-extension.json';
import page from './fixtures/head-page.json';

/** A context in the language `locale`, whose sites answer every request with `answer`. */
function contextAnswering(answer: () => TestResponse, locale = 'en') {
  return createTestContext({ manifest, locales: { en, ru }, locale, http: answer });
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
