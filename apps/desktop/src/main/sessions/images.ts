import { MAX_COVER_SIDE } from '@wissel/sdk/schemas';

/** The most bytes an image from a site may hold for the host to show it. */
export const MAX_IMAGE_BYTES = 2 * 2 ** 20;

/** The most pixels a side of an image from a site may have for the host to show it. */
const MAX_IMAGE_SIDE = 2048;

/** The types of the images from sites the host shows. */
export type ImageType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';

/** An image from a site the host shows: its bytes, and their type as the bytes tell it. */
export interface SiteImage {
  bytes: Uint8Array;
  type: ImageType;
}

/**
 * The cover of a download as it came from a site: a JPEG or PNG image the host writes into the download, with its
 * size in pixels; or why it is none, the status the site answered with, bytes of another type or of no image, or a
 * body or a side larger than the host takes.
 */
export type SiteCover =
  | { kind: 'image'; bytes: Uint8Array; type: 'image/jpeg' | 'image/png'; width: number; height: number }
  | { kind: 'status'; status: number }
  | { kind: 'type' }
  | { kind: 'too-large' };

/** The type of an image and the size, in pixels, a decoder makes it. */
export interface ImageInfo {
  type: ImageType;
  width: number;
  height: number;
}

/** The markers of a JPEG that start a frame (`SOFn`), the size of its image among the first fields. */
const JPEG_FRAME_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/** The markers of a JPEG that stand alone, with no length after them. */
const JPEG_STANDALONE_MARKERS = new Set([0x01, 0xd0, 0xd1, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7]);

const JPEG_START_OF_SCAN = 0xda;

const JPEG_END_OF_IMAGE = 0xd9;

/**
 * `bytes` as an image the host shows from a site, if they are a PNG, JPEG, GIF or WebP image with no side larger than
 * 2048 pixels, as its header tells (`imageInfo`). Nothing else is shown, SVG included, whatever type the site gave.
 */
export function siteImage(bytes: Uint8Array): SiteImage | undefined {
  const info = imageInfo(bytes);

  if (!info || !fits(info.width) || !fits(info.height)) {
    return undefined;
  }

  return { bytes, type: info.type };
}

/**
 * `bytes` as the cover of a download, if they are a JPEG or a PNG image with no side larger than `MAX_COVER_SIDE`
 * pixels, as its header tells (`imageInfo`); `type` for any other image, one with a side of no pixels and what is no
 * image; `too-large` for a larger side.
 */
export function coverImage(bytes: Uint8Array): Exclude<SiteCover, { kind: 'status' }> {
  const info = imageInfo(bytes);

  if (!info || (info.type !== 'image/jpeg' && info.type !== 'image/png') || info.width === 0 || info.height === 0) {
    return { kind: 'type' };
  }

  if (info.width > MAX_COVER_SIDE || info.height > MAX_COVER_SIDE) {
    return { kind: 'too-large' };
  }

  return { kind: 'image', bytes, type: info.type, width: info.width, height: info.height };
}

/**
 * The type of the image in `bytes`, by the signature it starts with, and the size a decoder makes it, as its header
 * tells: a PNG's `IHDR`; a JPEG's first frame header before its first scan; the WebP's `VP8`, `VP8L` or, for an
 * extended one, `VP8X` canvas; a GIF's logical screen, widened to hold every frame, since a frame may reach past it
 * and a decoder may grow the image to hold one. `undefined` for anything else, and for a header cut short.
 */
