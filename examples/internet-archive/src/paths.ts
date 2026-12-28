import { safeFileName } from '@wissel/sdk';

/** The most bytes of a path in the plugin's download folder, in UTF-8. */
const MAX_PATH_BYTES = 512;

/** A segment of a path: its text, and the extension it ends with, which is kept as it is when the text is cut. */
interface Segment {
  text: string;
  extension: string;
}

const encoder = new TextEncoder();

/**
 * The path in the plugin's download folder to save the file `name` of an item under, in the folder `folder` if one is
 * given: the folders of `name` kept, each segment made one every desktop system takes, as `safeFileName` makes it, and
 * the extension of the file's name kept. A path longer than the host takes, 512 bytes, as the folders of an item can
 * make it, has its longest segment cut, of the file's name its stem, again until it fits or no segment is longer than
 * a byte.
 */
export function filePath(folder: string | undefined, name: string): string {
  const parts = name.split('/').filter((segment) => segment !== '');
  const [stem, extension] = splitExtension(parts.pop() ?? name);
  const file = safeFileName(stem, extension);
  const segments: Segment[] = [...(folder === undefined ? [] : [folder]), ...parts].map((segment) => ({
    text: safeFileName(segment),
    extension: '',
  }));

  segments.push({ text: file.slice(0, file.length - extension.length), extension });

  for (;;) {
    const path = segments.map(({ text, extension: ending }) => text + ending).join('/');
    const excess = bytes(path) - MAX_PATH_BYTES;
    const longest = segments.reduce((kept, segment) => (bytes(segment.text) > bytes(kept.text) ? segment : kept));

    if (excess <= 0 || bytes(longest.text) <= 1) {
      return path;
    }

    longest.text = safeFileName(cut(longest.text, Math.max(1, bytes(longest.text) - excess)));
  }
}

/** `name` split into its stem and its extension, a dot and up to eight letters or digits after the stem; `''` if none. */
function splitExtension(name: string): [string, string] {
  const dot = name.lastIndexOf('.');

  return dot > 0 && /^\.[A-Za-z0-9]{1,8}$/.test(name.slice(dot)) ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}

/** The longest start of `text` of at most `limit` bytes in UTF-8, cut between characters. */
function cut(text: string, limit: number): string {
  let kept = '';
  let size = 0;

  for (const character of text) {
    size += bytes(character);

    if (size > limit) {
      break;
    }

    kept += character;
  }

  return kept;
}

function bytes(text: string): number {
  return encoder.encode(text).length;
}
