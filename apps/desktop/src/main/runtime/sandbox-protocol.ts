import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import type { CustomScheme } from 'electron';

import type { PluginFiles } from '../plugins';

export const SANDBOX_SCHEME = 'wissel-plugin';

/** The sandbox protocol's scheme with its privileges, for `protocol.registerSchemesAsPrivileged`. */
export const sandboxScheme: CustomScheme = {
  scheme: SANDBOX_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true },
};

/** The Content Security Policy of everything a plugin's origin serves (ADR-0021). */
export const SANDBOX_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  'sandbox allow-scripts allow-same-origin',
].join('; ');

/**
 * The path of the loader's script, which no file of a plugin can have, since no segment of a plugin's paths starts
 * with a dot.
 */
const LOADER_PATH = '/.wissel/loader.js';

const LOADER_PAGE = `<!doctype html><html><head><meta charset="utf-8"><script type="module" src="${LOADER_PATH}"></script></head><body></body></html>`;

const CONTENT_TYPES: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
};

/** What the sandbox protocol serves in the sandbox of one plugin. */
export interface SandboxSite {
  /** The plugin's id, the host of the one origin served. */
  id: string;
  /** The plugin's files while it may run, or `undefined` once it may not. */
  files: PluginFiles | undefined;
  /** The absolute path of the loader's script on the disk. */
  loader: string;
}

/**
 * Answers a request of the sandbox protocol for `url` in the sandbox of `site`: the loader's page at `/`, the loader's
 * script at its own path, and any other path, once decoded, from the plugin's files, which refuse a path that leads
 * outside them. Every answer carries the Content Security Policy of a plugin's origin, and a content type by the file's
 * extension that the browser takes as it is. A request for another host, for a path the files refuse, and any request
 * once the plugin may not run, is answered with 404.
 */
export async function serveSandbox(site: SandboxSite, url: string): Promise<Response> {
  const { host, pathname } = new URL(url);

  if (host !== site.id || site.files === undefined) {
    return notFound();
  }

  if (pathname === '/') {
    return answer(LOADER_PAGE, 'text/html');
  }

  if (pathname === LOADER_PATH) {
    return answer(await readFile(site.loader), CONTENT_TYPES['.js']);
  }

  const path = decodedPath(pathname);

  if (path === undefined) {
    return notFound();
  }

  const read = await site.files.read(path);

  if (!read.ok) {
    return notFound();
  }

  return answer(read.bytes, CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream');
}

/** The path inside the plugin's files that `pathname` names, or `undefined` if it does not decode. */
function decodedPath(pathname: string): string | undefined {
  try {
    return decodeURIComponent(pathname.slice(1));
  } catch {
    return undefined;
  }
}

function answer(body: string | Uint8Array, type: string): Response {
  return new Response(body, {
    headers: {
      'content-type': type,
      'content-security-policy': SANDBOX_CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
    },
  });
}

function notFound(): Response {
  return new Response(null, { status: 404 });
}
