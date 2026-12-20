import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import type { CustomScheme } from 'electron';

import { HOST_CONTENT_SECURITY_POLICY } from './content-security-policy';

export const HOST_SCHEME = 'wissel-host';

const HOST_NAME = 'app';

/** The address of the host interface in the packaged app. */
export const HOST_PAGE_URL = `${HOST_SCHEME}://${HOST_NAME}/index.html`;

/** The host protocol's scheme with its privileges, for `protocol.registerSchemesAsPrivileged`. */
export const hostScheme: CustomScheme = {
  scheme: HOST_SCHEME,
  privileges: { standard: true, secure: true, supportFetchAPI: true },
};

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
};

/**
 * Answers a request of the host protocol for `url` with a file of the built interface in `root`, an absolute path,
 * under the interface's Content Security Policy. A request for another host, for a path that lands outside `root`
 * once decoded, or for a file that does not exist is answered with 404.
 */
export async function serveHostFile(root: string, url: string): Promise<Response> {
  const { host, pathname } = new URL(url);

  if (host !== HOST_NAME) {
    return notFound();
  }

  const file = resolve(root, `.${decodeURIComponent(pathname)}`);

  if (!file.startsWith(root + sep)) {
    return notFound();
  }

  try {
    const body = await readFile(file);

    return new Response(body, {
      headers: {
        'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
        'content-security-policy': HOST_CONTENT_SECURITY_POLICY,
      },
    });
  } catch (error) {
    if (isMissing(error)) {
      return notFound();
    }

    throw error;
  }
}

function notFound(): Response {
  return new Response(null, { status: 404 });
}

function isMissing(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;

  return code === 'ENOENT' || code === 'ENOTDIR' || code === 'EISDIR';
}
