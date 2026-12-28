import { safeFileName } from '@wissel/sdk';

/**
 * The path in the plugin's download folder to save the file `name` of an item under, in the folder `folder`: the
 * folders of `name` kept, each segment made one every desktop system takes, as `safeFileName` makes it, the extension
 * of the file's name kept.
 */
export function filePath(folder: string, name: string): string {
  const segments = name.split('/').filter((segment) => segment !== '');
  const [stem, extension] = splitExtension(segments.pop() ?? name);

  return [folder, ...segments]
    .map((segment) => safeFileName(segment))
    .concat(safeFileName(stem, extension))
    .join('/');
}

/** `name` split into its stem and its extension, a dot and up to eight letters or digits after the stem; `''` if none. */
function splitExtension(name: string): [string, string] {
  const dot = name.lastIndexOf('.');

  return dot > 0 && /^\.[A-Za-z0-9]{1,8}$/.test(name.slice(dot)) ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
}
