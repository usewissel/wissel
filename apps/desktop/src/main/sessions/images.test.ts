import { describe, expect, it } from 'vitest';

import { coverImage, imageInfo, siteImage } from './images';

type Part = number | string | readonly number[];

/** The bytes of `parts` one after another: a byte, the characters of a text, or bytes. */
function bytesOf(...parts: Part[]): Uint8Array {
  return new Uint8Array(
    parts.flatMap((part) => {
      if (typeof part === 'number') {
        return [part];
      }

      return typeof part === 'string' ? [...part].map((character) => character.charCodeAt(0)) : [...part];
    })
  );
}

function be16(value: number): number[] {
  return [value >> 8, value & 0xff];
}

function be32(value: number): number[] {
  return [...be16(Math.floor(value / 2 ** 16)), ...be16(value & 0xffff)];
}

function le16(value: number): number[] {
  return [value & 0xff, value >> 8];
}

function le24(value: number): number[] {
  return [...le16(value & 0xffff), value >> 16];
}

function zeros(length: number): number[] {
  return Array.from({ length }, () => 0);
}

function png(width: number, height: number): Uint8Array {
  return bytesOf(
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    be32(13),
    'IHDR',
    be32(width),
    be32(height),
    [8, 6, 0, 0, 0]
  );
}

/** A JPEG segment with `marker` and a payload of `length` bytes. */
function segment(marker: number, length: number): number[] {
  return [0xff, marker, ...be16(length + 2), ...zeros(length)];
}

/** A JPEG's frame header (`SOFn` with `marker`) of an image `width` by `height`, with three components. */
function frame(width: number, height: number, marker = 0xc0): number[] {
  return [0xff, marker, ...be16(17), 8, ...be16(height), ...be16(width), 3, ...zeros(9)];
}

function jpeg(...segments: number[][]): Uint8Array {
  return bytesOf([0xff, 0xd8], ...segments, segment(0xda, 10));
}

/** A GIF with a logical screen `width` by `height` and a frame at each of `frames`: left, top, width and height. */
function gif(width: number, height: number, frames: [number, number, number, number][], localColors = false) {
  return bytesOf(
    'GIF89a',
    le16(width),
    le16(height),
    [0x80, 0, 0],
    zeros(6),
    [0x21, 0xf9, 4, 0, 0, 0, 0, 0],
    ...frames.map(([left, top, frameWidth, frameHeight]) => [
      0x2c,
      ...le16(left),
      ...le16(top),
      ...le16(frameWidth),
      ...le16(frameHeight),
      localColors ? 0x81 : 0,
      ...(localColors ? zeros(12) : []),
      2,
      2,
      0x4c,
      0x01,
      0,
    ]),
    0x3b
  );
}

function webp(chunk: string, data: number[]): Uint8Array {
  return bytesOf('RIFF', le16(data.length + 12), [0, 0], 'WEBP', chunk, le16(data.length), [0, 0], data);
}

