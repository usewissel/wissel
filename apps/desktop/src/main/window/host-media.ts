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
}

/**
 * Answers a request of the host protocol's media host for `url` with the image it names: `/plugins/<id>/icon` for the
 * icon of an installed plugin, `/reviews/<token>/icon` for the icon of the plugin held for review. An address names
 * an image only by an id or a token, never by a path on the disk. Any other address, and an image that `media` does
 * not have, is answered with 404.
 */
export async function serveMedia(media: HostMedia, url: string): Promise<Response> {
  const image = await imageAt(media, new URL(url).pathname.split('/').slice(1));

  return image
    ? new Response(image.bytes, { headers: { 'content-type': image.type } })
    : new Response(null, { status: 404 });
}

function imageAt(media: HostMedia, segments: readonly string[]): Promise<HostImage | undefined> {
  const [kind, key, name, ...rest] = segments;

  if (!key || name !== 'icon' || rest.length > 0) {
    return Promise.resolve(undefined);
  }

  if (kind === 'plugins') {
    return media.icon(key);
  }

  if (kind === 'reviews') {
    return media.reviewIcon(key);
  }

  return Promise.resolve(undefined);
}