export function imageInfo(bytes: Uint8Array): ImageInfo | undefined {
  if (matches(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return pngInfo(bytes);
  }

  if (matches(bytes, 0, [0xff, 0xd8, 0xff])) {
    return jpegInfo(bytes);
  }

  if (matchesText(bytes, 0, 'GIF87a') || matchesText(bytes, 0, 'GIF89a')) {
    return gifInfo(bytes);
  }

  if (matchesText(bytes, 0, 'RIFF') && matchesText(bytes, 8, 'WEBP')) {
    return webpInfo(bytes);
  }

  return undefined;
}

function fits(side: number): boolean {
  return side > 0 && side <= MAX_IMAGE_SIDE;
}

function pngInfo(bytes: Uint8Array): ImageInfo | undefined {
  if (!matchesText(bytes, 12, 'IHDR') || !has(bytes, 24)) {
    return undefined;
  }

  return { type: 'image/png', width: uint32(bytes, 16), height: uint32(bytes, 20) };
}

function jpegInfo(bytes: Uint8Array): ImageInfo | undefined {
  let offset = 2;

  while (has(bytes, offset + 1)) {
    if (byteAt(bytes, offset) !== 0xff) {
      return undefined;
    }

    while (has(bytes, offset + 1) && byteAt(bytes, offset) === 0xff) {
      offset += 1;
    }

    const marker = byteAt(bytes, offset);

    offset += 1;

    if (marker === JPEG_START_OF_SCAN || marker === JPEG_END_OF_IMAGE || !has(bytes, offset + 2)) {
      return undefined;
    }

    if (JPEG_STANDALONE_MARKERS.has(marker)) {
      continue;
    }

    if (JPEG_FRAME_MARKERS.has(marker)) {
      return has(bytes, offset + 7)
        ? { type: 'image/jpeg', width: uint16(bytes, offset + 5), height: uint16(bytes, offset + 3) }
        : undefined;
    }

    offset += uint16(bytes, offset);
  }

  return undefined;
}

function gifInfo(bytes: Uint8Array): ImageInfo | undefined {
  if (!has(bytes, 13)) {
    return undefined;
  }

  let width = uint16le(bytes, 6);
  let height = uint16le(bytes, 8);
  let offset = 13 + colorTableSize(byteAt(bytes, 10));

  while (has(bytes, offset + 1)) {
    const block = byteAt(bytes, offset);

    if (block === 0x3b) {
      break;
    }

    if (block === 0x21) {
      offset = afterSubBlocks(bytes, offset + 2);
    } else if (block === 0x2c) {
      if (!has(bytes, offset + 10)) {
        break;
      }

      width = Math.max(width, uint16le(bytes, offset + 1) + uint16le(bytes, offset + 5));
      height = Math.max(height, uint16le(bytes, offset + 3) + uint16le(bytes, offset + 7));
      offset = afterSubBlocks(bytes, offset + 11 + colorTableSize(byteAt(bytes, offset + 9)));
    } else {
      return undefined;
    }
  }

  return { type: 'image/gif', width, height };
}

/** The size in bytes of the color table a GIF's packed field `packed` declares, if it declares one. */
function colorTableSize(packed: number): number {
  return packed & 0x80 ? 3 * 2 ** ((packed & 0x07) + 1) : 0;
}

/** The offset after the chain of a GIF's data sub-blocks that starts at `offset`, its terminator included. */
function afterSubBlocks(bytes: Uint8Array, offset: number): number {
  let next = offset;

  while (has(bytes, next + 1) && byteAt(bytes, next) !== 0) {
    next += byteAt(bytes, next) + 1;
  }

  return next + 1;
}

function webpInfo(bytes: Uint8Array): ImageInfo | undefined {
  if (matchesText(bytes, 12, 'VP8 ') && matches(bytes, 23, [0x9d, 0x01, 0x2a]) && has(bytes, 30)) {
    return { type: 'image/webp', width: uint16le(bytes, 26) & 0x3fff, height: uint16le(bytes, 28) & 0x3fff };
  }

  if (matchesText(bytes, 12, 'VP8L') && byteAt(bytes, 20) === 0x2f && has(bytes, 25)) {
    const bits =
      byteAt(bytes, 21) | (byteAt(bytes, 22) << 8) | (byteAt(bytes, 23) << 16) | ((byteAt(bytes, 24) & 0x0f) << 24);

    return { type: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }

  if (matchesText(bytes, 12, 'VP8X') && has(bytes, 30)) {
    return { type: 'image/webp', width: uint24le(bytes, 24) + 1, height: uint24le(bytes, 27) + 1 };
  }

  return undefined;
}

/** Whether `bytes` reach `length`. */
function has(bytes: Uint8Array, length: number): boolean {
  return bytes.length >= length;
}

/** The byte at `offset` of `bytes`, or 0 past their end. */
function byteAt(bytes: Uint8Array, offset: number): number {
  return bytes[offset] ?? 0;
}

function matches(bytes: Uint8Array, offset: number, expected: readonly number[]): boolean {
  return has(bytes, offset + expected.length) && expected.every((value, index) => bytes[offset + index] === value);
}

function matchesText(bytes: Uint8Array, offset: number, text: string): boolean {
  return matches(
    bytes,
    offset,
    [...text].map((character) => character.charCodeAt(0))
  );
}

function uint16(bytes: Uint8Array, offset: number): number {
  return byteAt(bytes, offset) * 2 ** 8 + byteAt(bytes, offset + 1);
}

function uint32(bytes: Uint8Array, offset: number): number {
  return uint16(bytes, offset) * 2 ** 16 + uint16(bytes, offset + 2);
}

function uint16le(bytes: Uint8Array, offset: number): number {
  return byteAt(bytes, offset) + byteAt(bytes, offset + 1) * 2 ** 8;
}

function uint24le(bytes: Uint8Array, offset: number): number {
  return uint16le(bytes, offset) + byteAt(bytes, offset + 2) * 2 ** 16;
}
