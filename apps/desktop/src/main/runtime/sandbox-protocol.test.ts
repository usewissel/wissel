import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { folderFiles } from '../plugins';

import { SANDBOX_CONTENT_SECURITY_POLICY, serveSandbox } from './sandbox-protocol';
import type { SandboxSite } from './sandbox-protocol';

const ID = 'example.archive';

let folder: string;
let site: SandboxSite;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wissel-sandbox-protocol-'));

  const plugin = join(folder, 'plugin');

  await mkdir(join(folder, 'outside'), { recursive: true });
  await mkdir(join(plugin, 'styles'), { recursive: true });
  await writeFile(join(folder, 'outside', 'secret.js'), 'secret');
  await writeFile(join(folder, 'loader.js'), 'loader');

  for (const file of ['plugin.js', 'module.mjs', 'styles/app.css', 'data.json', 'icon.png', 'icon.svg', 'font.woff2']) {
    await writeFile(join(plugin, file), file);
  }

  await writeFile(join(plugin, 'notes.bin'), 'notes');
  await writeFile(join(plugin, 'my plugin.js'), 'spaced');
  await symlink('../outside/secret.js', join(plugin, 'secret.js'));

  site = { id: ID, files: folderFiles(plugin), loader: join(folder, 'loader.js') };
});

afterAll(() => rm(folder, { recursive: true, force: true }));

function serve(path: string, host = ID): Promise<Response> {
  return serveSandbox(site, `wissel-plugin://${host}${path}`);
}

describe('serveSandbox', () => {
  it("serves the loader's page at the root, which loads the loader's script", async () => {
    const response = await serve('/');

    expect(response.headers.get('content-type')).toBe('text/html');
    expect(await response.text()).toContain('<script type="module" src="/.wissel/loader.js"></script>');
  });

  it("serves the loader's script from its file", async () => {
    const response = await serve('/.wissel/loader.js');

    expect(response.headers.get('content-type')).toBe('text/javascript');
    expect(await response.text()).toBe('loader');
  });

  it.each([
    ['plugin.js', 'text/javascript'],
    ['module.mjs', 'text/javascript'],
    ['styles/app.css', 'text/css'],
    ['data.json', 'application/json'],
    ['icon.png', 'image/png'],
    ['icon.svg', 'image/svg+xml'],
    ['font.woff2', 'font/woff2'],
    ['notes.bin', 'application/octet-stream'],
  ])("serves the plugin's file %s as %s", async (path, type) => {
    const response = await serve(`/${path}`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(type);
  });

  it.each(['/', '/.wissel/loader.js', '/plugin.js'])(
    'answers %s under the policy of a plugin, with its content type taken as it is',
    async (path) => {
      const { headers } = await serve(path);

      expect(headers.get('content-security-policy')).toBe(SANDBOX_CONTENT_SECURITY_POLICY);
      expect(headers.get('x-content-type-options')).toBe('nosniff');
    }
  );

  it('serves a file by its decoded path, whatever the query', async () => {
    expect(await (await serve('/my%20plugin.js')).text()).toBe('spaced');
    expect(await (await serve('/plugin.js?v=2')).text()).toBe('plugin.js');
  });

  it.each([
    ['a file it does not have', '/missing.js'],
    ['a name in another case', '/Plugin.js'],
    ['a folder', '/styles'],
    ['a symbolic link that leads outside its folder', '/secret.js'],
    ['an encoded slash that leads outside its folder', '/..%2foutside%2fsecret.js'],
    ['a dot segment, which the address drops', '/%2e%2e/outside/secret.js'],
    ['a hidden file', '/.wissel/other.js'],
    ['a path that does not decode', '/%E0%A4%A.js'],
  ])('refuses %s', async (_case, path) => {
    expect((await serve(path)).status).toBe(404);
  });

  it("refuses another plugin's origin", async () => {
    expect((await serve('/plugin.js', 'example.other')).status).toBe(404);
    expect((await serve('/', 'example.other')).status).toBe(404);
  });

  it('refuses everything once the plugin may not run', async () => {
    const stopped = { ...site, files: undefined };

    for (const path of ['/', '/.wissel/loader.js', '/plugin.js']) {
      expect((await serveSandbox(stopped, `wissel-plugin://${ID}${path}`)).status).toBe(404);
    }
  });
});
