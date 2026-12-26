const MAX_SEGMENT_BYTES = 255;

/** The most bytes a whole path holds, so that it fits, with the folder it is relative to, in a path the system takes. */
const MAX_PATH_BYTES = 512;

const FORBIDDEN_CHARACTER = /[\p{Cc}\p{Bidi_Control}<>:"\\|?*]/u;
const WINDOWS_DEVICE_NAME = /^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/iu;

const encoder = new TextEncoder();

/**
 * Returns why `path` is not a safe relative path, or `undefined` if it is one. A safe path is relative to a folder,
 * such as a plugin's download folder or the root of its archive: segments joined by `/`, each one a file or folder
 * name that every desktop system takes as it is, with no way to climb out of the folder or to hide a file in it, and
 * at most 512 bytes in UTF-8 in all.
 */
export function relativePathProblem(path: string): string | undefined {
  if (path === '') {
    return 'The path is empty';
  }

  if (path.startsWith('/')) {
    return 'The path is absolute';
  }

  for (const segment of path.split('/')) {
    const problem = segmentProblem(segment);

    if (problem) {
      return problem;
    }
  }

  if (byteLength(path) > MAX_PATH_BYTES) {
    return `The path is longer than ${MAX_PATH_BYTES} bytes`;
  }

  return undefined;
}

/**
 * Makes a file name out of any text, such as a title from a site: characters a file name cannot hold are replaced,
 * dots and spaces are removed from both ends, and the name is shortened so that it still fits with `extension`
 * (such as `.mp4`) appended. The result is always a valid path segment, as long as `extension` is one.
 */
export function safeFileName(text: string, extension = ''): string {
  const tail = replaceForbiddenCharacters(extension);
  let name = trimEdges(truncate(trimEdges(replaceForbiddenCharacters(text)), MAX_SEGMENT_BYTES - byteLength(tail)));

  if (name === '') {
    name = '_';
  }

  if (WINDOWS_DEVICE_NAME.test(name + tail)) {
    name = `_${name}`;
  }

  return name + tail;
}

function segmentProblem(segment: string): string | undefined {
  if (segment === '') {
    return 'The path has an empty segment';
  }

  if (FORBIDDEN_CHARACTER.test(segment)) {
    return 'The path has a character that a file name cannot hold';
  }

  if (segment.startsWith('.')) {
    return 'A segment of the path starts with a dot';
  }

  if (segment.endsWith('.') || segment.endsWith(' ')) {
    return 'A segment of the path ends with a dot or a space';
  }

  if (WINDOWS_DEVICE_NAME.test(segment)) {
    return 'A segment of the path is a name Windows reserves for a device';
  }

  if (byteLength(segment) > MAX_SEGMENT_BYTES) {
    return `A segment of the path is longer than ${MAX_SEGMENT_BYTES} bytes`;
  }

  return undefined;
}

function replaceForbiddenCharacters(text: string): string {
  return text
    .replace(/\p{Bidi_Control}/gu, '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/[/<>:"\\|?*]/g, '_');
}

function trimEdges(text: string): string {
  return text.replace(/^[\s.]+|[\s.]+$/gu, '');
}

function truncate(text: string, maxBytes: number): string {
  let bytes = 0;
  let end = 0;

  for (const character of text) {
    bytes += byteLength(character);

    if (bytes > maxBytes) {
      break;
    }

    end += character.length;
  }

  return text.slice(0, end);
}

function byteLength(text: string): number {
  return encoder.encode(text).length;
}
