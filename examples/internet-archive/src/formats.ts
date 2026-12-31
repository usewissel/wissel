import type { Context, KeyState } from '@wissel/sdk';

import type { ItemFile } from './item';

/** A file of an item with its item key. */
export interface KeyedFile extends ItemFile {
  key: string;
}

/** A format offered in the picker, with the files of the item in it. */
export interface FormatOption {
  id: string;
  label: string;
  details: string;
  size: number;
  files: KeyedFile[];
}

/** A file offered in the picker of files, with the file it stands for. */
export interface FileOption {
  id: string;
  label: string;
  details?: string;
  size: number;
  checked: boolean;
  file: KeyedFile;
}

/** The most options the picker takes, and the most characters of an option's id, label and details. */
export const MAX_OPTIONS = 100;
const MAX_ID = 200;
const MAX_LABEL = 200;
const MAX_DETAILS = 500;

/**
 * The options the picker offers for `files`, one for each format, in the order the item first lists them, those with
 * a file the item's uploader gave first. An option's id is its format's, in lower case with every run of other
 * characters than letters and digits as one `-`, the same from one item to the next; its details tell the name of its
 * file if it has one and how many it has otherwise, and how many of them were downloaded before and how many are in the
 * queue, as `states` tell of their keys; its size is the sum of its files'.
 */
export function formatOptions(
  files: readonly KeyedFile[],
  states: ReadonlyMap<string, KeyState>,
  ctx: Pick<Context, 'text'>
): FormatOption[] {
  const formats = new Map<string, KeyedFile[]>();

  for (const file of files) {
    formats.set(file.format, [...(formats.get(file.format) ?? []), file]);
  }

  const ids = new Set<string>();
  const options = [...formats].map(([format, grouped]) => ({
    original: grouped.some((file) => file.original),
    option: {
      id: uniqueId(format, ids),
      label: clip(format, MAX_LABEL),
      details: clip(details(grouped, states, ctx), MAX_DETAILS),
      size: grouped.reduce((sum, file) => sum + file.size, 0),
      files: grouped,
    },
  }));

  return options
    .sort((a, b) => Number(b.original) - Number(a.original))
    .map(({ option }) => option)
    .slice(0, MAX_OPTIONS);
}

/**
 * The options the picker of files offers for `files`, in the order given: each under its key, named by its title, or
 * else by its name without its folders, its details telling its name when the label does not, and whether it was
 * downloaded before, as `states` tell of its key; checked at first if its key is one of `checked`.
 */
export function fileOptions(
  files: readonly KeyedFile[],
  checked: ReadonlySet<string>,
  states: ReadonlyMap<string, KeyState>,
  ctx: Pick<Context, 'text'>
): FileOption[] {
  return files.map((file) => {
    const label = file.title ?? file.name.split('/').at(-1) ?? file.name;
    const notes = [
      ...(label === file.name ? [] : [file.name]),
      ...(states.get(file.key)?.downloaded === true ? [ctx.text('options.downloadedBefore')] : []),
    ];

    return {
      id: file.key,
      label: clip(label, MAX_LABEL),
      ...(notes.length > 0 && { details: clip(notes.join(' · '), MAX_DETAILS) }),
      size: file.size,
      checked: checked.has(file.key),
      file,
    };
  });
}

function details(
  files: readonly KeyedFile[],
  states: ReadonlyMap<string, KeyState>,
  ctx: Pick<Context, 'text'>
): string {
  const count = files.length;
  const done = files.filter((file) => states.get(file.key)?.downloaded === true).length;
  const queued = files.filter((file) => states.get(file.key)?.queued === true).length;

  if (count === 1) {
    return [
      files[0].name.split('/').at(-1) ?? files[0].name,
      ...(done > 0 ? [ctx.text('options.downloadedBefore')] : []),
      ...(queued > 0 ? [ctx.text('options.inQueue')] : []),
    ].join(' · ');
  }

  return [
    ctx.text('options.files', { count }),
    ...(done > 0 ? [ctx.text('options.downloaded', { downloaded: done, count })] : []),
    ...(queued > 0 ? [ctx.text('options.queued', { queued, count })] : []),
  ].join(' · ');
}

/**
 * The id of the format `format`, cut short enough to take a number after it, made unique among `taken` with one, and
 * added to them.
 */
function uniqueId(format: string, taken: Set<string>): string {
  const slug = format
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const base = slug.slice(0, MAX_ID - 4) || 'format';
  let id = base;

  for (let number = 2; taken.has(id); number += 1) {
    id = `${base}-${number}`;
  }

  taken.add(id);

  return id;
}

/** `text` cut to `length` characters, with an ellipsis where it is cut. */
export function clip(text: string, length: number): string {
  return text.length > length ? `${text.slice(0, length - 1)}…` : text;
}
