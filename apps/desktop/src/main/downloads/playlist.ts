/** The most segments a media playlist the host fetches may hold. */
export const MAX_SEGMENTS = 100_000;

/**
 * The most characters the addresses of a media playlist may come to once resolved, all together: a short relative
 * address under a long address of its playlist resolves to a long one, and the host keeps them while it downloads.
 */
export const MAX_ADDRESSES_LENGTH = 32 * 2 ** 20;

/** The longest address the host fetches for a playlist, as for a stream of a download request. */
const MAX_URL_LENGTH = 8192;

/** The tags only a master playlist holds, which lists variants rather than segments. */
const MASTER_TAGS = ['#EXT-X-STREAM-INF', '#EXT-X-I-FRAME-STREAM-INF', '#EXT-X-MEDIA:'];

/** A part of a resource: `length` bytes from `offset`. */
export interface ByteRange {
  offset: number;
  length: number;
}

/**
 * A resource of a playlist to fetch, a segment or an initialisation segment: its address, resolved, the part of it, if
 * not all of it, and the AES-128 key it is encrypted with, if it is, with its IV.
 */
export interface PlaylistResource {
  url: string;
  range?: ByteRange;
  key?: { url: string; iv: Uint8Array };
}

/** A media playlist of HLS, as far as the host reads it: what to fetch, in order, and how long it plays. */
export interface MediaPlaylist {
  /** The initialisation segment every segment follows, for fMP4. */
  map?: PlaylistResource;
  segments: PlaylistResource[];
  /** How long it plays, in seconds: the durations of its segments added up. */
  duration: number;
}

/**
 * Why a playlist cannot be downloaded: it lists variants rather than segments (`master`); it has no end, as a live
 * stream has not (`live`); it is encrypted in a way the host does not decrypt (`encrypted`); it is not a media
 * playlist the host can read (`invalid`); or it holds more than the host takes (`too-large`).
 */
export type PlaylistProblem = 'master' | 'live' | 'encrypted' | 'invalid' | 'too-large';

/** The refusal of a playlist the host does not download. */
export class PlaylistError extends Error {
  constructor(
    readonly reason: PlaylistProblem,
    message: string
  ) {
    super(message);
  }
}

/**
 * Reads `text`, the HLS playlist at `url`, the address its request reached, for what the host fetches to download it.
 * It takes a media playlist that has ended, with segments in MPEG-TS, packed audio or fMP4, plain or encrypted with
 * AES-128 in the `identity` key format. Relative addresses are resolved against `url`. Throws a `PlaylistError` for
 * any other playlist: a master playlist, a live one, one encrypted otherwise, one with variables (`EXT-X-DEFINE`) or
 * gaps (`EXT-X-GAP`), one whose initialisation segment changes on the way, one with an address that is not `http:` or
 * `https:` or longer than 8192 characters, one of more than `MAX_SEGMENTS` segments, and one whose addresses come to
 * more than `MAX_ADDRESSES_LENGTH` characters once resolved.
 */
export function parsePlaylist(text: string, url: string): MediaPlaylist {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

  if (lines[0] !== '#EXTM3U') {
    throw new PlaylistError('invalid', `${url} is not an HLS playlist`);
  }

  if (lines.some((line) => MASTER_TAGS.some((tag) => line.startsWith(tag)))) {
    throw new PlaylistError(
      'master',
      `${url} is a master playlist, which lists variants to choose from; a download points at one of its media playlists`
    );
  }

  if (!lines.includes('#EXT-X-ENDLIST')) {
    throw new PlaylistError('live', `${url} has no #EXT-X-ENDLIST: it is a live stream, which is still being written`);
  }

  return readSegments(lines, url);
}

/** What reading the media playlist at `url` has gathered so far. */
interface Reading {
  url: string;
  segments: PlaylistResource[];
  map?: PlaylistResource;
  /** The media sequence number of the first segment. */
  sequence: number;
  duration: number;
  /** The key the segments from here on are encrypted with, and its IV, if it gives one. */
  key?: { url: string; iv?: Uint8Array };
  /** What the tags since the last segment tell of the next: its duration, and its byte range. */
  next: { duration?: number; range?: ByteRange; rangeFollows?: boolean };
  /** The characters of the addresses kept so far, resolved: each segment's, and each key's and initialisation segment's once. */
  addressesLength: number;
}

/** The segments of `lines`, the lines of the media playlist at `url`, which has ended. */
function readSegments(lines: readonly string[], url: string): MediaPlaylist {
  const reading: Reading = { url, segments: [], sequence: 0, duration: 0, next: {}, addressesLength: 0 };

  for (const line of lines.slice(1)) {
    if (line.startsWith('#')) {
      readTag(reading, line);
    } else {
      readSegment(reading, line);
    }
  }

  if (reading.segments.length === 0) {
    throw new PlaylistError('invalid', `${url} holds no segment`);
  }

  return { ...(reading.map && { map: reading.map }), segments: reading.segments, duration: reading.duration };
}

