/** A variant of a master playlist: the media playlist of one quality, with what its `EXT-X-STREAM-INF` tells of it. */
export interface Variant {
  url: string;
  /** Its `AVERAGE-BANDWIDTH`, or else its `BANDWIDTH`, in bits per second; 0 if it tells neither. */
  bandwidth: number;
  width?: number;
  height?: number;
  frameRate?: number;
  /** The codecs of its `CODECS`, video and audio. */
  codecs: string[];
  /** The `GROUP-ID` of the audio renditions it plays with, if it names one. */
  audio?: string;
}

/** An audio rendition of a master playlist that has a media playlist of its own, played with the variants of its group. */
export interface AudioRendition {
  group: string;
  url: string;
  default: boolean;
}

/**
 * What a playlist is: a master playlist, with its variants, its audio renditions and whether it defines variables; a
 * media playlist, with whether it has ended and whether its segments are packed audio alone; or a plain M3U list of
 * files, with no target duration, as a list of tracks is.
 */
export type Playlist =
  | { kind: 'master'; variants: Variant[]; audio: AudioRendition[]; variables: boolean }
  | { kind: 'media'; ended: boolean; audioOnly: boolean }
  | { kind: 'list' };

/**
 * What `text`, read at `url`, is, its addresses resolved against `url`, the address the playlist was read at after its
 * redirects; `undefined` if it is no M3U playlist at all. A variant or a rendition whose address is not `http:` or
 * `https:` is left out, and so are the renditions of anything but audio and the playlists of I-frames.
 */
export function readPlaylist(text: string, url: string): Playlist | undefined {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');

  if (lines[0] !== '#EXTM3U') {
    return undefined;
  }

  const variants: Variant[] = [];
  const audio: AudioRendition[] = [];
  const segments: string[] = [];
  let master = false;
  let variables = false;
  let targetDuration = false;
  let ended = false;
  let streamInf: Readonly<Record<string, string>> | undefined;

  for (const line of lines) {
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      master = true;
      streamInf = attributes(line);
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const rendition = audioRendition(attributes(line), url);

      if (rendition) {
        audio.push(rendition);
      }
    } else if (line.startsWith('#EXT-X-DEFINE:')) {
      variables = true;
    } else if (line.startsWith('#EXT-X-TARGETDURATION:')) {
      targetDuration = true;
    } else if (line === '#EXT-X-ENDLIST') {
      ended = true;
    } else if (!line.startsWith('#') && streamInf) {
      const found = variant(streamInf, line, url);

      if (found) {
        variants.push(found);
      }

      streamInf = undefined;
    } else if (!line.startsWith('#')) {
      segments.push(line);
    }
  }

  if (master) {
    return { kind: 'master', variants, audio, variables };
  }

  if (targetDuration) {
    return { kind: 'media', ended, audioOnly: segments.length > 0 && segments.every((uri) => isPackedAudio(uri, url)) };
  }

  return { kind: 'list' };
}

/** The attributes of the tag `line`, by name, the quotes of a quoted string taken off. */
function attributes(line: string): Readonly<Record<string, string>> {
  const list = line.slice(line.indexOf(':') + 1);
  const found: Record<string, string> = {};

  for (const [, name, value] of list.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) {
    found[name] = value.startsWith('"') ? value.slice(1, -1) : value;
  }

  return found;
}

function variant(streamInf: Readonly<Record<string, string>>, uri: string, base: string): Variant | undefined {
  const url = resolved(uri, base);

  if (url === undefined) {
    return undefined;
  }

  const [, width, height] = /^(\d+)x(\d+)$/.exec(streamInf.RESOLUTION ?? '') ?? [];
  const frameRate = Number(streamInf['FRAME-RATE']);

  return {
    url,
    bandwidth: Number(streamInf['AVERAGE-BANDWIDTH'] ?? streamInf.BANDWIDTH) || 0,
    ...(width !== undefined && { width: Number(width), height: Number(height) }),
    ...(frameRate > 0 && { frameRate }),
    codecs: (streamInf.CODECS ?? '')
      .split(',')
      .map((codec) => codec.trim())
      .filter((codec) => codec !== ''),
    ...(streamInf.AUDIO !== undefined && { audio: streamInf.AUDIO }),
  };
}

function audioRendition(media: Readonly<Record<string, string>>, base: string): AudioRendition | undefined {
  const url = media.URI === undefined ? undefined : resolved(media.URI, base);

  if (media.TYPE !== 'AUDIO' || media['GROUP-ID'] === undefined || url === undefined) {
    return undefined;
  }

  return { group: media['GROUP-ID'], url, default: media.DEFAULT === 'YES' };
}

/** `uri` resolved against `base`, if it is an `http:` or `https:` address. */
function resolved(uri: string, base: string): string | undefined {
  try {
    const url = new URL(uri, base);

    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the segment `uri`, of the playlist read at `base`, is packed audio, as an `.aac` file is. */
function isPackedAudio(uri: string, base: string): boolean {
  return resolved(uri, base)?.split(/[?#]/)[0].toLowerCase().endsWith('.aac') ?? false;
}
