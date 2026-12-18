import { openSandbox } from './plugin-host';
import { attempt, report } from './report';

const SPIKE = 'channel';

export async function channelExperiment(): Promise<void> {
  const { sandbox, readyMs } = await openSandbox('spike.channel');

  report(SPIKE, 'port-delivered', true, { readyMs });

  for (const result of await sandbox.run('channel', { timeoutMs: 30_000 })) {
    report(SPIKE, `sandbox:${String(result.check)}`, Boolean(result.ok), result.detail);
  }

  const started = performance.now();
  const closed = new Promise<boolean>((resolve) => {
    sandbox.port.once('close', () => resolve(true));
    setTimeout(() => resolve(false), 3000);
  });

  sandbox.close();
  report(SPIKE, 'port-close-on-window-destroy', await closed, { ms: Math.round(performance.now() - started) });

  await attempt(SPIKE, 'post-after-close-does-not-throw', () => {
    sandbox.port.postMessage({ type: 'late' });

    return 'no throw';
  });
}
