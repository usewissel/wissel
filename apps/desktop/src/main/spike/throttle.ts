import { openSandbox } from './plugin-host';
import { report } from './report';

const SPIKE = 'throttle';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const variants = [
  { name: 'default', webPreferences: {} },
  { name: 'background-throttling-off', webPreferences: { backgroundThrottling: false } },
];

/**
 * Runs the timer suite in two hidden sandboxes side by side, one throttled as Chromium decides and one with
 * `backgroundThrottling: false`, while the main process pings each over the channel every 5 seconds.
 * `WISSEL_SPIKE_THROTTLE_SECONDS` sets how long, 390 seconds by default: past the 5 minutes after which Chromium
 * throttles hidden pages harder.
 */
export async function throttleExperiment(): Promise<void> {
  const seconds = Number(process.env.WISSEL_SPIKE_THROTTLE_SECONDS ?? '390');

  await Promise.all(
    variants.map(async (variant) => {
      const { sandbox } = await openSandbox(`spike.throttle-${variant.name}`, {
        webPreferences: variant.webPreferences,
        calls: { sleep: (ms) => wait(Number(ms)) },
      });
      const started = performance.now();
      const pings: Array<{ atSeconds: number; rttMs: number }> = [];
      const stop = sandbox.onMessage((message) => {
        if (message.type === 'pong') {
          pings.push({
            atSeconds: Math.round((performance.now() - started) / 1000),
            rttMs: Math.round((performance.now() - Number(message.sentAt)) * 10) / 10,
          });
        }
      });
      const pinger = setInterval(() => sandbox.send({ type: 'ping', sentAt: performance.now() }), 5000);
      const results = await sandbox.run(`throttle?seconds=${seconds}&window=30`, { timeoutMs: (seconds + 60) * 1000 });

      clearInterval(pinger);
      stop();

      for (const result of results) {
        report(SPIKE, `${variant.name}:${String(result.check)}`, Boolean(result.ok), result.detail);
      }

      const late = pings.filter((ping) => ping.atSeconds > 300);

      report(SPIKE, `${variant.name}:channel-ping-rtt`, true, {
        pings: pings.length,
        maxMs: Math.max(0, ...pings.map((ping) => ping.rttMs)),
        maxMsAfter5Minutes: Math.max(0, ...late.map((ping) => ping.rttMs)),
      });
      sandbox.close();
    })
  );
}
