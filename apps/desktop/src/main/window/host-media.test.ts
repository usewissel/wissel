import { describe, expect, it, vi } from 'vitest';

import {
  downloadThumbnailUrl,
  MEDIA_ORIGIN,
  pickerThumbnailUrl,
  pluginIconUrl,
  reviewIconUrl,
} from '../../shared/ipc/media';

import { MEDIA_CONTENT_SECURITY_POLICY } from './content-security-policy';
import { serveMedia } from './host-media';
import type { HostImage, HostMedia } from './host-media';
import { HOST_SCHEME } from './host-protocol';

const icon: HostImage = { bytes: new Uint8Array([137, 80, 78, 71]), type: 'image/png' };
const vector: HostImage = { bytes: new TextEncoder().encode('<svg/>'), type: 'image/svg+xml' };
const thumbnail: HostImage = { bytes: new Uint8Array([0xff, 0xd8, 0xff]), type: 'image/jpeg' };
const download: HostImage = { bytes: new TextEncoder().encode('RIFF'), type: 'image/webp' };

const PICKER = '5f0c2a9e-7d1b-4c3a-9e8f-0a1b2c3d4e5f';

function fakeMedia() {
  return {
    icon: vi.fn((id: string) => Promise.resolve(id === 'example.archive' ? icon : undefined)),
    reviewIcon: vi.fn((token: string) => Promise.resolve(token === 'b7e1c0de' ? vector : undefined)),
    thumbnail: vi.fn((token: string, index: number) =>
      Promise.resolve(token === PICKER && index === 2 ? thumbnail : undefined)
    ),
    downloadThumbnail: vi.fn((id: number) => Promise.resolve(id === 12 ? download : undefined)),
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

  it('serves the thumbnail of an option of an open picker by its token and index', async () => {
    const media = fakeMedia();
    const response = await serveMedia(media, pickerThumbnailUrl(PICKER, 2));

    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(thumbnail.bytes);
    expect(media.thumbnail).toHaveBeenCalledWith(PICKER, 2);
  });

  it('serves the thumbnail of a download item by its id', async () => {
    const media = fakeMedia();
    const response = await serveMedia(media, downloadThumbnailUrl(12));

    expect(response.headers.get('content-type')).toBe('image/webp');
    expect(await response.text()).toBe('RIFF');
    expect(media.downloadThumbnail).toHaveBeenCalledWith(12);
  });

  it.each([
    ['an image', pluginIconUrl('example.archive', 1), 200],
    ['a thumbnail', pickerThumbnailUrl(PICKER, 2), 200],
    ['an address it does not find', pickerThumbnailUrl(PICKER, 1), 404],
  ])('answers %s with nosniff and the Content Security Policy of the media', async (_case, url, status) => {
    const response = await serveMedia(fakeMedia(), url);

    expect(response.status).toBe(status);
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBe(MEDIA_CONTENT_SECURITY_POLICY);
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
    ['an option without a thumbnail to show', pickerThumbnailUrl(PICKER, 1)],
    ['a picker not open', pickerThumbnailUrl('0ff1ce', 2)],
    ['a picker without an option', `${MEDIA_ORIGIN}/pickers/${PICKER}`],
    ['a picker without a token', `${MEDIA_ORIGIN}/pickers//2`],
    ['a path below a thumbnail', `${MEDIA_ORIGIN}/pickers/${PICKER}/2/more`],
    ['an index with a leading zero', `${MEDIA_ORIGIN}/pickers/${PICKER}/02`],
    ['an index that is no number', `${MEDIA_ORIGIN}/pickers/${PICKER}/two`],
    ['a negative index', `${MEDIA_ORIGIN}/pickers/${PICKER}/-2`],
    ['an icon of a picker', `${MEDIA_ORIGIN}/pickers/${PICKER}/icon`],
    ['a download item without a thumbnail to show', downloadThumbnailUrl(13)],
    ['a download item without its number', `${MEDIA_ORIGIN}/downloads//thumbnail`],
    ['a download item numbered 0', downloadThumbnailUrl(0)],
    ['a download item numbered with a leading zero', `${MEDIA_ORIGIN}/downloads/012/thumbnail`],
    ['a download item numbered with no number', `${MEDIA_ORIGIN}/downloads/twelve/thumbnail`],
    ['an image of a download item other than its thumbnail', `${MEDIA_ORIGIN}/downloads/12/icon`],
    ['a path below the thumbnail of a download item', `${MEDIA_ORIGIN}/downloads/12/thumbnail/more`],
  ])('does not find %s', async (_case, url) => {
    expect((await serveMedia(fakeMedia(), url)).status).toBe(404);
  });

  it('is reached at the origin of the media host, on the host protocol', () => {
    expect(MEDIA_ORIGIN).toBe(`${HOST_SCHEME}://media`);
  });
});
