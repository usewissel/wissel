import { definePlugin, isHostError } from '@wissel/sdk';
import type { Context, HttpRequest, HttpResponse } from '@wissel/sdk';

import { fileName, mediaType } from './response';

/** The media types of a web page, which the plugin does not save. */
const PAGE_TYPES = new Set(['text/html', 'application/xhtml+xml']);

/** The media type of a DASH manifest, a stream the host does not download yet. */
const DASH_TYPE = 'application/dash+xml';

/**
 * The statuses with which a site answers a `HEAD` it does not take: 405 and 501, and 403 from a store such as S3 or GCS,
 * which signs a link for one method, `GET`.
 */
const HEAD_REFUSED = new Set([403, 405, 501]);

/** The statuses with which a site answers that it has no file at a link. */
const NOT_FOUND = new Set([404, 410]);

/**
 * Downloads the file a link leads to straight, on any public site. It asks the site for the file's headers with `HEAD`,
 * refuses a web page, a DASH stream and a file the site does not have, and queues the link itself, which the host
 * follows again when the download's turn comes, under the name the headers or the address the link reached give. A
 * site that takes no `HEAD` has the file queued under a name from that address alone, and the download tells how the
 * site answers it.
 */
export default definePlugin({
  async handle(url, ctx) {
    const response = await request(ctx, { url, method: 'HEAD' });
    const { status } = response;
    const accepted = !HEAD_REFUSED.has(status);

    if (NOT_FOUND.has(status)) {
      throw new Error(ctx.text('errors.notFound', { status }));
    }

    if (accepted && (status < 200 || status > 299)) {
      throw new Error(ctx.text('errors.status', { status }));
    }

    const type = accepted ? mediaType(response.headers) : undefined;

    if (type !== undefined && PAGE_TYPES.has(type)) {
      throw new Error(ctx.text('errors.page'));
    }

    if (type === DASH_TYPE || new URL(response.url).pathname.toLowerCase().endsWith('.mpd')) {
      throw new Error(ctx.text('errors.dash'));
    }

    const name = fileName(response.url, accepted ? response.headers : {}, type);

    await ctx.downloads.enqueue({ streams: [{ url }], path: name, title: name });
  },
});

/**
 * Makes `httpRequest`; when the host refuses it, as it does an address outside the public internet, or it fails on the
 * way, throws an `Error` that tells the user so in the plugin's words, with the host's error as its cause.
 */
async function request(ctx: Context, httpRequest: HttpRequest): Promise<HttpResponse> {
  try {
    return await ctx.http.request(httpRequest);
  } catch (error) {
    if (isHostError(error) && error.code === 'forbidden') {
      throw new Error(ctx.text('errors.forbidden'), { cause: error });
    }

    if (isHostError(error) && error.code === 'network') {
      throw new Error(ctx.text('errors.network', { reason: error.message }), { cause: error });
    }

    throw error;
  }
}
