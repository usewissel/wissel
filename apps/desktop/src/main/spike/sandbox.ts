import { app } from 'electron';

import { openSandbox } from './plugin-host';
import type { Sandbox } from './plugin-host';
import { report } from './report';

const SPIKE = 'sandbox';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mb(kilobytes: number): number {
  return Math.round(kilobytes / 102.4) / 10;
}

function appMemory(): { processes: Record<string, number>; totalMb: number } {
  const metrics = app.getAppMetrics();
  const processes: Record<string, number> = {};

  for (const metric of metrics) {
    processes[metric.type] = (processes[metric.type] ?? 0) + 1;
  }

  return { processes, totalMb: mb(metrics.reduce((sum, metric) => sum + metric.memory.workingSetSize, 0)) };
}

function sandboxMetrics(sandboxes: Sandbox[]): Array<Record<string, unknown>> {
  const metrics = app.getAppMetrics();

  return sandboxes.map((sandbox) => {
    const pid = sandbox.window.webContents.getOSProcessId();
    const metric = metrics.find((candidate) => candidate.pid === pid);

    return {
      pluginId: sandbox.pluginId,
      pid,
      type: metric?.type,
      sandboxed: metric?.sandboxed,
      workingSetMb: metric ? mb(metric.memory.workingSetSize) : undefined,
    };
  });
}

export async function sandboxExperiment(): Promise<void> {
  report(SPIKE, 'baseline', true, appMemory());

  const sandboxes: Sandbox[] = [];
  const readyMs: number[] = [];

  for (const count of [1, 3, 5]) {
    while (sandboxes.length < count) {
      const opened = await openSandbox(`spike.memory-${sandboxes.length + 1}`);

      sandboxes.push(opened.sandbox);
      readyMs.push(opened.readyMs);
    }

    await wait(1500);
    const perSandbox = sandboxMetrics(sandboxes);
    const pids = perSandbox.map((entry) => entry.pid);

    report(SPIKE, `with-${count}`, new Set(pids).size === pids.length, { app: appMemory(), perSandbox });
  }

  report(SPIKE, 'ready-ms', true, readyMs);
  report(
    SPIKE,
    'all-os-sandboxed',
    sandboxMetrics(sandboxes).every((entry) => entry.sandboxed === true),
    sandboxMetrics(sandboxes).map((entry) => entry.sandboxed)
  );

  for (const sandbox of sandboxes) {
    sandbox.close();
  }
  await wait(1500);
  report(SPIKE, 'after-close', true, appMemory());
}
