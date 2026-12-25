import { definePlugin } from '@wissel/sdk';
import type { Context } from '@wissel/sdk';

const STEP_MS = 500;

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
async function work(ctx: Context, steps: number, signal?: AbortSignal): Promise<void> {
  for (let step = 1; step <= steps; step += 1) {
    await wait(STEP_MS, signal);
    ctx.progress({ fraction: step / steps });
  }
}

/**
 * Does what the path of the link asks: `/wait` works for five seconds and stops as soon as it is cancelled;
 * `/ignore-cancel` works for twenty seconds and goes on when it is cancelled; `/fail` throws; `/http` requests the link;
 * any other path returns at once.
 */
export default definePlugin({
  async handle(url, ctx) {
    const { pathname } = new URL(url);

    if (pathname === '/wait') {
      await work(ctx, 10, ctx.signal);
    }

    if (pathname === '/ignore-cancel') {
      await work(ctx, 40);
    }

    if (pathname === '/fail') {
      throw new Error('The link asked the plugin to fail');
    }

    if (pathname === '/http') {
      await ctx.http.get(url);
    }
  },
});
