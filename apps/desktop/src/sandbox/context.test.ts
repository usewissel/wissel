import { isHostError } from '@wissel/sdk';
import { describe, expect, it, vi } from 'vitest';

import { createContext } from './context';
import type { HostCall } from './context';

/** A context whose calls the test answers with `answer`, recording each call's name and arguments. */
function contextAnswering(answer: (name: string, args: unknown) => unknown = () => undefined) {
  const calls: { name: string; args: unknown }[] = [];
  const progress = vi.fn();
  const call = ((name: string, args: unknown) => {
    calls.push({ name, args });

    return Promise.resolve(answer(name, args));
  }) as HostCall;
  const signal = new AbortController().signal;
  const texts = { locale: 'ru', texts: { 'picker.title': 'Сохранить {title}' } };

  return { ctx: createContext(call, progress, signal, texts), calls, progress, signal };
}

const response = {
  url: 'https://archive.org/details/film',
  status: 200,
  headers: { 'content-type': 'text/plain' },
  body: new TextEncoder().encode('film'),
};

describe('createContext', () => {
  it('carries the signal it is given, and reports progress as the plugin passed it', () => {
    const { ctx, progress, signal } = contextAnswering();

    ctx.progress({ fraction: 0.5 });

    expect(ctx.signal).toBe(signal);
    expect(progress).toHaveBeenCalledWith({ fraction: 0.5 });
  });

  it("gives the plugin's texts it is given, in their language, without a call to the host", () => {
    const { ctx, calls } = contextAnswering();

    expect(ctx.locale).toBe('ru');
    expect(ctx.text('picker.title', { title: 'фильм' })).toBe('Сохранить фильм');
    expect(() => ctx.text('errors.page')).toThrow(RangeError);
    expect(calls).toEqual([]);
  });

  it('makes a request, and a GET with headers, as http.request, and reads the response the host gives', async () => {
    const { ctx, calls } = contextAnswering(() => response);

    await ctx.http.request({ url: 'https://archive.org/', method: 'HEAD' });

    const page = await ctx.http.get('https://archive.org/details/film', { headers: { Accept: 'text/plain' } });

    await ctx.http.get('https://archive.org/');

    expect(calls).toEqual([
      { name: 'http.request', args: { url: 'https://archive.org/', method: 'HEAD' } },
      { name: 'http.request', args: { url: 'https://archive.org/details/film', headers: { Accept: 'text/plain' } } },
      { name: 'http.request', args: { url: 'https://archive.org/' } },
    ]);
    expect(page.text()).toBe('film');
  });

  it("shows the picker only its own fields, and resolves with the plugin's own option or null", async () => {
    const options = [
      { id: 'mp4', label: 'MP4', url: 'https://archive.org/film.mp4' },
      { id: 'ogv', label: 'Ogg Video', url: 'https://archive.org/film.ogv' },
    ];
    const chosen = contextAnswering(() => ({ id: 'ogv' }));
    const dismissed = contextAnswering(() => null);

    await expect(chosen.ctx.ui.choose({ title: 'A film', options })).resolves.toBe(options[1]);
    await expect(dismissed.ctx.ui.choose({ options })).resolves.toBeNull();
    expect(chosen.calls).toEqual([
      {
        name: 'ui.choose',
        args: {
          title: 'A film',
          options: [
            { id: 'mp4', label: 'MP4' },
            { id: 'ogv', label: 'Ogg Video' },
          ],
        },
      },
    ]);
  });

  it('fails as the host failing when the host chooses an option the plugin did not offer', async () => {
    const { ctx } = contextAnswering(() => ({ id: 'webm' }));
    const choice = ctx.ui.choose({ options: [{ id: 'mp4', label: 'MP4' }] });

    await expect(choice).rejects.toSatisfy((error) => isHostError(error) && error.code === 'internal');
  });

  it("shows the picker of several only its own fields, and resolves with the plugin's own options in their order, none, or null", async () => {
    const options = [
      { id: 'road', label: 'Road', checked: true, playlist: 7 },
      { id: 'calm', label: 'Calm', playlist: 8 },
      { id: 'old', label: 'Old', checked: false, playlist: 9 },
    ];
    const chosen = contextAnswering(() => ({ ids: ['road', 'old'] }));
    const none = contextAnswering(() => ({ ids: [] }));
    const dismissed = contextAnswering(() => null);
    const checked = await chosen.ctx.ui.chooseMany({ title: 'Playlists', options });

    expect(checked).toHaveLength(2);
    expect(checked?.[0]).toBe(options[0]);
    expect(checked?.[1]).toBe(options[2]);
    await expect(none.ctx.ui.chooseMany({ options })).resolves.toEqual([]);
    await expect(dismissed.ctx.ui.chooseMany({ options })).resolves.toBeNull();
    expect(chosen.calls).toEqual([
      {
        name: 'ui.chooseMany',
        args: {
          title: 'Playlists',
          options: [
            { id: 'road', label: 'Road', checked: true },
            { id: 'calm', label: 'Calm' },
            { id: 'old', label: 'Old', checked: false },
          ],
        },
      },
    ]);
  });

  it.each([[['road', 'webm']], [['road', 'road']]])(
    'fails as the host failing when the host checks %j, an option the plugin did not offer or one twice',
    async (ids) => {
      const { ctx } = contextAnswering(() => ({ ids }));
      const choice = ctx.ui.chooseMany({ options: [{ id: 'road', label: 'Road' }] });

      await expect(choice).rejects.toSatisfy((error) => isHostError(error) && error.code === 'internal');
    }
  );

  it('passes the arguments of every other call, several of them by name', async () => {
    const answers: Record<string, unknown> = {
      'downloads.downloaded': ['a'],
      'downloads.states': [{ key: 'a', queued: true, downloaded: false }],
      'storage.get': 1,
      'storage.keys': ['k'],
      'settings.get': { quality: 'best' },
    };
    const { ctx, calls } = contextAnswering((name) => answers[name]);
    const download = { streams: [{ url: 'https://archive.org/film.mp4' }], path: 'film.mp4' };

    await expect(ctx.downloads.enqueue(download)).resolves.toBeUndefined();
    await expect(ctx.downloads.downloaded(['a', 'b'])).resolves.toEqual(['a']);
    await expect(ctx.downloads.states(['a'])).resolves.toEqual([{ key: 'a', queued: true, downloaded: false }]);
    await expect(ctx.files.write('film.json', '{}')).resolves.toBeUndefined();
    await expect(ctx.storage.get('k')).resolves.toBe(1);
    await expect(ctx.storage.set('k', 2)).resolves.toBeUndefined();
    await expect(ctx.storage.delete('k')).resolves.toBeUndefined();
    await expect(ctx.storage.keys()).resolves.toEqual(['k']);
    await expect(ctx.settings.get()).resolves.toEqual({ quality: 'best' });
    await expect(ctx.ui.signIn()).resolves.toBeUndefined();
    await expect(ctx.ui.signIn('https://archive.org/account/login')).resolves.toBeUndefined();
    expect(calls).toEqual([
      { name: 'downloads.enqueue', args: download },
      { name: 'downloads.downloaded', args: ['a', 'b'] },
      { name: 'downloads.states', args: ['a'] },
      { name: 'files.write', args: { path: 'film.json', content: '{}' } },
      { name: 'storage.get', args: 'k' },
      { name: 'storage.set', args: { key: 'k', value: 2 } },
      { name: 'storage.delete', args: 'k' },
      { name: 'storage.keys', args: undefined },
      { name: 'settings.get', args: undefined },
      { name: 'ui.signIn', args: undefined },
      { name: 'ui.signIn', args: 'https://archive.org/account/login' },
    ]);
  });
});
