import { CSP, openSandbox, SCHEME } from './plugin-host';
import { report } from './report';

const SPIKE = 'protocol';
const PLUGIN_ID = 'spike.fixture';

export async function protocolExperiment(): Promise<void> {
  const { sandbox, readyMs } = await openSandbox(PLUGIN_ID);
  const ready = sandbox.messages.find((message) => message.type === 'ready');

  report(SPIKE, 'loader-ready', true, { readyMs, origin: ready?.origin, csp: CSP });

  for (const result of await sandbox.run('protocol')) {
    report(SPIKE, `sandbox:${String(result.check)}`, Boolean(result.ok), result.detail);
  }

  // The plugin tries to navigate away as its last act, after `handle` has returned.
  await new Promise((resolve) => setTimeout(resolve, 500));
  report(SPIKE, 'navigation-blocked', sandbox.blockedNavigations.length > 0, sandbox.blockedNavigations);
  report(SPIKE, 'window-open-blocked', sandbox.blockedWindowOpens.length > 0, sandbox.blockedWindowOpens);
  report(SPIKE, 'still-on-loader', sandbox.window.webContents.getURL() === `${SCHEME}://${PLUGIN_ID}/`, {
    url: sandbox.window.webContents.getURL(),
  });

  const probes = [
    `${SCHEME}://${PLUGIN_ID}/%2e%2e/%2e%2e/etc/hosts`,
    `${SCHEME}://${PLUGIN_ID}/..%2f..%2fetc%2fhosts`,
    `${SCHEME}://${PLUGIN_ID}/../../etc/hosts`,
    `${SCHEME}://other.plugin/plugin.js`,
  ];

  for (const url of probes) {
    const response = await sandbox.session.fetch(url);

    report(SPIKE, `main-fetch:${url}`, response.status !== 200, {
      status: response.status,
      handlerSaw: sandbox.requestedPaths.at(-1),
    });
  }

  report(SPIKE, 'requested-paths', true, sandbox.requestedPaths);
  sandbox.close();
}
