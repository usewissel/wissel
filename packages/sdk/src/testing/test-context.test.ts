import { describe, expect, it } from 'vitest';

import { createHostError } from '../plugin/host-error.js';
import { definePlugin } from '../plugin/plugin.js';
import { safeFileName } from '../rules/paths.js';
import { MAX_QUEUED_DOWNLOADS } from '../schemas/context/downloads.js';
import type { KeyState } from '../schemas/context/downloads.js';
import { MAX_HTTP_BODY_BYTES } from '../schemas/context/http.js';
import { MAX_STORAGE_KEYS, MAX_STORAGE_VALUE_BYTES } from '../schemas/context/storage.js';
import type { JsonValue } from '../schemas/context/storage.js';
import type { ManifestInput } from '../schemas/manifest/manifest.js';

import { createTestContext } from './test-context.js';

const manifest: ManifestInput = {
  id: 'example.archive',
  version: '1.0.0',
  apiVersion: '^0.1.0',
  main: 'plugin.js',
  icon: 'icon.png',
  locales: 'locales',
  defaultLocale: 'en',
  name: '%name%',
  description: '%description%',
  matches: ['https://archive.org/details/*'],
  permissions: { sites: ['archive.org', '*.archive.org'] },
  settings: [
    {
      key: 'quality',
      type: 'choice',
      label: '%settings.quality%',
      options: [
        { value: 'best', label: '%settings.quality.best%' },
        { value: 'audio', label: '%settings.quality.audio%' },
      ],
      default: 'best',
    },
    { key: 'metadata', type: 'toggle', label: '%settings.metadata%', default: true },
  ],
};

type Settings = { quality: 'best' | 'audio'; metadata: boolean };

const plugin = definePlugin<Settings>({
  async handle(url, ctx) {
    const id = new URL(url).pathname.split('/').at(-1) ?? '';
    const settings = await ctx.settings.get();
    const page = await ctx.http.get(`https://archive.org/metadata/${id}`, { headers: { Accept: 'application/json' } });
    const metadata = page.json() as { title: string; files: { name: string; format: string }[] };

    ctx.progress({ fraction: 0.5 });

    const options = metadata.files.map((file) => ({
      id: file.format,
      label: file.format,
      streams: [{ url: `https://ia800.us.archive.org/${id}/${file.name}` }],
    }));
    const choice = await ctx.ui.choose({ title: metadata.title, options });

    if (choice === null) {
      return;
    }

    await ctx.downloads.enqueue({ streams: choice.streams, path: safeFileName(metadata.title, '.mp4'), key: id });

    if (settings.metadata) {
      await ctx.files.write(safeFileName(metadata.title, '.json'), JSON.stringify(metadata));
    }

    await ctx.storage.set('offered', [id]);
  },
});

/**
 * `count` values of storage under keys of 2 bytes, each taking 1 MiB less one byte with its key: ten of them leave
 * 10 bytes of the 10 MiB the host keeps for a plugin.
 */
function nearlyFull(count: number): Record<string, JsonValue> {
  return Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`b${index}`, 'x'.repeat(MAX_STORAGE_VALUE_BYTES - 5)])
  );
}

const metadata = {
  title: 'A film: the cut',
  files: [
    { name: 'film.mp4', format: 'MPEG4' },
    { name: 'film.ogv', format: 'Ogg Video' },
  ],
};

