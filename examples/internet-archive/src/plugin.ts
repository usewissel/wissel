import { definePlugin, isHostError } from '@wissel/sdk';
import type { Context, HttpResponse, SettingsValuesOf } from '@wissel/sdk';

import { clip, fileOptions, formatOptions, MAX_OPTIONS } from './formats';
import type { FormatOption, KeyedFile } from './formats';
import { readItem } from './item';
import type { Item } from './item';
import { fileKey } from './keys';
import { filePath } from './paths';
import type { settings } from './settings';
import { fileTags, itemCover, takesTags } from './tags';

type Settings = SettingsValuesOf<typeof settings>;

/** The most keys the history is asked about at once. */
const MAX_KEYS = 1000;

/** The most characters of an item's title the picker's title takes, which holds at most 300 with its own words. */
const MAX_PICKER_TITLE = 250;

/** The most characters of a download item's title. */
const MAX_ITEM_TITLE = 300;

/**
 * Saves the files of an item of the Internet Archive, by format. It reads the item's metadata, refuses a link to no
 * item, an item out of view, a collection and an item with no file to save, its restricted files left out, and asks
 * which format to save in the picker, under a question of the item's kind, such as `format-audio`, so that a format
 * remembered for one album answers for the next. It then asks which files of the format to save, as `filesToSave`
 * does, and queues them in a folder named after the item, as its settings say, and writes the item's metadata beside
 * them in a JSON file named after its identifier, as they say too, even when the user checks no file. Into the MP3 and
 * MPEG-4 audio files it has the host write the tags the metadata tell and the item's cover, unless its settings say not
 * to.
 */
export default definePlugin<Settings>({
  async handle(url, ctx) {
    const identifier = identifierOf(url);

    if (identifier === undefined) {
      throw new Error(ctx.text('errors.link'));
    }

    const item = await readItemAt(identifier, ctx);

    if (item.mediatype === 'collection') {
      throw new Error(ctx.text('errors.collection'));
    }

    if (item.files.length === 0) {
      throw new Error(ctx.text(item.restricted ? 'errors.restricted' : 'errors.empty'));
    }

    const files = await Promise.all(
      item.files.map(async (file) => ({ ...file, key: await fileKey(identifier, file.name) }))
    );
    const downloaded = await downloadedOf(files, ctx);
    const choice = await ctx.ui.choose({
      title: ctx.text('picker.title', { title: clip(item.title, MAX_PICKER_TITLE) }),
      options: formatOptions(files, downloaded, ctx),
      rememberAs: `format-${item.mediatype.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'other'}`.slice(0, 64),
    });

    if (!choice) {
      return;
    }

    const chosen = await filesToSave(choice, downloaded, ctx);

    if (!chosen) {
      return;
    }

    const { itemFolder, metadata, tags } = await ctx.settings.get();
    const folder = itemFolder ? item.title : undefined;

    await queue(item, chosen, { folder, tagged: tags }, ctx);

    if (metadata) {
      await ctx.files.write(filePath(folder, `${identifier}.json`), `${JSON.stringify(item.metadata, null, 2)}\n`);
    }
  },
});

/** The identifier of the item the link `url` names, `https://archive.org/details/<identifier>`, if it names one. */
function identifierOf(url: string): string | undefined {
  const [, details, segment = ''] = new URL(url).pathname.split('/');

  try {
    const identifier = decodeURIComponent(segment);

    return details === 'details' && /^[A-Za-z0-9._-]+$/.test(identifier) ? identifier : undefined;
  } catch {
    return undefined;
  }
}

/** The item `identifier`, read from its metadata; refuses one there is no item of, or one out of view. */
async function readItemAt(identifier: string, ctx: Context<Settings>): Promise<Item> {
  const response = await metadataOf(identifier, ctx);

  if (response.status < 200 || response.status > 299) {
    throw new Error(ctx.text('errors.status', { status: response.status }));
  }

  const read = readItem(response.json(), identifier);

  if (read.kind === 'missing') {
    throw new Error(ctx.text('errors.notFound', { id: identifier }));
  }

  if (read.kind === 'dark') {
    throw new Error(ctx.text('errors.dark', { id: identifier }));
  }

  return read.item;
}

