/** A file of an item, as the item's metadata lists it. */
export interface ItemFile {
  /** Its path in the item, which may hold folders. */
  name: string;
  /** The format the Internet Archive names, such as `VBR MP3` or `Text PDF`. */
  format: string;
  /** Whether the item's uploader gave it, or the Internet Archive made it from such a file. */
  original: boolean;
  /** Its size in bytes; 0 if the metadata tells none. */
  size: number;
  /** Its title, as of a track, if the metadata gives one. */
  title?: string;
}

/** An item of the Internet Archive, from its metadata. */
export interface Item {
  identifier: string;
  title: string;
  /** Its kind, such as `movies`, `audio` or `texts`. */
  mediatype: string;
  /** The item's `metadata`, as the Internet Archive gives it. */
  metadata: Readonly<Record<string, unknown>>;
  /** The files of the item a user saves: not those the Internet Archive keeps for its own work, nor restricted ones. */
  files: ItemFile[];
  /** Whether some of its files are restricted, as those of a book lent to signed-in readers. */
  restricted: boolean;
}

/**
 * The formats of the files the Internet Archive keeps for its own work: its records of the item, the images it shows
 * the item by, the text it recognised in scans and in speech, and the scans and scan data it made a book of.
 */
const SERVICE_FORMATS = new Set([
  'Abbyy GZ',
  'Archive BitTorrent',
  'chOCR',
  'Columbia Peaks',
  'Djvu XML',
  'Dublin Core',
  'hOCR',
  'Intermediate ASR JSON',
  'Item Image',
  'Item Tile',
  'JPEG Thumb',
  'MARC',
  'MARC Binary',
  'MARC Source',
  'Metadata',
  'OCR Page Index',
  'OCR Search Text',
  'Page Numbers JSON',
  'Scandata',
  'Scribe Scandata ZIP',
  'Single Page Raw JP2 ZIP',
  'Spectrogram',
  'Thumbnail',
  'Unknown',
  'Whisper ASR JSON',
]);

/** The formats of the images the Internet Archive makes of an item to show it: a still, a waveform, an animation. */
const PREVIEW_FORMATS = new Set(['Animated GIF', 'JPEG', 'PNG']);

/** What the metadata of an item tell: the item, that there is no item, or that the item is out of view. */
export type ItemRead = { kind: 'item'; item: Item } | { kind: 'missing' } | { kind: 'dark' };

/**
 * Reads `json`, the metadata of an item as `https://archive.org/metadata/<identifier>` gives them. Metadata with no
 * `metadata` object, as the empty object given for an identifier no item has, are of no item; metadata that say the
 * item is dark are of an item out of view. The files left out of the item's are those of the item's own records
 * (`source: metadata`), those the Internet Archive keeps for its own work, its logs and triggers among them, its
 * previews of the item, restricted ones and empty ones.
 */
export function readItem(json: unknown, identifier: string): ItemRead {
  if (!isObject(json)) {
    return { kind: 'missing' };
  }

  if (json.is_dark === true) {
    return { kind: 'dark' };
  }

  const { metadata } = json;

  if (!isObject(metadata)) {
    return { kind: 'missing' };
  }

  const listed = Array.isArray(json.files) ? json.files.filter(isObject) : [];
  const files = listed.flatMap((file) => {
    const read = itemFile(file);

    return read ? [read] : [];
  });

  return {
    kind: 'item',
    item: {
      identifier,
      title: text(metadata.title) ?? identifier,
      mediatype: text(metadata.mediatype) ?? '',
      metadata,
      files: files.filter(isSaved),
      restricted: metadata['access-restricted-item'] === 'true' || listed.some((file) => file.private === 'true'),
    },
  };
}

/** The file `file` of the metadata lists, if it is a file a user may save: not of the item's records, nor restricted. */
function itemFile(file: Readonly<Record<string, unknown>>): ItemFile | undefined {
  const name = text(file.name);
  const format = text(file.format);

  if (name === undefined || format === undefined || file.source === 'metadata' || file.private === 'true') {
    return undefined;
  }

  const title = text(file.title);

  return {
    name,
    format,
    original: file.source === 'original',
    size: Number(file.size) || 0,
    ...(title !== undefined && { title }),
  };
}

/** Whether `file` is one a user saves: not one of the Internet Archive's own work or previews, and not empty. */
function isSaved(file: ItemFile): boolean {
  return (
    file.size > 0 &&
    !SERVICE_FORMATS.has(file.format) &&
    !/\b(?:Log|Trigger)\b/.test(file.format) &&
    !(PREVIEW_FORMATS.has(file.format) && !file.original)
  );
}

function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `value` if it is a string with something in it; the metadata of an item hold values of other kinds too. */
function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}
