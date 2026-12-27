import { definePlugin, safeFileName } from '@wissel/sdk';
import type { Context, SettingsValuesOf } from '@wissel/sdk';

import type { settings } from './settings';

type Settings = SettingsValuesOf<typeof settings>;

const STEP_MS = 500;

/** The times `/choose` offers to work for, each with the half-seconds it takes. */
const DURATIONS = [
  { id: 'short', label: '2 seconds', details: 'Works for two seconds, then finishes', steps: 4 },
  { id: 'long', label: '5 seconds', details: 'Works for five seconds, then finishes', steps: 10 },
];

/** The page `/download` saves, and the key it is saved under in the history. */
const PAGE = { url: 'https://example.com/', key: 'example-page', title: 'Example Domain' };

/** Resolves after `ms`, or rejects with the reason of `signal`, if one is given, once it is aborted. */
function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);

    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true }
    );
  });
}

/** Works for `steps` half-seconds, reporting its progress, and stops once `signal`, if one is given, is aborted. */
async function work(ctx: Context<Settings>, steps: number, signal?: AbortSignal): Promise<void> {
  for (let step = 1; step <= steps; step += 1) {
    await wait(STEP_MS, signal);
    ctx.progress({ fraction: step / steps });
  }
}

/**
 * Saves the page of example.com in the folder its setting names, and a JSON file about it beside it if its setting
 * asks for one; if the history has the page already, asks first whether to save it again, and saves nothing if the
 * picker is closed.
 */
async function download(ctx: Context<Settings>): Promise<void> {
  const { folder, writeJson } = await ctx.settings.get();
  const into = safeFileName(folder);
  const [saved] = await ctx.downloads.downloaded([PAGE.key]);

  if (saved !== undefined) {
    const again = await ctx.ui.choose({
      title: 'The page was downloaded before. Download it again?',
      options: [{ id: 'again', label: 'Download it again' }],
    });

    if (!again) {
      return;
    }
  }

  await ctx.downloads.enqueue({
    streams: [{ url: PAGE.url }],
    path: `${into}/${PAGE.title}.html`,
    key: PAGE.key,
    title: PAGE.title,
  });

  if (writeJson) {
    await ctx.files.write(`${into}/${PAGE.title}.json`, JSON.stringify({ url: PAGE.url, title: PAGE.title }, null, 2));
  }
}

/**
 * Does what the path of the link asks: `/wait` works for the seconds its setting says and stops as soon as it is
 * cancelled; `/ignore-cancel` works for twenty seconds and goes on when it is cancelled; `/fail` throws; `/http`
 * requests the link with the method its setting names; `/choose` asks how long to work, an answer the host may
 * remember, works that long, and returns at once if the picker is closed; `/download` saves the page of example.com,
 * and a JSON file beside it, as its settings say; `/settings` shows the settings in the picker; any other path returns
 * at once.
 */
export default definePlugin<Settings>({
  async handle(url, ctx) {
    const { pathname } = new URL(url);

    if (pathname === '/wait') {
      const { waitSeconds } = await ctx.settings.get();

      await work(ctx, (waitSeconds * 1000) / STEP_MS, ctx.signal);
    }

    if (pathname === '/ignore-cancel') {
      await work(ctx, 40);
    }

    if (pathname === '/fail') {
      throw new Error('The link asked the plugin to fail');
    }

    if (pathname === '/http') {
      const { method } = await ctx.settings.get();

      await ctx.http.request({ url, method });
    }

    if (pathname === '/choose') {
      const choice = await ctx.ui.choose({
        title: 'How long should the plugin work?',
        options: DURATIONS,
        rememberAs: 'duration',
      });

      if (choice) {
        await work(ctx, choice.steps, ctx.signal);
      }
    }

    if (pathname === '/download') {
      await download(ctx);
    }

    if (pathname === '/settings') {
      const values = await ctx.settings.get();

      await ctx.ui.choose({
        title: 'The settings, as ctx.settings.get() gives them',
        options: Object.entries(values).map(([key, value]) => ({ id: key, label: `${key}: ${JSON.stringify(value)}` })),
      });
    }
  },
});
