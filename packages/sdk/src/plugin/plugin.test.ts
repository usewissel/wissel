import { describe, expect, expectTypeOf, it } from 'vitest';

import type { JsonValue } from '../schemas/context/storage.js';
import type { SettingsValues } from '../schemas/manifest/settings.js';

import type { HttpResponse } from './http-response.js';
import { definePlugin } from './plugin.js';
import type { Context } from './plugin.js';

const handle = () => Promise.resolve();

describe('definePlugin', () => {
  it('returns the plugin it is given', () => {
    const plugin = { handle };

    expect(definePlugin(plugin)).toBe(plugin);
  });

  it('types ctx in handle without annotations', () => {
    definePlugin({
      async handle(url, ctx) {
        expectTypeOf(url).toEqualTypeOf<string>();
        expectTypeOf(ctx).toEqualTypeOf<Context<SettingsValues>>();
        expectTypeOf(ctx.signal).toEqualTypeOf<AbortSignal>();
        expectTypeOf(await ctx.http.get(url)).toEqualTypeOf<HttpResponse>();
        expectTypeOf(await ctx.storage.get('seen')).toEqualTypeOf<JsonValue | undefined>();
      },
    });
  });

  it('takes a handle that resolves with a summary of its run, or with nothing', () => {
    definePlugin({
      async handle(_, ctx) {
        const [state] = await ctx.downloads.states(['track-1']);

        return state.downloaded ? 'Every track was downloaded before' : undefined;
      },
    });

    definePlugin({
      async handle() {
        await Promise.resolve();
      },
    });

    // @ts-expect-error A summary is a text.
    definePlugin({ handle: () => Promise.resolve(3) });
  });

  it('types the settings a plugin declares, as a type or as an interface', () => {
    type Settings = { quality: 'best' | 'audio'; limit: number };
    interface SettingsInterface {
      subtitles: boolean;
    }

    definePlugin<Settings>({
      async handle(_, ctx) {
        expectTypeOf(await ctx.settings.get()).toEqualTypeOf<Readonly<Settings>>();
      },
    });

    definePlugin<SettingsInterface>({
      async handle(_, ctx) {
        expectTypeOf(await ctx.settings.get()).toEqualTypeOf<Readonly<SettingsInterface>>();
      },
    });

    // @ts-expect-error A setting holds text, a number or a toggle, never an object.
    definePlugin<{ folder: { path: string } }>({ handle });
  });

  it('gives back the option the plugin passed to the picker, with its own fields', () => {
    definePlugin({
      async handle(_, ctx) {
        const options = [{ id: '1080p', label: '1080p', streams: [{ url: 'https://a.org/x.mp4' }] }];
        const choice = await ctx.ui.choose({ title: 'A film', options });

        expectTypeOf(choice).toEqualTypeOf<(typeof options)[number] | null>();
      },
    });
  });

  it('requires handle to be asynchronous', () => {
    // @ts-expect-error handle returns a promise.
    definePlugin({ handle: () => undefined });
  });
});
