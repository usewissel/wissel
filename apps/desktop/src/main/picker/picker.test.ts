import { describe, expect, it } from 'vitest';

import { openDatabase } from '../storage';

import { createPicker } from './picker';
import type { PickerImage, PickerRun } from './picker';

const ARCHIVE = 'example.archive';

const GALLERY = 'example.gallery';

const request = {
  title: 'A film',
  options: [
    {
      id: '1080p',
      label: '1080p',
      details: 'MP4, H.264',
      size: 1_500_000_000,
      thumbnail: 'https://archive.org/services/img/1080p',
    },
    { id: 'audio', label: 'Audio only' },
  ],
  rememberAs: 'quality',
};

const playlists = {
  title: 'Playlists',
  options: [
    {
      id: 'road',
      label: 'Road',
      details: 'Tracks: 31',
      size: 250_000_000,
      thumbnail: 'https://archive.org/road.png',
      checked: true,
    },
    { id: 'calm', label: 'Calm', checked: false },
    { id: 'old', label: 'Old' },
  ],
};

const IMAGE: PickerImage = { bytes: new Uint8Array([1, 2, 3]), type: 'image/png' };

interface Fetch {
  plugin: string;
  url: string;
  signal: AbortSignal;
  resolve(image: PickerImage | undefined): void;
}

/** A picker over a database with two plugins installed, whose images and changes of plugins the test plays. */
function setUp() {
  const database = openDatabase(':memory:');
  const pluginListeners = new Set<() => void>();
  const fetches: Fetch[] = [];
  let attentions = 0;
  let changes = 0;

  for (const id of [ARCHIVE, GALLERY]) {
    database
      .prepare(
        `INSERT INTO plugins (id, version, source, path, enabled, granted_permissions)
         VALUES (:id, '1.0.0', 'folder', '/plugins', 1, '{}')`
      )
      .run({ id });
  }

  const picker = createPicker({
    database,
    plugins: {
      onChange(listener) {
        pluginListeners.add(listener);

        return () => {
          pluginListeners.delete(listener);
        };
      },
    },
    image: (plugin, url, signal) => new Promise((resolve) => fetches.push({ plugin, url, signal, resolve })),
    attention: () => {
      attentions += 1;
    },
  });

  picker.onChange(() => {
    changes += 1;
  });

  return {
    database,
    picker,
    fetches,
    attentions: () => attentions,
    changes: () => changes,
    changePlugins: () => pluginListeners.forEach((listener) => listener()),
  };
}

/** A run of the plugin `plugin`, with the controller of its signal. */
function runOf(plugin: string): PickerRun & { controller: AbortController } {
  const controller = new AbortController();

  return { plugin, signal: controller.signal, controller };
}

