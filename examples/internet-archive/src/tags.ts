import type { DownloadTags } from '@wissel/sdk';

import { clip } from './formats';
import type { Item, ItemFile } from './item';

/** The extensions of the files the plugin writes tags and a cover into: MP3 and MPEG-4 audio. */
const TAGGED_EXTENSIONS = ['.mp3', '.m4a'];

/** The most characters of a tag. */
const MAX_TAG = 300;

/** The most a track or disc number, and how many there are, may be. */
const MAX_POSITION = 65_535;

/** The most bytes a cover holds: 16 MiB. */
const MAX_COVER_BYTES = 16 * 2 ** 20;

/** Whether the file `name` is one the plugin writes tags and a cover into: an MP3 or an MPEG-4 audio file. */
export function takesTags(name: string): boolean {
  const lower = name.toLowerCase();

  return TAGGED_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/**
 * The tags of the file `file` of `item`, those of them the metadata tell: its title; its artist, or else its creator,
 * or else the item's; its album, or else the item's title; the item's creator as the album's artist; its number and
 * that of its disc, where they are numbers from 1, with how many there are where that is one too; the item's date where
 * it is a year or a day, or else its year; and its genre. Each text is cut to 300 characters, and its control
 * characters and lone surrogates turned to spaces. `undefined` when the metadata tell none.
 */
export function fileTags(item: Item, file: ItemFile): DownloadTags | undefined {
  const tags: DownloadTags = {
    title: tagText(file.title),
    artist: tagText(file.artist ?? file.creator ?? item.creator),
    album: tagText(file.album ?? item.title),
    albumArtist: tagText(item.creator),
    track: position(file.track),
    disc: position(file.disc),
    date: tagDate(item.date, item.year),
    genre: tagText(file.genre),
  };
  const told = Object.entries(tags).filter(([, value]) => value !== undefined);

  return told.length > 0 ? (Object.fromEntries(told) as DownloadTags) : undefined;
}

/**
 * The image of `item` to write into its MP3 and MPEG-4 audio files as their cover: the first of its files its uploader
 * gave as a JPEG or a PNG, if it holds no more than the host takes; `undefined` if there is none.
 */
export function itemCover(item: Item): ItemFile | undefined {
  return item.files.find(
    (file) => file.original && (file.format === 'JPEG' || file.format === 'PNG') && file.size <= MAX_COVER_BYTES
  );
}

/** `text` as a tag: cut to 300 characters, its control characters and lone surrogates as spaces; `undefined` if empty. */
function tagText(text: string | undefined): string | undefined {
  if (text === undefined) {
    return undefined;
  }

  const tag = clip(text, MAX_TAG)
    .replace(/[\p{Cc}\p{Cs}]+/gu, ' ')
    .trim();

  return tag === '' ? undefined : tag;
}

/**
 * A track or disc number of the metadata, such as `3` or `3/12`, as a tag, with how many there are where that is a
 * number from 1 too; `undefined` for anything else, such as `A1` or `0`.
 */
function position(text: string | undefined): DownloadTags['track'] {
  const match = /^\s*(\d+)\s*(?:\/\s*(\d+)\s*)?$/.exec(text ?? '');

  if (!match) {
    return undefined;
  }

  const number = Number(match[1]);
  const total = Number(match[2]);

  if (number < 1 || number > MAX_POSITION) {
    return undefined;
  }

  return total >= 1 && total <= MAX_POSITION ? { number, total } : { number };
}

/** The date of the item as a tag: `date` where it is a year or a day of the calendar, or else `year` where it is one. */
function tagDate(date: string | undefined, year: string | undefined): string | undefined {
  if (date !== undefined && (/^\d{4}$/.test(date) || isDay(date))) {
    return date;
  }

  return year !== undefined && /^\d{4}$/.test(year) ? year : undefined;
}

/** Whether `text` is a day of the calendar, `YYYY-MM-DD`. */
function isDay(text: string): boolean {
  const time = Date.parse(`${text}T00:00:00Z`);

  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}
