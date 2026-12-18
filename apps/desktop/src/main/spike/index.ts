import { join } from 'node:path';
import { app } from 'electron';

import { channelExperiment } from './channel';
import { downloadExperiment } from './download';
import { fetchExperiment } from './fetch';
import { registerScheme } from './plugin-host';
import { protocolExperiment } from './protocol';
import { printSummary, report } from './report';
import { runtime } from './runtime';
import { sandboxExperiment } from './sandbox';
import { webRequestExperiment } from './webrequest';

const WATCHDOG_MS = 60_000;

const experiments: Record<string, () => Promise<void>> = {
  runtime,
  sandbox: sandboxExperiment,
  protocol: protocolExperiment,
  channel: channelExperiment,
  webrequest: webRequestExperiment,
  fetch: fetchExperiment,
  download: downloadExperiment,
};

/**
 * Runs the experiments named in `selection` (comma-separated) instead of the app, prints one JSON line per check
 * to stdout and exits: 0 when every experiment ran to the end, 1 when one crashed, 2 on the watchdog.
 * Must be called before the app is ready: it sets paths and Chromium switches.
 */
export function startSpike(selection: string): void {
  const dataDir = process.env.WISSEL_SPIKE_DATA;

  if (!dataDir) {
    throw new Error('WISSEL_SPIKE_DATA must point to a folder for the spike data');
  }

  app.setPath('userData', join(dataDir, 'userData'));
  app.setPath('sessionData', join(dataDir, 'sessionData'));
  app.commandLine.appendSwitch('use-mock-keychain');
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.test 127.0.0.1');
  app.commandLine.appendSwitch('no-proxy-server');
  app.dock?.hide();
  registerScheme();
  app.on('window-all-closed', () => {
    // Any listener keeps Electron from quitting when an experiment closes its last window.
  });

  const watchdog = setTimeout(() => {
    report('spike', 'watchdog', false, { ms: WATCHDOG_MS });
    printSummary();
    app.exit(2);
  }, WATCHDOG_MS);

  app.whenReady().then(async () => {
    let exitCode = 0;

    for (const name of selection.split(',')) {
      const experiment = experiments[name];

      if (!experiment) {
        report('spike', `unknown-experiment:${name}`, false);
        exitCode = 1;
        continue;
      }

      try {
        await experiment();
      } catch (error) {
        report(name, 'crashed', false, { error: String(error) });
        exitCode = 1;
      }
    }

    clearTimeout(watchdog);
    printSummary();
    app.exit(exitCode);
  });
}
