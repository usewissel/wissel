import { definePlugin } from '@wissel/sdk';

const STEPS = 10;

const STEP_MS = 500;

/** Resolves after `ms`, or rejects with the reason of `signal` once it is aborted. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);

    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason);
      },
      { once: true }
    );
  });
}

/**
 * Does what the path of the link asks: `/wait` works for five seconds, reporting its progress and stopping as soon as
 * it is cancelled; `/fail` throws; `/http` requests the link; any other path returns at once.
 */
export default definePlugin({
  async handle(url, ctx) {
    const { pathname } = new URL(url);

    if (pathname === '/wait') {
      for (let step = 1; step <= STEPS; step += 1) {
        await wait(STEP_MS, ctx.signal);
        ctx.progress({ fraction: step / STEPS });
      }
    }

    if (pathname === '/fail') {
      throw new Error('The link asked the plugin to fail');
    }

    if (pathname === '/http') {
      await ctx.http.get(url);
    }
  },
});