describe('createPicker', () => {
  it('opens a picker with what the interface shows, and resolves with the option the user chose', async () => {
    const { picker, attentions, changes } = setUp();
    const choice = picker.choose(request, runOf(ARCHIVE));

    expect(picker.open()).toEqual([
      {
        kind: 'one',
        token: expect.any(String),
        plugin: ARCHIVE,
        title: 'A film',
        options: [
          { id: '1080p', label: '1080p', details: 'MP4, H.264', size: 1_500_000_000, thumbnail: true },
          { id: 'audio', label: 'Audio only', thumbnail: false },
        ],
        canRemember: true,
        remembered: false,
      },
    ]);
    expect(attentions()).toBe(1);
    expect(changes()).toBe(1);

    picker.answer(picker.open()[0].token, { id: 'audio', remember: false });

    await expect(choice).resolves.toEqual({ id: 'audio' });
    expect(picker.open()).toEqual([]);
    expect(picker.remembered()).toEqual([]);
    expect(changes()).toBe(2);
  });

  it('resolves with null once the user closes the picker, and leaves what is remembered as it is', async () => {
    const { picker } = setUp();
    const first = picker.choose(request, runOf(ARCHIVE));

    picker.answer(picker.open()[0].token, { id: '1080p', remember: true });
    await first;

    const second = picker.choose({ ...request, options: [{ id: 'audio', label: 'Audio only' }] }, runOf(ARCHIVE));

    picker.answer(picker.open()[0].token, null);

    await expect(second).resolves.toBeNull();
    expect(picker.open()).toEqual([]);
    expect(picker.remembered()).toHaveLength(1);
  });

  it("remembers an answer under the request's question, and gives it to the plugin's next such request at once", async () => {
    const { picker, attentions } = setUp();
    const choice = picker.choose(request, runOf(ARCHIVE));

    picker.answer(picker.open()[0].token, { id: '1080p', remember: true });
    await choice;

    expect(picker.remembered()).toEqual([
      { plugin: ARCHIVE, rememberAs: 'quality', optionId: '1080p', label: '1080p' },
    ]);
    await expect(picker.choose({ ...request, title: 'Another film' }, runOf(ARCHIVE))).resolves.toEqual({
      id: '1080p',
    });
    expect(picker.open()).toEqual([]);
    expect(attentions()).toBe(1);

    void picker.choose(request, runOf(GALLERY));
    void picker.choose({ ...request, rememberAs: 'format' }, runOf(ARCHIVE));
    void picker.choose({ title: request.title, options: request.options }, runOf(ARCHIVE));

    expect(picker.open()).toMatchObject([
      { plugin: GALLERY, remembered: false },
      { plugin: ARCHIVE, remembered: false },
      { plugin: ARCHIVE, remembered: false },
    ]);
  });

  it('opens the picker when the answer remembered is not among the options, and forgets it unless asked again', async () => {
    const { picker } = setUp();
    const without1080p = { ...request, options: [{ id: '720p', label: '720p' }, request.options[1]] };
    const first = picker.choose(request, runOf(ARCHIVE));

    picker.answer(picker.open()[0].token, { id: '1080p', remember: true });
    await first;

    const replaced = picker.choose(without1080p, runOf(ARCHIVE));

    expect(picker.open()).toMatchObject([{ canRemember: true, remembered: true }]);

    picker.answer(picker.open()[0].token, { id: '720p', remember: true });
    await replaced;

    expect(picker.remembered()).toEqual([{ plugin: ARCHIVE, rememberAs: 'quality', optionId: '720p', label: '720p' }]);

    const forgotten = picker.choose(request, runOf(ARCHIVE));

    picker.answer(picker.open()[0].token, { id: 'audio', remember: false });
    await forgotten;

    expect(picker.remembered()).toEqual([]);
  });

  it('refuses an option the picker does not offer, and an answer to remember without a question, leaving it open', () => {
    const { picker } = setUp();

    void picker.choose(request, runOf(ARCHIVE));
    void picker.choose({ options: request.options }, runOf(GALLERY));

    const [withQuestion, withoutQuestion] = picker.open();

    expect(() => picker.answer(withQuestion.token, { id: '720p', remember: false })).toThrow(
      `The picker ${withQuestion.token} offers no option 720p`
    );
    expect(() => picker.answer(withoutQuestion.token, { id: 'audio', remember: true })).toThrow(
      `The picker ${withoutQuestion.token} names no question to remember its answer under`
    );
    expect(picker.open()).toHaveLength(2);
    expect(picker.remembered()).toEqual([]);
  });

  it('lets be an answer to a picker no longer open', async () => {
    const { picker } = setUp();
    const choice = picker.choose(request, runOf(ARCHIVE));
    const { token } = picker.open()[0];

    picker.answer(token, null);

    expect(() => picker.answer(token, { id: 'audio', remember: true })).not.toThrow();
    await expect(choice).resolves.toBeNull();
    expect(picker.remembered()).toEqual([]);
  });

  it("closes the picker once the run's signal is aborted, and opens none for a run already over", async () => {
    const { picker, changes } = setUp();
    const run = runOf(ARCHIVE);
    const choice = picker.choose(request, run);

    run.controller.abort();

    await expect(choice).rejects.toMatchObject({ name: 'AbortError' });
    expect(picker.open()).toEqual([]);
    expect(changes()).toBe(2);
    await expect(picker.choose(request, run)).rejects.toMatchObject({ name: 'AbortError' });
    expect(picker.open()).toEqual([]);
    expect(changes()).toBe(2);
  });

  it('keeps the pickers in the order they were asked for, of several plugins and of one run alike', async () => {
    const { picker } = setUp();
    const archive = runOf(ARCHIVE);
    const first = picker.choose({ ...request, title: 'First' }, archive);

    void picker.choose({ ...request, title: 'Second' }, runOf(GALLERY));
    void picker.choose({ ...request, title: 'Third' }, archive);

    expect(picker.open().map(({ title }) => title)).toEqual(['First', 'Second', 'Third']);

    picker.answer(picker.open()[0].token, { id: 'audio', remember: false });
    await first;

    expect(picker.open().map(({ plugin, title }) => ({ plugin, title }))).toEqual([
      { plugin: GALLERY, title: 'Second' },
      { plugin: ARCHIVE, title: 'Third' },
    ]);
  });

  describe('a picker of several', () => {
    it('opens with what the interface shows, and resolves with the options checked, in the order of the options', async () => {
      const { picker, attentions } = setUp();
      const choice = picker.chooseMany(playlists, runOf(ARCHIVE));

      expect(picker.open()).toEqual([
        {
          kind: 'many',
          token: expect.any(String),
          plugin: ARCHIVE,
          title: 'Playlists',
          options: [
            { id: 'road', label: 'Road', details: 'Tracks: 31', size: 250_000_000, thumbnail: true, checked: true },
            { id: 'calm', label: 'Calm', thumbnail: false, checked: false },
            { id: 'old', label: 'Old', thumbnail: false, checked: false },
          ],
        },
      ]);
      expect(attentions()).toBe(1);

      picker.answer(picker.open()[0].token, { ids: ['old', 'road'] });

      await expect(choice).resolves.toEqual({ ids: ['road', 'old'] });
      expect(picker.open()).toEqual([]);
    });

    it('resolves with no options when the user confirms none, and with null once the user closes it', async () => {
      const { picker } = setUp();
      const none = picker.chooseMany(playlists, runOf(ARCHIVE));
      const closed = picker.chooseMany(playlists, runOf(ARCHIVE));
      const [first, second] = picker.open();

      picker.answer(first.token, { ids: [] });
      picker.answer(second.token, null);

      await expect(none).resolves.toEqual({ ids: [] });
      await expect(closed).resolves.toBeNull();
    });

    it('leaves what is remembered as it is', async () => {
      const { picker } = setUp();
      const choice = picker.choose(request, runOf(ARCHIVE));

      picker.answer(picker.open()[0].token, { id: '1080p', remember: true });
      await choice;

      const checked = picker.chooseMany({ options: request.options }, runOf(ARCHIVE));

      expect(picker.open()).toHaveLength(1);

      picker.answer(picker.open()[0].token, { ids: ['audio'] });

      await expect(checked).resolves.toEqual({ ids: ['audio'] });
      expect(picker.remembered()).toEqual([
        { plugin: ARCHIVE, rememberAs: 'quality', optionId: '1080p', label: '1080p' },
      ]);
    });

    it('refuses an answer of the other kind, an option it does not offer, and an option twice, leaving it open', () => {
      const { picker } = setUp();

      void picker.choose(request, runOf(ARCHIVE));
      void picker.chooseMany(playlists, runOf(GALLERY));

      const [one, many] = picker.open();

      expect(() => picker.answer(one.token, { ids: ['audio'] })).toThrow(
        `The picker ${one.token} takes one option, not several`
      );
      expect(() => picker.answer(many.token, { id: 'road', remember: false })).toThrow(
        `The picker ${many.token} takes the options checked, not one`
      );
      expect(() => picker.answer(many.token, { ids: ['road', 'nope'] })).toThrow(
        `The picker ${many.token} offers no option nope`
      );
      expect(() => picker.answer(many.token, { ids: ['road', 'old', 'road'] })).toThrow(
        `The picker ${many.token} was answered with the option road twice`
      );
      expect(picker.open()).toHaveLength(2);
    });

    it("closes once the run's signal is aborted, and opens none for a run already over", async () => {
      const { picker } = setUp();
      const run = runOf(ARCHIVE);
      const choice = picker.chooseMany(playlists, run);

      run.controller.abort();

      await expect(choice).rejects.toMatchObject({ name: 'AbortError' });
      expect(picker.open()).toEqual([]);
      await expect(picker.chooseMany(playlists, run)).rejects.toMatchObject({ name: 'AbortError' });
      expect(picker.open()).toEqual([]);
    });

    it('waits in the order it was asked for among pickers of one option, and has its thumbnails fetched as they do', () => {
      const { picker, fetches } = setUp();
      const archive = runOf(ARCHIVE);

      void picker.choose({ ...request, title: 'First' }, archive);
      void picker.chooseMany({ ...playlists, title: 'Second' }, archive);
      void picker.choose({ ...request, title: 'Third' }, archive);

      expect(picker.open().map(({ kind, title }) => ({ kind, title }))).toEqual([
        { kind: 'one', title: 'First' },
        { kind: 'many', title: 'Second' },
        { kind: 'one', title: 'Third' },
      ]);

      void picker.thumbnail(picker.open()[1].token, 0);

      expect(fetches.map(({ plugin, url }) => ({ plugin, url }))).toEqual([
        { plugin: ARCHIVE, url: 'https://archive.org/road.png' },
      ]);
    });
  });

  describe('thumbnails', () => {
    const withThumbnails = {
      options: [
        { id: 'a', label: 'A', thumbnail: 'https://archive.org/a.png' },
        { id: 'b', label: 'B', thumbnail: 'https://archive.org/a.png' },
        { id: 'c', label: 'C', thumbnail: 'https://archive.org/c.png' },
        { id: 'd', label: 'D' },
      ],
    };

    it("fetches an option's thumbnail in its plugin's session, once for each address while the picker is open", async () => {
      const { picker, fetches } = setUp();

      void picker.choose(withThumbnails, runOf(ARCHIVE));

      const { token } = picker.open()[0];
      const a = picker.thumbnail(token, 0);
      const b = picker.thumbnail(token, 1);

      expect(fetches.map(({ plugin, url }) => ({ plugin, url }))).toEqual([
        { plugin: ARCHIVE, url: 'https://archive.org/a.png' },
      ]);

      fetches[0].resolve(IMAGE);

      await expect(a).resolves.toBe(IMAGE);
      await expect(b).resolves.toBe(IMAGE);
      await expect(picker.thumbnail(token, 0)).resolves.toBe(IMAGE);
      expect(fetches).toHaveLength(1);
    });

    it('gives no thumbnail for an option with none, an option the picker does not have, or a picker not open', async () => {
      const { picker, fetches } = setUp();

      void picker.choose(withThumbnails, runOf(ARCHIVE));

      const { token } = picker.open()[0];

      await expect(picker.thumbnail(token, 3)).resolves.toBeUndefined();
      await expect(picker.thumbnail(token, 4)).resolves.toBeUndefined();
      await expect(picker.thumbnail(token, -1)).resolves.toBeUndefined();
      await expect(picker.thumbnail('another', 0)).resolves.toBeUndefined();
      expect(fetches).toEqual([]);
    });

    it('stops fetching the thumbnails of a picker once it closes', () => {
      const { picker, fetches } = setUp();
      const run = runOf(ARCHIVE);

      void picker.choose(withThumbnails, runOf(GALLERY));
      void picker.choose(withThumbnails, run).catch(() => undefined);

      const [answered, aborted] = picker.open();

      void picker.thumbnail(answered.token, 0);
      void picker.thumbnail(aborted.token, 2);
      picker.answer(answered.token, null);

      expect(fetches.map(({ signal }) => signal.aborted)).toEqual([true, false]);

      run.controller.abort();

      expect(fetches.map(({ signal }) => signal.aborted)).toEqual([true, true]);
    });
  });

  it('forgets an answer remembered, and tells of it', async () => {
    const { picker, changes } = setUp();
    const choice = picker.choose(request, runOf(ARCHIVE));

    picker.answer(picker.open()[0].token, { id: '1080p', remember: true });
    await choice;
    picker.forget(ARCHIVE, 'quality');

    expect(picker.remembered()).toEqual([]);
    expect(changes()).toBe(3);
  });

  it('tells of every change to the plugins, since a plugin removed takes its answers with it', async () => {
    const { database, picker, changes, changePlugins } = setUp();
    const choice = picker.choose(request, runOf(ARCHIVE));

    picker.answer(picker.open()[0].token, { id: '1080p', remember: true });
    await choice;
    database.prepare('DELETE FROM plugins WHERE id = :id').run({ id: ARCHIVE });
    changePlugins();

    expect(picker.remembered()).toEqual([]);
    expect(changes()).toBe(3);
  });
});
