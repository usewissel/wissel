import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { HOST_CONTENT_SECURITY_POLICY } from './content-security-policy';
import { HOST_PAGE_URL, serveHostFile } from './host-protocol';

let folder: string;
let root: string;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wissel-host-protocol-'));
  root = join(folder, 'renderer');

  await mkdir(join(root, 'assets'), { recursive: true });
  await mkdir(join(folder, 'renderer-copy'));
  await writeFile(join(root, 'index.html'), '<!doctype html>');
  await writeFile(join(root, 'assets', 'index.js'), 'export {};');
  await writeFile(join(folder, 'secret.txt'), 'secret');
  await writeFile(join(folder, 'renderer-copy', 'index.js'), 'export {};');
});

afterAll(() => rm(folder, { recursive: true, force: true }));

describe('serveHostFile', () => {
  it('serves the page of the interface under its Content Security Policy', async () => {
    const response = await serveHostFile(root, HOST_PAGE_URL);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html');
    expect(response.headers.get('content-security-policy')).toBe(HOST_CONTENT_SECURITY_POLICY);
    expect(await response.text()).toBe('<!doctype html>');
  });

  it('serves a script of the interface as JavaScript', async () => {
    const response = await serveHostFile(root, 'wissel-host://app/assets/index.js');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/javascript');
  });

  it.each([
    ['another host', 'wissel-host://other/index.html'],
    ['a file that does not exist', 'wissel-host://app/missing.js'],
    ['a folder', 'wissel-host://app/assets'],
    ['the root itself', 'wissel-host://app/'],
    ['an encoded climb out of the root', 'wissel-host://app/..%2fsecret.txt'],
    ['an encoded dot segment', 'wissel-host://app/%2e%2e/secret.txt'],
    ['a sibling folder whose name starts like the root', 'wissel-host://app/..%2frenderer-copy%2findex.js'],
  ])('does not find %s', async (_case, url) => {
    expect((await serveHostFile(root, url)).status).toBe(404);
  });
});
