import { MEDIA_CONTENT_SECURITY_POLICY } from './content-security-policy';

/** An image the host holds: its bytes and their content type. */
export interface HostImage {
  bytes: Uint8Array;
  type: string;
}

/** Where the media host finds the images it serves. */
export interface HostMedia {
  /** The icon of the installed plugin `id`, if the plugin has one to show. */
  icon(id: string): Promise<HostImage | undefined>;
  /** The icon of the plugin held for review under `token`, if one is held under it. */
  reviewIcon(token: string): Promise<HostImage | undefined>;
  /** The thumbnail of the option at `index` of the open picker `token`, if it has one that can be had. */
  thumbnail(token: string, index: number): Promise<HostImage | undefined>;
  /** The thumbnail kept for the download item `id`, if it has one. */
  downloadThumbnail(id: number): Promise<HostImage | undefined>;
}

/** The index of an option in the address of its thumbnail: a number written as it is, with no leading zero. */
const OPTION_INDEX = /^(?:0|[1-9]\d*)$/;

/** The number of a download item in the address of its thumbnail: above zero, with no leading zero. */
const ITEM_ID = /^[1-9]\d*$/;

/**
 * Answers a request of the host protocol's media host for `url` with the image it names: `/plugins/<id>/icon` for the
 * icon of an installed plugin, `/reviews/<token>/icon` for the icon of the plugin held for review,
 * `/pickers/<token>/<index>` for the thumbnail of an option of an open picker, `/downloads/<id>/thumbnail` for the
 * thumbnail of a download item. An address names an image only by an id, a token and an index, never by a path on the
 * disk or an address of a site. Any other address, and an image that
 * `media` does not have, is answered with 404. Every answer carries `nosniff` and the media's Content Security Policy.
 */
export async function serveMedia(media: HostMedia, url: string): Promise<Response> {
  const image = await imageAt(media, new URL(url).pathname.split('/').slice(1));
  const headers = {
    'x-content-type-options': 'nosniff',
    'content-security-policy': MEDIA_CONTENT_SECURITY_POLICY,
  };

  return image
    ? new Response(image.bytes, { headers: { ...headers, 'content-type': image.type } })
    : new Response(null, { status: 404, headers });
}

function imageAt(media: HostMedia, segments: readonly string[]): Promise<HostImage | undefined> {
  const [kind, key, name, ...rest] = segments;

  if (!key || name === undefined || rest.length > 0) {
    return Promise.resolve(undefined);
  }

  if (kind === 'plugins' && name === 'icon') {
    return media.icon(key);
  }

  if (kind === 'reviews' && name === 'icon') {
    return media.reviewIcon(key);
  }

  if (kind === 'pickers' && OPTION_INDEX.test(name)) {
    return media.thumbnail(key, Number(name));
  }

  if (kind === 'downloads' && ITEM_ID.test(key) && name === 'thumbnail') {
    return media.downloadThumbnail(Number(key));
  }

  return Promise.resolve(undefined);
}
