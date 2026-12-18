import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';

import { openSandbox } from './plugin-host';
import type { SandboxOptions } from './plugin-host';
import { report } from './report';

const SPIKE = 'dns';
/** No name is a substring of another, so a match in the net log is unambiguous. */
const KINDS = ['dnsprefetch', 'preconnect', 'resourceprefetch', 'preload', 'anchor', 'control'];
const NO_NETWORK = '127.0.0.1:9';
const PREFETCH_OFF = { 'X-DNS-Prefetch-Control': 'off' };

interface NetLog {
  constants: { logEventTypes: Record<string, number> };
  events: Array<{ type: number; params?: unknown }>;
}

/** For each name, the types of the net-log events whose parameters mention it. */
async function eventsNaming(file: string, names: string[]): Promise<Record<string, string[]>> {
  const log = JSON.parse(await readFile(file, 'utf8')) as NetLog;
  const typeNames = new Map(Object.entries(log.constants.logEventTypes).map(([name, id]) => [id, name]));
  const seen = new Map(names.map((name) => [name, new Set<string>()]));

  for (const event of log.events) {
    const params = event.params ? JSON.stringify(event.params) : '';

    for (const name of names) {
      if (params.includes(name)) {
        seen.get(name)?.add(typeNames.get(event.type) ?? String(event.type));
      }
    }
  }

  return Object.fromEntries([...seen].map(([name, types]) => [name, [...types].sort()]));
}

const variants: Array<{ name: string; reenable?: boolean; options: SandboxOptions }> = [
  { name: 'baseline', options: {} },
  { name: 'prefetch-control-off', options: { loaderHeaders: PREFETCH_OFF } },
  { name: 'prefetch-control-off-plugin-reenables', reenable: true, options: { loaderHeaders: PREFETCH_OFF } },
  {
    name: 'page-session-without-network',
    options: {
      partition: 'page:spike.dns-no-network',
      prepare: async (sandbox) => {
        await sandbox.session.setProxy({ proxyRules: NO_NETWORK });
      },
    },
  },
];

export async function dnsExperiment(): Promise<void> {
  for (const variant of variants) {
    const id = randomBytes(4).toString('hex');
    const names = KINDS.map((kind) => `${kind}-${id}.example`);
    const file = join(app.getPath('userData'), `netlog-${variant.name}.json`);
    const { sandbox } = await openSandbox(`spike.dns-${variant.name}`, {
      ...variant.options,
      calls: { sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Number(ms))) },
    });

    await sandbox.session.netLog.startLogging(file, { captureMode: 'everything' });

    for (const result of await sandbox.run(`dns?id=${id}&reenable=${variant.reenable ? 1 : 0}`)) {
      report(SPIKE, `${variant.name}:${String(result.check)}`, Boolean(result.ok), result.detail);
    }

    await sandbox.session.resolveHost(`control-${id}.example`).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await sandbox.session.netLog.stopLogging();

    const seen = await eventsNaming(file, names);
    const resolved = Object.entries(seen)
      .filter(([name, types]) => !name.startsWith('control-') && types.length > 0)
      .map(([name]) => name.split('-')[0]);

    report(SPIKE, `${variant.name}:names-the-page-had-resolved`, resolved.length === 0, {
      resolved,
      controlSeen: (seen[`control-${id}.example`] ?? []).length > 0,
      events: seen,
    });

    sandbox.close();
  }
}