/** Takes the segment at `address`, with what the tags before it told of it. */
function readSegment(reading: Reading, address: string): void {
  const { url, segments, next } = reading;
  const key = nextKey(reading);

  if (next.duration === undefined) {
    throw new PlaylistError('invalid', `${url} has a segment with no #EXTINF before it`);
  }

  if (segments.length === MAX_SEGMENTS) {
    throw new PlaylistError('too-large', `${url} holds more than ${MAX_SEGMENTS} segments`);
  }

  const segmentUrl = keep(reading, resolve(address, url));

  if (next.rangeFollows && segments.at(-1)?.url !== segmentUrl) {
    throw new PlaylistError('invalid', `${url} continues the byte range of another resource than its segment's`);
  }

  segments.push({
    url: segmentUrl,
    ...(next.range && { range: next.range }),
    ...(key && { key }),
  });
  reading.duration += next.duration;
  reading.next = {};
}

/** Takes what the tag `line` tells, passing over the tags the host does not need. */
function readTag(reading: Reading, line: string): void {
  const { url, segments } = reading;
  const [tag, value = ''] = splitTag(line);

  if (tag === '#EXT-X-MEDIA-SEQUENCE') {
    reading.sequence = wholeNumber(value, tag, url);
  } else if (tag === '#EXTINF') {
    reading.next.duration = durationOf(value, url);
  } else if (tag === '#EXT-X-BYTERANGE') {
    reading.next.range = byteRange(value, segments.at(-1), url);
    reading.next.rangeFollows = !value.includes('@') && segments.length > 0;
  } else if (tag === '#EXT-X-KEY') {
    const key = keyOf(attributes(value), url);

    if (key) {
      keep(reading, key.url);
    }

    reading.key = key;
  } else if (tag === '#EXT-X-MAP') {
    const key = nextKey(reading);

    readMap(reading, { ...mapOf(attributes(value), url), ...(key && { key }) });
  } else if (tag === '#EXT-X-DEFINE') {
    throw new PlaylistError('invalid', `${url} defines variables (#EXT-X-DEFINE), which the host does not take`);
  } else if (tag === '#EXT-X-GAP') {
    throw new PlaylistError('invalid', `${url} has a gap (#EXT-X-GAP), which the host does not take`);
  }
}

/**
 * The key the resource read next is encrypted with, a segment or an initialisation segment, if the last `EXT-X-KEY`
 * before it names one: with the IV the tag gives, or the media sequence number of the next segment, as ffmpeg's HLS
 * demuxer gives an initialisation segment with no IV.
 */
function nextKey(reading: Reading): PlaylistResource['key'] {
  const { key, sequence, segments } = reading;

  return key && { url: key.url, iv: key.iv ?? sequenceIv(sequence + segments.length) };
}

/** Takes `map`, the initialisation segment of an `EXT-X-MAP` tag, if it is the first, before any segment, or one like it. */
function readMap(reading: Reading, map: PlaylistResource): void {
  const { url, segments } = reading;

  if (reading.map === undefined && segments.length === 0) {
    keep(reading, map.url);
    reading.map = map;
    return;
  }

  if (reading.map === undefined || reading.map.url !== map.url || !sameRange(reading.map.range, map.range)) {
    throw new PlaylistError('invalid', `${url} changes its initialisation segment on the way`);
  }
}

/**
 * `address`, a resolved address the reading keeps, counted towards the characters its addresses come to; refused as
 * `too-large` once they come to more than `MAX_ADDRESSES_LENGTH`.
 */
function keep(reading: Reading, address: string): string {
  reading.addressesLength += address.length;

  if (reading.addressesLength > MAX_ADDRESSES_LENGTH) {
    throw new PlaylistError(
      'too-large',
      `${reading.url} names addresses that come to more than 32 MiB once resolved against its own`
    );
  }

  return address;
}

/** The duration in seconds `value`, what follows `#EXTINF:`, tells before its comma. */
function durationOf(value: string, url: string): number {
  const seconds = value.split(',', 1)[0];
  const duration = seconds === '' ? Number.NaN : Number(seconds);

  if (!Number.isFinite(duration) || duration < 0) {
    throw new PlaylistError('invalid', `${url} has a segment of the duration ${value}`);
  }

  return duration;
}

/** The name of the tag of `line` and what follows its colon, if it has one. */
function splitTag(line: string): [string, string?] {
  const colon = line.indexOf(':');

  return colon === -1 ? [line] : [line.slice(0, colon), line.slice(colon + 1)];
}