describe('imageInfo', () => {
  it("reads a PNG's size from its IHDR", () => {
    expect(imageInfo(png(640, 360))).toEqual({ type: 'image/png', width: 640, height: 360 });
    expect(imageInfo(png(30_000, 30_000))).toEqual({ type: 'image/png', width: 30_000, height: 30_000 });
  });

  it("reads a JPEG's size from its first frame header, past the segments before it and fill bytes", () => {
    const segments = [segment(0xe0, 14), segment(0xe1, 300), segment(0xdb, 65), segment(0xc4, 30)];

    expect(imageInfo(jpeg(...segments, frame(1280, 720)))).toEqual({ type: 'image/jpeg', width: 1280, height: 720 });
    expect(imageInfo(jpeg([0xff, 0xff, ...segment(0xe0, 14).slice(1)], frame(1280, 720, 0xc2)))).toEqual({
      type: 'image/jpeg',
      width: 1280,
      height: 720,
    });
  });

  it('reads no size from a JPEG whose scan comes before any frame header, or whose segments break off', () => {
    expect(imageInfo(jpeg(segment(0xe0, 14)))).toBeUndefined();
    expect(imageInfo(bytesOf([0xff, 0xd8], segment(0xe0, 14), [0xff, 0xc0, 0, 17, 8]))).toBeUndefined();
    expect(imageInfo(bytesOf([0xff, 0xd8], segment(0xe0, 14), [0x12, 0x34], frame(1280, 720)))).toBeUndefined();
  });

  it("reads a GIF's size from its logical screen, widened to hold every frame", () => {
    expect(imageInfo(gif(320, 240, [[0, 0, 320, 240]]))).toEqual({ type: 'image/gif', width: 320, height: 240 });
    expect(imageInfo(gif(16, 16, [[0, 0, 10_000, 8]]))).toEqual({ type: 'image/gif', width: 10_000, height: 16 });
    expect(
      imageInfo(
        gif(
          320,
          240,
          [
            [0, 0, 320, 240],
            [4000, 3000, 10, 10],
          ],
          true
        )
      )
    ).toEqual({ type: 'image/gif', width: 4010, height: 3010 });
  });

  it('reads no size from a GIF with a block it does not know', () => {
    const bytes = gif(320, 240, [[0, 0, 320, 240]]);

    bytes[bytes.length - 1] = 0x99;

    expect(imageInfo(bytes)).toBeUndefined();
  });

  it("reads a WebP's size from its VP8, VP8L or VP8X chunk", () => {
    const lossy = webp('VP8 ', [0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, ...le16(640), ...le16(360)]);
    const bits = 639 + 359 * 2 ** 14;
    const lossless = webp('VP8L', [0x2f, bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, bits >> 24]);
    const extended = webp('VP8X', [0x10, 0, 0, 0, ...le24(4999), ...le24(2999)]);

    expect(imageInfo(lossy)).toEqual({ type: 'image/webp', width: 640, height: 360 });
    expect(imageInfo(lossless)).toEqual({ type: 'image/webp', width: 640, height: 360 });
    expect(imageInfo(extended)).toEqual({ type: 'image/webp', width: 5000, height: 3000 });
  });

  it.each([
    ['an SVG', bytesOf('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>')],
    ['an HTML page', bytesOf('<!doctype html><title>Not an image</title>')],
    ['a BMP', bytesOf('BM', zeros(60))],
    ['an AVIF', bytesOf([0, 0, 0, 0x1c], 'ftypavif', zeros(40))],
    ['a WAV', bytesOf('RIFF', zeros(4), 'WAVEfmt ', zeros(30))],
    ['nothing', bytesOf()],
    ['a PNG cut short', bytesOf([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], be32(13), 'IHDR', [0, 0])],
    ['a WebP with a chunk it does not know', webp('ALPH', zeros(20))],
  ])('takes %s for no image', (_kind, bytes) => {
    expect(imageInfo(bytes)).toBeUndefined();
  });
});

describe('siteImage', () => {
  it('takes an image of at most 2048 pixels a side, with the type its bytes tell', () => {
    const bytes = png(2048, 2048);

    expect(siteImage(bytes)).toEqual({ bytes, type: 'image/png' });
    expect(siteImage(jpeg(frame(1365, 2048)))?.type).toBe('image/jpeg');
  });

  it('refuses an image wider or higher than 2048 pixels, a GIF whose frame reaches past them included', () => {
    expect(siteImage(png(2049, 100))).toBeUndefined();
    expect(siteImage(png(100, 2049))).toBeUndefined();
    expect(siteImage(png(30_000, 30_000))).toBeUndefined();
    expect(siteImage(gif(16, 16, [[2040, 0, 16, 16]]))).toBeUndefined();
  });

  it('refuses an image with a side of no pixels, and what is no image', () => {
    expect(siteImage(png(0, 100))).toBeUndefined();
    expect(siteImage(jpeg(frame(100, 0)))).toBeUndefined();
    expect(siteImage(bytesOf('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeUndefined();
  });
});

describe('coverImage', () => {
  it('takes a JPEG or a PNG of at most 8192 pixels a side, with its type and size', () => {
    const bytes = png(8192, 8192);

    expect(coverImage(bytes)).toEqual({ kind: 'image', bytes, type: 'image/png', width: 8192, height: 8192 });
    expect(coverImage(jpeg(frame(3000, 2000)))).toMatchObject({
      kind: 'image',
      type: 'image/jpeg',
      width: 3000,
      height: 2000,
    });
  });

  it('refuses a JPEG or a PNG wider or higher than 8192 pixels as too large', () => {
    expect(coverImage(png(8193, 100))).toEqual({ kind: 'too-large' });
    expect(coverImage(jpeg(frame(100, 8193)))).toEqual({ kind: 'too-large' });
  });

  it('refuses a GIF, a WebP, an image with a side of no pixels and what is no image by its type', () => {
    expect(coverImage(gif(320, 240, [[0, 0, 320, 240]]))).toEqual({ kind: 'type' });
    expect(coverImage(webp('VP8X', [0, 0, 0, 0, ...le24(299), ...le24(199)]))).toEqual({ kind: 'type' });
    expect(coverImage(png(0, 100))).toEqual({ kind: 'type' });
    expect(coverImage(jpeg(segment(0xe0, 14)))).toEqual({ kind: 'type' });
    expect(coverImage(bytesOf('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toEqual({ kind: 'type' });
  });
});
