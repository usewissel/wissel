import { safeFileName } from '@wissel/sdk';

/** The extension a file of each media type is saved with, when its name has none. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  'application/epub+zip': '.epub',
  'application/gzip': '.gz',
  'application/json': '.json',
  'application/pdf': '.pdf',
  'application/x-7z-compressed': '.7z',
  'application/x-gzip': '.gz',
  'application/x-tar': '.tar',
  'application/xml': '.xml',
  'application/zip': '.zip',
  'audio/aac': '.aac',
  'audio/flac': '.flac',
  'audio/mp4': '.m4a',
  'audio/mpeg': '.mp3',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'image/avif': '.avif',
  'image/gif': '.gif',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/svg+xml': '.svg',
  'image/webp': '.webp',
  'text/csv': '.csv',
  'text/plain': '.txt',
  'text/xml': '.xml',
  'video/mp2t': '.ts',
  'video/mp4': '.mp4',
  'video/mpeg': '.mpg',
  'video/ogg': '.ogv',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'video/x-msvideo': '.avi',
};

/** The extensions of the scripts that serve files on a site: a name ending with one names the script, not the file. */
const SCRIPT_EXTENSIONS = new Set(['.asp', '.aspx', '.cgi', '.jsp', '.php']);

/** The names a playlist's file commonly has, whatever stream it is of, so that they name no stream. */
const GENERIC_NAMES = new Set(['chunklist', 'index', 'main', 'manifest', 'master', 'playlist', 'prog_index']);

/** The headers of a response, as `ctx.http` gives them: names in lower case. */
type Headers = Readonly<Record<string, string>>;

/** The media type a response's `Content-Type` names, without its parameters, in lower case; `undefined` with none. */
export function mediaType(headers: Headers): string | undefined {
  const type = headers['content-type']?.split(';')[0].trim().toLowerCase();

  return type === '' ? undefined : type;
}

/**
 * The name to save the file at `url` under: the one `headers` give in `Content-Disposition`, its `filename*` before its
 * `filename`, or else the last segment of the path of `url`, decoded, or else the host name of `url`. A name with no
 * extension, or with a script's, takes the extension of `type`, the file's media type, if the plugin knows it. The name
 * is made one every desktop system takes, as `safeFileName` makes it.
 */
export function fileName(url: string, headers: Headers, type: string | undefined): string {
  const { hostname, pathname } = new URL(url);
  const given = dispositionName(headers['content-disposition']) ?? lastSegment(pathname);
  const [stem, extension] = given === undefined ? [hostname, ''] : splitExtension(given);
  const typed = type === undefined ? undefined : EXTENSIONS[type];

  if (typed !== undefined && (extension === '' || SCRIPT_EXTENSIONS.has(extension.toLowerCase()))) {
    return safeFileName(stem, typed);
  }

  return safeFileName(stem, extension);
}

/**
 * The name to save the stream whose playlist is at `url` under, in the container `container`: the stem of the last
 * segment of the path of `url`, decoded, or, where that is a name playlists commonly have, such as `index` or `master`,
 * the nearest folder above it of another name, or else the host name of `url`; made safe with `safeFileName`.
 */
export function streamFileName(url: string, container: string): string {
  const { hostname, pathname } = new URL(url);
  const segments = pathname
    .split('/')
    .filter((segment) => segment !== '')
    .map(decoded);
  const stems = segments.map((segment, index) =>
    index === segments.length - 1 ? splitExtension(segment)[0] : segment
  );
  const stem = stems.reverse().find((candidate) => !GENERIC_NAMES.has(candidate.toLowerCase())) ?? hostname;

  return safeFileName(stem, container);
}

/** `name` split into its stem and its extension, a dot and up to eight letters or digits after the stem; `''` if none. */
function splitExtension(name: string): [string, string] {
  const dot = name.lastIndexOf('.');

  return dot > 0 && /^\.[A-Za-z0-9]{1,8}$/.test(name.slice(dot)) ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/**
 * The file name `disposition`, a `Content-Disposition` header, gives: its `filename*`, in UTF-8 or ISO-8859-1, before
 * its `filename`, quoted or not; of a name that holds a path, its last segment.
 */
function dispositionName(disposition: string | undefined): string | undefined {
  if (disposition === undefined) {
    return undefined;
  }

  const extended = /(?:^|;)\s*filename\*\s*=\s*([^;]*)/i.exec(disposition)?.[1].trim();
  const plain = /(?:^|;)\s*filename\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*)/i.exec(disposition)?.[1].trim();
  const name = (extended && extendedValue(extended)) || (plain && plainValue(plain));

  return name ? name.split(/[/\\]/).at(-1) || undefined : undefined;
}

/** The text of `value`, a `filename*` written as RFC 8187 has it, `charset'language'percent-encoded`, if it reads. */
function extendedValue(value: string): string | undefined {
  const [, charset = '', encoded = ''] = /^([^']*)'[^']*'(.*)$/.exec(value) ?? [];

  if (/^utf-8$/i.test(charset)) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return undefined;
    }
  }

  if (/^iso-8859-1$/i.test(charset)) {
    return encoded.replace(/%([0-9a-f]{2})/gi, (_escape, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }

  return undefined;
}

/** The text of `value`, a `filename` as a quoted string, its escapes undone, or as a token. */
function plainValue(value: string): string {
  return value.startsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, '$1') : value;
}

/** The last segment of `pathname`, decoded if it decodes; `undefined` if the path ends with a slash. */
function lastSegment(pathname: string): string | undefined {
  const segment = pathname.slice(pathname.lastIndexOf('/') + 1);

  return segment === '' ? undefined : decoded(segment);
}

/** `segment`, a segment of a path, decoded if it decodes, and as it is otherwise. */
function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