/** The attributes of a tag, by name, the quotes of a quoted value taken off. */
function attributes(value: string): Map<string, string> {
  const found = new Map<string, string>();

  for (const [, name, raw] of value.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) {
    found.set(name, raw.startsWith('"') ? raw.slice(1, -1) : raw);
  }

  return found;
}

/** `address`, a URI of the playlist at `base`, resolved against it; refused unless `http:` or `https:` and short. */
function resolve(address: string, base: string): string {
  const resolved = URL.parse(address, base);

  if (resolved === null || (resolved.protocol !== 'http:' && resolved.protocol !== 'https:')) {
    throw new PlaylistError('invalid', `${base} names ${address}, which is not an http: or https: address`);
  }

  if (resolved.href.length > MAX_URL_LENGTH) {
    throw new PlaylistError('invalid', `${base} names an address longer than ${MAX_URL_LENGTH} characters`);
  }

  return resolved.href;
}

/**
 * The key `attributes` of an `EXT-X-KEY` tag name: none for `NONE`, the address of an AES-128 key, with its IV if it
 * gives one, in the `identity` key format; refused as `encrypted` for any other method or key format.
 */
function keyOf(attributes: Map<string, string>, url: string): { url: string; iv?: Uint8Array } | undefined {
  const method = attributes.get('METHOD');
  const format = attributes.get('KEYFORMAT') ?? 'identity';

  if (method === 'NONE') {
    return undefined;
  }

  if (method !== 'AES-128') {
    throw new PlaylistError(
      'encrypted',
      `${url} is encrypted with ${method ?? 'no method'}, which the host does not decrypt`
    );
  }

  if (format !== 'identity') {
    throw new PlaylistError('encrypted', `${url} keeps its keys in the format ${format}, which the host does not read`);
  }

  const address = attributes.get('URI');

  if (address === undefined) {
    throw new PlaylistError('invalid', `${url} has an AES-128 key with no URI`);
  }

  const iv = attributes.get('IV');

  return { url: resolve(address, url), ...(iv !== undefined && { iv: ivOf(iv, url) }) };
}

/** The initialisation segment `attributes` of an `EXT-X-MAP` tag name. */
function mapOf(attributes: Map<string, string>, url: string): PlaylistResource {
  const address = attributes.get('URI');
  const range = attributes.get('BYTERANGE');

  if (address === undefined) {
    throw new PlaylistError('invalid', `${url} has an initialisation segment with no URI`);
  }

  return { url: resolve(address, url), ...(range !== undefined && { range: byteRange(range, undefined, url) }) };
}

/**
 * The byte range `value` of an `EXT-X-BYTERANGE` or a `BYTERANGE` tells, `length[@offset]`. With no offset it follows
 * the range of `previous`, the segment before it, if there is one, and starts at 0 otherwise.
 */
function byteRange(value: string, previous: PlaylistResource | undefined, url: string): ByteRange {
  const [lengthText, offsetText] = value.split('@');
  const length = wholeNumber(lengthText, 'byte range', url);

  if (offsetText !== undefined) {
    return { offset: wholeNumber(offsetText, 'byte range', url), length };
  }

  if (previous === undefined) {
    return { offset: 0, length };
  }

  if (previous.range === undefined) {
    throw new PlaylistError('invalid', `${url} has a byte range with no offset after a segment that is no byte range`);
  }

  return { offset: previous.range.offset + previous.range.length, length };
}

/** Whether `a` and `b` are the same byte range, or both none. */
function sameRange(a: ByteRange | undefined, b: ByteRange | undefined): boolean {
  return a?.offset === b?.offset && a?.length === b?.length;
}

/** The whole number `text` writes, as `what` in the playlist at `url` must be. */
function wholeNumber(text: string, what: string, url: string): number {
  if (!/^\d{1,15}$/.test(text)) {
    throw new PlaylistError('invalid', `${url} has ${text} for a ${what}, which is no whole number`);
  }

  return Number(text);
}

/** The IV `text` writes in hexadecimal, `0x` first, as 16 bytes, padded with zeros in front. */
function ivOf(text: string, url: string): Uint8Array {
  const match = /^0[xX]([0-9a-fA-F]{1,32})$/.exec(text);

  if (!match) {
    throw new PlaylistError('invalid', `${url} has the IV ${text}, which is not 128 bits in hexadecimal`);
  }

  return Uint8Array.from(Buffer.from(match[1].padStart(32, '0'), 'hex'));
}

/** The IV of a segment whose key gives none: its media sequence number, as 16 bytes in big-endian order. */
function sequenceIv(sequence: number): Uint8Array {
  const iv = new Uint8Array(16);

  new DataView(iv.buffer).setBigUint64(8, BigInt(sequence));

  return iv;
}
