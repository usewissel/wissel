import { definePlugin, isHostError } from '@wissel/sdk';
import type { Context, HttpRequest, HttpResponse } from '@wissel/sdk';

import { readPlaylist } from './playlist';
import { fileName, mediaType, streamFileName } from './response';
import { variantOptions } from './variants';

/** The media types of a web page, which the plugin does not save. */
const PAGE_TYPES = new Set(['text/html', 'application/xhtml+xml']);

/** The media type of a DASH manifest, a stream the host does not download yet. */
const DASH_TYPE = 'application/dash+xml';

/** The media types of an HLS playlist, and of an M3U list of files, which sites send under the same types. */
const PLAYLIST_TYPES = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
]);

/**
 * The statuses with which a site answers a `HEAD` it does not take: 405 and 501, and 403 from a store such as S3 or GCS,
 * which signs a link for one method, `GET`.
 */
const HEAD_REFUSED = new Set([403, 405, 501]);

/** The statuses with which a site answers that it has no file at a link. */
const NOT_FOUND = new Set([404, 410]);

/**
 * Downloads the file, or the HLS stream, a link leads to straight, on any public site. It asks the site for the file's
 * headers with `HEAD`, refuses a web page, a DASH stream and a file the site does not have, and queues the link itself,
 * which the host follows again when the download's turn comes, under the name the headers or the address the link
 * reached give. A site that takes no `HEAD` has the file queued under a name from that address alone, and the download
 * tells how the site answers it. An HLS playlist, by its media type or its extension, is read: a media playlist is
 * queued as one stream, and a master playlist offers its variants in the picker; a plain M3U list is a file like any.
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

    if (isPlaylist(type, response.url) && (await queueStream(url, ctx))) {
      return;
    }

    const name = fileName(response.url, accepted ? response.headers : {}, type);

    await ctx.downloads.enqueue({ streams: [{ url }], path: name, title: name });
  },
});

/** Whether the response of `url` is a playlist, by its media type `type` or by the extension of `url`. */
function isPlaylist(type: string | undefined, url: string): boolean {
  return (type !== undefined && PLAYLIST_TYPES.has(type)) || new URL(url).pathname.toLowerCase().endsWith('.m3u8');
}

/**
 * Reads the playlist at `url` and queues the stream it is of: a media playlist that has ended as one HLS stream, in an
 * MP4 file, or an M4A one for packed audio; of a master playlist, the variant the user chooses in the picker, asked
 * under `quality`, nothing if the picker is closed. Refuses what is no playlist, a live stream, a master playlist with
 * variables and one that offers no variant. Resolves `false`, queuing nothing, for a plain M3U list of files.
 */
async function queueStream(url: string, ctx: Context): Promise<boolean> {
  const response = await request(ctx, { url });

  if (response.status < 200 || response.status > 299) {
    throw new Error(ctx.text('errors.status', { status: response.status }));
  }

  const playlist = readPlaylist(response.text(), response.url);

  if (playlist === undefined) {
    throw new Error(ctx.text('errors.notPlaylist'));
  }

  if (playlist.kind === 'list') {
    return false;
  }

  if (playlist.kind === 'media') {
    if (!playlist.ended) {
      throw new Error(ctx.text('errors.live'));
    }

    const name = streamFileName(response.url, playlist.audioOnly ? '.m4a' : '.mp4');

    await ctx.downloads.enqueue({ streams: [{ url, kind: 'hls' }], path: name, title: name });

    return true;
  }

  if (playlist.variables) {
    throw new Error(ctx.text('errors.variables'));
  }

  const options = variantOptions(playlist.variants, playlist.audio, ctx);

  if (options.length === 0) {
    throw new Error(ctx.text('errors.noStreams'));
  }

  const choice = await ctx.ui.choose({ title: ctx.text('variants.title'), options, rememberAs: 'quality' });

  if (choice) {
    const name = streamFileName(response.url, choice.container);

    await ctx.downloads.enqueue({ streams: choice.streams, path: name, title: name });
  }

  return true;
}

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