/** The response of the metadata of the item `identifier`; a request that fails on the way is told in the plugin's words. */
async function metadataOf(identifier: string, ctx: Context<Settings>): Promise<HttpResponse> {
  try {
    return await ctx.http.get(`https://archive.org/metadata/${encodeURIComponent(identifier)}`);
  } catch (error) {
    if (isHostError(error) && error.code === 'network') {
      throw new Error(ctx.text('errors.network', { reason: error.message }), { cause: error });
    }

    throw error;
  }
}

/** The keys of `files` the history holds as downloaded, asked about as many at once as it takes. */
async function downloadedOf(files: readonly KeyedFile[], ctx: Context<Settings>): Promise<Set<string>> {
  const keys = files.map((file) => file.key);
  const downloaded = new Set<string>();

  for (let start = 0; start < keys.length; start += MAX_KEYS) {
    for (const key of await ctx.downloads.downloaded(keys.slice(start, start + MAX_KEYS))) {
      downloaded.add(key);
    }
  }

  return downloaded;
}

/**
 * The files of the format `format` to queue, as the user checks them in the picker of files, with no question to
 * remember the answer under; `null` if the user closes it. Checked at first are the files the history does not hold,
 * `downloaded` being the keys it holds, or all of them when it holds every one. A format of one file, or of more than
 * the picker takes, is not asked about: its files are queued as they would be checked at first.
 */
async function filesToSave(
  format: FormatOption,
  downloaded: ReadonlySet<string>,
  ctx: Context<Settings>
): Promise<KeyedFile[] | null> {
  const missing = format.files.filter((file) => !downloaded.has(file.key));
  const preferred = missing.length > 0 ? missing : format.files;

  if (format.files.length === 1 || format.files.length > MAX_OPTIONS) {
    return preferred;
  }

  const checked = await ctx.ui.chooseMany({
    title: ctx.text('picker.filesTitle', { format: format.label }),
    options: fileOptions(format.files, new Set(preferred.map((file) => file.key)), downloaded, ctx),
  });

  return checked && checked.map((option) => option.file);
}

/**
 * Queues `files` of `item`, each downloaded from the item's address of it into `folder`, if one is given, under its
 * key, with its title, or else its name, and the item's image; an MP3 or MPEG-4 audio file with the tags the metadata
 * tell of it and the item's cover, if it has one, when `tagged`. When the queue takes no more of the plugin's
 * downloads, throws an `Error` that tells the user how many of the files were queued.
 */
async function queue(
  item: Item,
  files: readonly KeyedFile[],
  { folder, tagged }: { folder: string | undefined; tagged: boolean },
  ctx: Context<Settings>
): Promise<void> {
  const cover = tagged ? itemCover(item) : undefined;

  for (const [index, file] of files.entries()) {
    const tags = tagged && takesTags(file.name) ? fileTags(item, file) : undefined;

    try {
      await ctx.downloads.enqueue({
        streams: [{ url: downloadUrl(item.identifier, file.name) }],
        path: filePath(folder, file.name),
        key: file.key,
        title: clip(file.title ?? file.name.split('/').at(-1) ?? file.name, MAX_ITEM_TITLE),
        thumbnail: `https://archive.org/services/img/${encodeURIComponent(item.identifier)}`,
        ...(tags && { tags }),
        ...(cover && takesTags(file.name) && { cover: downloadUrl(item.identifier, cover.name) }),
      });
    } catch (error) {
      if (isHostError(error) && error.code === 'too-large') {
        throw new Error(ctx.text('errors.queueFull', { queued: index, count: files.length }), { cause: error });
      }

      throw error;
    }
  }
}

/** The address the file `name` of the item `identifier` is downloaded from. */
function downloadUrl(identifier: string, name: string): string {
  return `https://archive.org/download/${encodeURIComponent(identifier)}/${name.split('/').map(encodeURIComponent).join('/')}`;
}