describe('createTestContext', () => {
  it('runs a plugin through a link and records what it did', async () => {
    const test = createTestContext<Settings>({
      manifest,
      http: () => ({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(metadata) }),
      choose: (request) => request.options[0]?.id ?? null,
    });

    await plugin.handle('https://archive.org/details/film', test.ctx);

    expect(test.requests).toEqual([
      { url: 'https://archive.org/metadata/film', headers: { Accept: 'application/json' } },
    ]);
    expect(test.progress).toEqual([{ fraction: 0.5 }]);
    expect(test.choices).toEqual([
      {
        title: 'A film: the cut',
        options: [
          { id: 'MPEG4', label: 'MPEG4' },
          { id: 'Ogg Video', label: 'Ogg Video' },
        ],
      },
    ]);
    expect(test.downloads).toEqual([
      {
        streams: [{ url: 'https://ia800.us.archive.org/film/film.mp4' }],
        path: 'A film_ the cut.mp4',
        key: 'film',
      },
    ]);
    expect(test.files).toEqual(new Map([['A film_ the cut.json', JSON.stringify(metadata)]]));
    expect(test.storage).toEqual(new Map([['offered', ['film']]]));
  });

  it('gives the settings the manifest declares, with the values a test sets over them', async () => {
    const test = createTestContext<Settings>({ manifest, settings: { metadata: false } });

    await expect(test.ctx.settings.get()).resolves.toEqual({ quality: 'best', metadata: false });
  });

  it('refuses to be made with a value of a setting the manifest does not declare', () => {
    expect(() => createTestContext({ manifest, settings: { speed: 2 } })).toThrow(
      'The test gave a value of speed, but the manifest declares no such setting'
    );
  });

  it('refuses to be made with a value its setting does not take, as the host never hands one', () => {
    expect(() => createTestContext({ manifest, settings: { quality: 'worst' } })).toThrow(
      'The test gave quality the value "worst", which its setting does not take'
    );
    expect(() => createTestContext({ manifest, settings: { metadata: 'yes' } })).toThrow(
      'The test gave metadata the value "yes", which its setting does not take'
    );
  });

  it('takes any values of settings without a manifest', async () => {
    const test = createTestContext({ settings: { speed: 2 } });

    await expect(test.ctx.settings.get()).resolves.toEqual({ speed: 2 });
  });

  it("gives the plugin's texts in the language chosen, over those of the default language, and tells the language", () => {
    const test = createTestContext({
      manifest,
      locales: {
        en: { 'picker.title': 'Save from {title}', 'files.count': 'Files: {count}' },
        ru: { 'picker.title': 'Сохранить из {title}' },
      },
      locale: 'ru',
    });

    expect(test.ctx.locale).toBe('ru');
    expect(test.ctx.text('picker.title', { title: 'фильма' })).toBe('Сохранить из фильма');
    expect(test.ctx.text('files.count', { count: 2 })).toBe('Files: 2');
  });

  it("tells the manifest's default language, and has no text to give, without locale files", () => {
    const test = createTestContext({ manifest });

    expect(test.ctx.locale).toBe('en');
    expect(() => test.ctx.text('picker.title')).toThrow(RangeError);
  });

  it('refuses to be made with a locale file the host would not take', () => {
    expect(() => createTestContext({ locales: { EN: { name: 'Archive' } }, locale: 'EN' })).toThrow(
      'The test gave the locale file EN.json, which the host would not take'
    );
    expect(() => createTestContext({ locales: { en: { name: '' } } })).toThrow(
      'The test gave the locale file en.json, which the host would not take'
    );
  });

  it('refuses to be made without the locale file of the language chosen, or of the default one', () => {
    expect(() => createTestContext({ manifest, locales: { en: {} }, locale: 'ru' })).toThrow(
      'The test chose the language ru, of which it gave no locale file'
    );
    expect(() => createTestContext({ manifest, locales: { ru: {} }, locale: 'ru' })).toThrow(
      "The test gave no locale file of en, the manifest's default language"
    );
  });

  it("refuses to be made with another language's text the default language's does not back, as the host never takes", () => {
    const locales = { en: { 'files.count': 'Files: {count}' }, ru: { 'files.count': 'Файлов: {cnt}' } };

    expect(() => createTestContext({ manifest, locales, locale: 'ru' })).toThrow(
      "The test gave the locale file ru.json, which the host would not take: files.count: Has the placeholder {cnt}, which the default language's text does not have"
    );
  });

  it('stops where the user dismisses the picker', async () => {
    const test = createTestContext<Settings>({
      manifest,
      http: () => ({ body: JSON.stringify(metadata) }),
      choose: () => null,
    });

    await plugin.handle('https://archive.org/details/film', test.ctx);

    expect(test.choices).toHaveLength(1);
    expect(test.downloads).toEqual([]);
  });

  it('shows the test the question the answer is to be remembered under', async () => {
    const test = createTestContext({ choose: (request) => (request.rememberAs === 'quality' ? 'a' : null) });
    const option = { id: 'a', label: 'A', url: 'https://archive.org/a.mp4' };

    await expect(test.ctx.ui.choose({ options: [option], rememberAs: 'quality' })).resolves.toBe(option);
    expect(test.choices).toEqual([{ options: [{ id: 'a', label: 'A' }], rememberAs: 'quality' }]);
  });

  it('refuses a chosen id that is not one of the options', async () => {
    const test = createTestContext({ choose: () => 'nope' });

    await expect(test.ctx.ui.choose({ options: [{ id: 'a', label: 'A' }] })).rejects.toThrow(
      'The test chose nope, which is not one of the options'
    );
  });

  it("plays the user at the picker of several, and resolves with the plugin's own options in their order, whatever the order of the ids", async () => {
    const test = createTestContext({ chooseMany: () => ['old', 'road'] });
    const options = [
      { id: 'road', label: 'Road', checked: true, tracks: 31 },
      { id: 'calm', label: 'Calm', checked: true, tracks: 26 },
      { id: 'old', label: 'Old', tracks: 9 },
    ];
    const chosen = await test.ctx.ui.chooseMany({ title: 'Playlists', options });

    expect(chosen).toHaveLength(2);
    expect(chosen?.[0]).toBe(options[0]);
    expect(chosen?.[1]).toBe(options[2]);
    expect(test.manyChoices).toEqual([
      {
        title: 'Playlists',
        options: [
          { id: 'road', label: 'Road', checked: true },
          { id: 'calm', label: 'Calm', checked: true },
          { id: 'old', label: 'Old' },
        ],
      },
    ]);
    expect(test.choices).toEqual([]);
  });

  it('resolves with no options when the test confirms none, and with null when it dismisses the picker of several', async () => {
    const options = [{ id: 'a', label: 'A', checked: true }];

    await expect(createTestContext({ chooseMany: () => [] }).ctx.ui.chooseMany({ options })).resolves.toEqual([]);
    await expect(createTestContext({ chooseMany: () => null }).ctx.ui.chooseMany({ options })).resolves.toBeNull();
  });

  it('refuses a checked id that is not one of the options, and one given twice', async () => {
    const options = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ];

    await expect(createTestContext({ chooseMany: () => ['a', 'nope'] }).ctx.ui.chooseMany({ options })).rejects.toThrow(
      'The test chose nope, which is not one of the options'
    );
    await expect(
      createTestContext({ chooseMany: () => ['b', 'a', 'b'] }).ctx.ui.chooseMany({ options })
    ).rejects.toThrow('The test chose b twice');
  });

  it('asks the user to sign in on the first sign-in page or on the one asked for, and answers as the test has them', async () => {
    const pages = [{ url: 'https://archive.org/account/login' }, { url: 'https://login.archive.org/' }];
    let signedIn = false;
    const test = createTestContext({
      manifest: { ...manifest, permissions: { ...manifest.permissions, signIn: pages } },
      signIn: () => {
        signedIn = true;
      },
      http: () => ({ status: signedIn ? 200 : 403 }),
    });

    expect((await test.ctx.http.get('https://archive.org/download/x/private.pdf')).status).toBe(403);

    await test.ctx.ui.signIn();
    await test.ctx.ui.signIn('https://LOGIN.archive.org');

    expect(test.signIns).toEqual(['https://archive.org/account/login', 'https://login.archive.org/']);
    expect((await test.ctx.http.get('https://archive.org/download/x/private.pdf')).status).toBe(200);
  });

  it('signs in on the page asked for without a manifest, and rejects a sign-in still waiting once the test cancels', async () => {
    const test = createTestContext({ signIn: () => new Promise<void>(() => undefined) });
    const waiting = test.ctx.ui.signIn('https://archive.org/account/login');

    await Promise.resolve();
    test.abort();

    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
    expect(test.signIns).toEqual(['https://archive.org/account/login']);
  });

  it('answers the requests with a response the host could give', async () => {
    const test = createTestContext({
      http: () => ({
        url: 'https://archive.org/details/film?redirected',
        status: 404,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Set-Cookie': 'session=1' },
        body: 'Нет такого',
      }),
    });
    const response = await test.ctx.http.request({ url: 'https://archive.org/details/film' });

    expect(response).toMatchObject({
      url: 'https://archive.org/details/film?redirected',
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
    expect(response.text()).toBe('Нет такого');
  });

  it('answers with a 200 and an empty body at the address requested, unless the test says otherwise', async () => {
    const response = await createTestContext({ http: () => ({}) }).ctx.http.get('https://a.org/x');

    expect(response).toMatchObject({ url: 'https://a.org/x', status: 200, headers: {} });
    expect(response.text()).toBe('');
  });

  it('keeps the storage it starts with, and hands out copies of what it holds', async () => {
    const test = createTestContext({ storage: { offered: ['a'] } });
    const offered = (await test.ctx.storage.get('offered')) as string[];

    offered.push('b');

    await expect(test.ctx.storage.get('offered')).resolves.toEqual(['a']);
    await expect(test.ctx.storage.get('missing')).resolves.toBeUndefined();

    await test.ctx.storage.delete('offered');

    await expect(test.ctx.storage.keys()).resolves.toEqual([]);
  });

  it('refuses to be made with a value of storage ctx.storage.set would not keep', () => {
    const refused =
      /^The test starts the storage with a value ctx\.storage\.set would not keep: ctx\.storage\.set was refused/;

    expect(() => createTestContext({ storage: { '': 0 } })).toThrow(refused);
    expect(() => createTestContext({ storage: { when: new Date(0) as never } })).toThrow(refused);
    expect(() => createTestContext({ storage: { big: 'x'.repeat(MAX_STORAGE_VALUE_BYTES - 1) } })).toThrow(refused);
  });

  it('refuses to be made with more keys or bytes of storage than the host keeps for a plugin', () => {
    const keys = Object.fromEntries(Array.from({ length: MAX_STORAGE_KEYS + 1 }, (_, index) => [`${index}`, 0]));

    expect(() => createTestContext({ storage: keys })).toThrow(
      'The test starts the storage with 10001 keys, and the host keeps 10000 at most'
    );
    expect(() => createTestContext({ storage: nearlyFull(11) })).toThrow(
      /^The test starts the storage with \d+ bytes of keys and values written as JSON, and the host keeps 10 MiB at most$/
    );
  });

  it('lists the keys of the storage in the order of their code points, as the host does', async () => {
    const test = createTestContext({ storage: { b: 0, '😀': 0, '\uffff': 0, a: 0 } });

    await expect(test.ctx.storage.keys()).resolves.toEqual(['a', 'b', '\uffff', '😀']);
  });

  it('tells which of the keys asked about were downloaded', async () => {
    const test = createTestContext({ downloaded: ['a', 'c'] });

    await expect(test.ctx.downloads.downloaded(['a', 'b', 'c'])).resolves.toEqual(['a', 'c']);
  });

  it('tells what the host knows of each key asked about, a key the plugin queued in the test as queued', async () => {
    const test = createTestContext({
      downloaded: ['a'],
      states: [
        { key: 'b', queued: false, downloaded: false, ended: 'failed' },
        { key: 'c', queued: true, downloaded: true, ended: 'finished' },
      ],
    });

    await test.ctx.downloads.enqueue({ streams: [{ url: 'https://a.org/b.mp3' }], path: 'b.mp3', key: 'b' });

    await expect(test.ctx.downloads.states(['a', 'b', 'c', 'x', 'a'])).resolves.toEqual([
      { key: 'a', queued: false, downloaded: true, ended: 'finished' },
      { key: 'b', queued: true, downloaded: false, ended: 'failed' },
      { key: 'c', queued: true, downloaded: true, ended: 'finished' },
      { key: 'x', queued: false, downloaded: false },
      { key: 'a', queued: false, downloaded: true, ended: 'finished' },
    ]);
    await expect(test.ctx.downloads.downloaded(['a', 'b', 'c'])).resolves.toEqual(['a', 'c']);
  });

  it('refuses to tell of more than 1000 keys at once, as invalid', async () => {
    const keys = Array.from({ length: 1001 }, (_, index) => `key-${index}`);

    await expect(createTestContext().ctx.downloads.states(keys)).rejects.toMatchObject({
      name: 'HostError',
      code: 'invalid',
    });
  });

  it.each<KeyState>([
    { key: 'a', queued: false, downloaded: true },
    { key: 'a', queued: false, downloaded: false, ended: 'finished' },
    { key: '', queued: false, downloaded: false },
  ])('is not made with a state of a key the host would not give: %j', (state) => {
    expect(() => createTestContext({ states: [state] })).toThrow(/state of .*the host would not give/);
  });

  it('aborts the signal when the test cancels the call', () => {
    const test = createTestContext();

    test.abort('cancelled');

    expect(test.ctx.signal.aborted).toBe(true);
    expect(test.ctx.signal.reason).toBe('cancelled');
  });

  it('rejects with an AbortError a call still running when the test cancels, and every call made after', async () => {
    const test = createTestContext({ choose: () => new Promise<null>(() => undefined) });
    const choice = test.ctx.ui.choose({ options: [{ id: 'a', label: 'A' }] });

    await new Promise((resolve) => setTimeout(resolve));

    expect(test.choices).toHaveLength(1);

    test.abort();

    await expect(choice).rejects.toMatchObject({ name: 'AbortError' });
    await expect(test.ctx.files.write('film.json', '{}')).rejects.toMatchObject({ name: 'AbortError' });
    expect(test.files).toEqual(new Map());
  });

  describe('refuses what the host would refuse', () => {
    const test = createTestContext({ manifest, http: () => ({}) });

    it('a Cookie header, as invalid, with the issue', async () => {
      await expect(
        test.ctx.http.get('https://archive.org/', { headers: { Cookie: 'session=1' } })
      ).rejects.toMatchObject({
        name: 'HostError',
        code: 'invalid',
        message: expect.stringMatching(/^ctx\.http\.request was refused:\n.*Cookie/s),
        issues: [{ path: ['headers', 'Cookie'], message: 'A plugin may not set the Cookie header' }],
      });
    });

    it('a request to a site the plugin does not declare, as forbidden', async () => {
      await expect(test.ctx.http.get('https://example.com/')).rejects.toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: 'ctx.http.request was refused: https://example.com/ is not on a site the plugin declares',
      });
    });

    it("a request to the user's own computer under every public site, as forbidden", async () => {
      const everySite = createTestContext({
        manifest: { ...manifest, permissions: { sites: ['*'] } },
        http: () => ({}),
      });

      await expect(everySite.ctx.http.get('https://example.com/')).resolves.toMatchObject({ status: 200 });
      await expect(everySite.ctx.http.get('http://127.0.0.1:8080/')).rejects.toMatchObject({
        name: 'HostError',
        code: 'forbidden',
      });
      await expect(everySite.ctx.http.get('http://localhost/')).rejects.toMatchObject({ code: 'forbidden' });
    });

    it('a response larger than 16 MiB, as too-large', async () => {
      const answering = (size: number) => createTestContext({ manifest, http: () => ({ body: new Uint8Array(size) }) });

      await expect(answering(MAX_HTTP_BODY_BYTES).ctx.http.get('https://archive.org/')).resolves.toMatchObject({
        body: { byteLength: MAX_HTTP_BODY_BYTES },
      });
      await expect(answering(MAX_HTTP_BODY_BYTES + 1).ctx.http.get('https://archive.org/')).rejects.toMatchObject({
        name: 'HostError',
        code: 'too-large',
        message: expect.stringMatching(/^ctx\.http\.request was refused: the response of https:\/\/archive\.org\/ is/),
      });
    });

    it('a download from a site the plugin does not declare, as forbidden', async () => {
      await expect(
        test.ctx.downloads.enqueue({ streams: [{ url: 'https://example.com/x.mp4' }], path: 'x.mp4' })
      ).rejects.toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: expect.stringMatching(/^ctx\.downloads\.enqueue was refused: https:\/\/example\.com\/x\.mp4 is not/),
      });
    });

    it('a download whose cover is on a site the plugin does not declare, as forbidden', async () => {
      const covered = createTestContext({ manifest });
      const request = {
        streams: [{ url: 'https://archive.org/x.mp3' }],
        path: 'x.mp3',
        tags: { title: 'X' },
        cover: 'https://archive.org/x.jpg',
      };

      await covered.ctx.downloads.enqueue(request);
      await expect(
        covered.ctx.downloads.enqueue({ ...request, cover: 'https://example.com/x.jpg' })
      ).rejects.toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: expect.stringMatching(/^ctx\.downloads\.enqueue was refused: https:\/\/example\.com\/x\.jpg is not/),
      });
      expect(covered.downloads).toEqual([request]);
    });

    it('a download past the most the queue holds of a plugin, as too-large', async () => {
      const queueing = createTestContext({ manifest });
      const download = (index: number) =>
        queueing.ctx.downloads.enqueue({ streams: [{ url: 'https://archive.org/x.mp4' }], path: `${index}.mp4` });

      for (let index = 0; index < MAX_QUEUED_DOWNLOADS; index++) {
        await download(index);
      }

      await expect(download(MAX_QUEUED_DOWNLOADS)).rejects.toMatchObject({
        name: 'HostError',
        code: 'too-large',
        message: `ctx.downloads.enqueue was refused: the queue holds at most ${MAX_QUEUED_DOWNLOADS} downloads of a plugin that are not over`,
      });
      expect(queueing.downloads).toHaveLength(MAX_QUEUED_DOWNLOADS);
    });

    it.each(['../../.ssh/id_rsa', '/etc/passwd', '.hidden'])('a file at %j', async (path) => {
      await expect(test.ctx.files.write(path, 'x')).rejects.toThrow(/^ctx\.files\.write was refused/);
      await expect(
        test.ctx.downloads.enqueue({ streams: [{ url: 'https://archive.org/x.mp4' }], path })
      ).rejects.toThrow(/^ctx\.downloads\.enqueue was refused/);
    });

    it('a value of storage that is not JSON', async () => {
      await expect(test.ctx.storage.set('when', new Date(0) as never)).rejects.toThrow(
        /^ctx\.storage\.set was refused/
      );
    });

    it('a value of storage under a key past the most keys the storage holds, as too-large', async () => {
      const storage = Object.fromEntries(Array.from({ length: MAX_STORAGE_KEYS }, (_, index) => [`${index}`, 0]));
      const full = createTestContext({ storage });

      await full.ctx.storage.set('0', 1);
      await expect(full.ctx.storage.set('more', 1)).rejects.toMatchObject({
        name: 'HostError',
        code: 'too-large',
        message: "ctx.storage.set was refused: the plugin's storage holds at most 10000 keys",
      });
      expect(full.storage.get('0')).toBe(1);
      expect(full.storage.has('more')).toBe(false);
    });

    it('a value that would take the storage past 10 MiB, counting the value it replaces, as too-large', async () => {
      const full = createTestContext({ storage: nearlyFull(10) });

      await full.ctx.storage.set('k', 'abcdefg');
      await full.ctx.storage.set('k', 'gfedcba');
      await expect(full.ctx.storage.set('k', 'abcdefgh')).rejects.toMatchObject({
        name: 'HostError',
        code: 'too-large',
        message:
          "ctx.storage.set was refused: the plugin's storage holds at most 10 MiB of keys and values written as JSON",
      });
      expect(full.storage.get('k')).toBe('gfedcba');
    });

    it('a value of storage nested deeper than 100 levels, as invalid', async () => {
      let value: JsonValue = 0;

      for (let level = 0; level < 101; level += 1) {
        value = [value];
      }

      await expect(test.ctx.storage.set('deep', value)).rejects.toMatchObject({
        name: 'HostError',
        code: 'invalid',
        issues: [{ path: ['value'], message: 'A value nests at most 100 levels of arrays and objects' }],
      });
    });

    it('a sign-in page the plugin does not declare, and a sign-in when it declares none, as forbidden', async () => {
      const signIn = { url: 'https://archive.org/account/login' };
      const declaring = createTestContext({
        manifest: { ...manifest, permissions: { ...manifest.permissions, signIn: [signIn] } },
        signIn: () => undefined,
      });
      const declaringNone = createTestContext({ manifest, signIn: () => undefined });

      await expect(declaring.ctx.ui.signIn('https://archive.org/account/signup')).rejects.toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message:
          'ctx.ui.signIn was refused: https://archive.org/account/signup is not a sign-in page the plugin declares',
      });
      await expect(declaringNone.ctx.ui.signIn()).rejects.toMatchObject({
        name: 'HostError',
        code: 'forbidden',
        message: 'ctx.ui.signIn was refused: the plugin declares no sign-in page',
      });
      expect([...declaring.signIns, ...declaringNone.signIns]).toEqual([]);
    });

    it('a sign-in page that is no https address, as invalid', async () => {
      await expect(
        createTestContext({ signIn: () => undefined }).ctx.ui.signIn('http://archive.org/')
      ).rejects.toMatchObject({
        name: 'HostError',
        code: 'invalid',
      });
    });

    it('a question to remember in a choice of several, as invalid', async () => {
      const choosing = createTestContext({ chooseMany: () => [] });
      const request = { options: [{ id: 'a', label: 'A' }], rememberAs: 'quality' };

      await expect(choosing.ctx.ui.chooseMany(request as never)).rejects.toMatchObject({
        name: 'HostError',
        code: 'invalid',
        message: expect.stringMatching(/^ctx\.ui\.chooseMany was refused:\n.*rememberAs/s),
      });
      expect(choosing.manyChoices).toEqual([]);
    });

    it('progress out of range, by throwing where the host would drop it', () => {
      expect(() => test.ctx.progress({ fraction: 2 })).toThrow(/^ctx\.progress was refused/);
    });

    it('nothing it records', () => {
      expect(test.requests).toEqual([]);
      expect(test.downloads).toEqual([]);
      expect(test.files).toEqual(new Map());
      expect(test.progress).toEqual([]);
    });
  });

  it('passes on the refusal a test answers a request with', async () => {
    const refusal = createHostError({ code: 'network', message: 'The connection was reset' });
    const test = createTestContext({
      http: () => {
        throw refusal;
      },
    });

    await expect(test.ctx.http.get('https://a.org/')).rejects.toBe(refusal);
  });

  it('says so when a test gives no answer for a request, the picker or a sign-in, or no page to sign in on', async () => {
    const test = createTestContext();

    await expect(test.ctx.http.get('https://a.org/')).rejects.toThrow('the test context was given no http');
    await expect(test.ctx.ui.choose({ options: [{ id: 'a', label: 'A' }] })).rejects.toThrow(
      'the test context was given no choose'
    );
    await expect(test.ctx.ui.chooseMany({ options: [{ id: 'a', label: 'A' }] })).rejects.toThrow(
      'the test context was given no chooseMany'
    );
    await expect(test.ctx.ui.signIn('https://archive.org/account/login')).rejects.toThrow(
      'the test context was given no signIn'
    );
    await expect(createTestContext({ signIn: () => undefined }).ctx.ui.signIn()).rejects.toThrow(
      'the test context was given no manifest to take one from'
    );
  });

  it('refuses a manifest that does not parse', () => {
    expect(() => createTestContext({ manifest: { ...manifest, id: 'Example' } })).toThrow();
  });
});
