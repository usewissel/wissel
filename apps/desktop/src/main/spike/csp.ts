import { readFile } from 'node:fs/promises';

import { CSP, openSandbox } from './plugin-host';
import { report } from './report';
import { startServer } from './server';

const SPIKE = 'csp';

const PNG = new Uint8Array(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  )
);
/** The smallest valid WebAssembly module: the magic number and the version, no sections. */
const WASM = new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
const STYLE = [
  '#css-probe { width: 123px; }',
  "@font-face { font-family: SpikeFont; src: url('/font.ttf'); }",
  'body { font-family: SpikeFont; }',
].join('\n');
const FONT_FILE = '/System/Library/Fonts/Apple Braille.ttf';

export async function cspExperiment(): Promise<void> {
  const server = await startServer();
  const { sandbox } = await openSandbox('spike.csp', {
    files: {
      'style.css': STYLE,
      'font.ttf': new Uint8Array(await readFile(FONT_FILE)),
      'image.png': PNG,
      'module.wasm': WASM,
    },
    calls: { 'image-bytes': () => PNG },
  });

  report(SPIKE, 'policy', true, CSP);

  for (const result of await sandbox.run(`csp?port=${new URL(server.url('evil.test', '/')).port}`)) {
    report(SPIKE, `sandbox:${String(result.check)}`, Boolean(result.ok), result.detail);
  }

  await new Promise((resolve) => setTimeout(resolve, 500));
  report(SPIKE, 'nothing-reached-other-sites', server.requests.length === 0, server.requests);
  report(SPIKE, 'navigations-reaching-will-navigate', true, sandbox.blockedNavigations);
  report(SPIKE, 'requested-paths', true, sandbox.requestedPaths);

  sandbox.close();
  await server.close();
}
