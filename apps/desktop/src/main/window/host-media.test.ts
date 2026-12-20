import { describe, expect, it, vi } from 'vitest';

import { MEDIA_ORIGIN, pluginIconUrl, reviewIconUrl } from '../../shared/ipc/media';

import { serveMedia } from './host-media';
import type { HostImage, HostMedia } from './host-media';
import { HOST_SCHEME } from './host-protocol';

const icon: HostImage = { bytes: new Uint8Array([137, 80, 78, 71]), type: 'image/png' };
const vector: HostImage = { bytes: new TextEncoder().encode('<svg/>'), type: 'image/svg+xml' };

function fakeMedia() {
  return {
    icon: vi.fn((id: string) => Promise.resolve(id === 'example.archive' ? icon : undefined)),
    reviewIcon: vi.fn((token: string) => Promise.resolve(token === 'b7e1c0de' ? vector : undefined)),
  } satisfies HostMedia;
}

describe('serveMedia', () => {
  it('serves the icon of an installed plugin by its id, whatever the revision', async () => {
    const media = fakeMedia();
    const response = await serveMedia(media, pluginIconUrl('example.archive', 3));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(icon.bytes);
    expect(media.icon).toHaveBeenCalledWith('example.archive');
  });

  it('serves the icon of the plugin held for review by its token', async () => {
    const response = await serveMedia(fakeMedia(), reviewIconUrl('b7e1c0de'));

    expect(response.headers.get('content-type')).toBe('image/svg+xml');
    expect(await response.text()).toBe('<svg/>');
  });

  it.each([
    ['a plugin without an icon to show', pluginIconUrl('example.other', 1)],
    ['a token no plugin is held under', reviewIconUrl('0ff1ce')],
    ['the root', `${MEDIA_ORIGIN}/`],
    ['a plugin without the image', `${MEDIA_ORIGIN}/plugins/example.archive`],
    ['an image other than an icon', `${MEDIA_ORIGIN}/plugins/example.archive/thumbnail`],
    ['a path below an icon', `${MEDIA_ORIGIN}/plugins/example.archive/icon/more`],
    ['a path without an id', `${MEDIA_ORIGIN}/plugins//icon`],
    ['a kind of image it does not serve', `${MEDIA_ORIGIN}/files/example.archive/icon`],
    ['a climb out of the media', `${MEDIA_ORIGIN}/plugins/..%2f..%2fsecret/icon`],
  ])('does not find %s', async (_case, url) => {
    expect((await serveMedia(fakeMedia(), url)).status).toBe(404);
  });

  it('is reached at the origin of the media host, on the host protocol', () => {
    expect(MEDIA_ORIGIN).toBe(`${HOST_SCHEME}://media`);
  });
});
