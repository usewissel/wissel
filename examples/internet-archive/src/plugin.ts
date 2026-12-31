import { definePlugin, isHostError } from '@wissel/sdk';
import type { Context, HttpResponse, KeyState, SettingsValuesOf } from '@wissel/sdk';

import { clip, fileOptions, formatOptions, MAX_OPTIONS } from './formats';
import type { FormatOption, KeyedFile } from './formats';
import { readItem } from './item';
import type { Item } from './item';
import { fileKey } from './keys';
import { filePath } from './paths';
import type { settings } from './settings';
import { fileTags, itemCover, takesTags } from './tags';

type Settings = SettingsValuesOf<typeof settings>;

/** The most keys the host is asked about at once. */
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
 * them in a JSON file named after its identifier, as they say too, even when no file is queued. Into the MP3 and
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
    const states = await statesOf(files, ctx);
    const choice = await ctx.ui.choose({
      title: ctx.text('picker.title', { title: clip(item.title, MAX_PICKER_TITLE) }),
      options: formatOptions(files, states, ctx),
      rememberAs: `format-${item.mediatype.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'other'}`.slice(0, 64),
    });

    if (!choice) {
      return;
    }

    const saving = await filesToSave(choice, states, ctx);

    if (!saving) {
      return;
    }

    const { itemFolder, metadata, tags } = await ctx.settings.get();
    const folder = itemFolder ? item.title : undefined;

    await queue(item, saving.files, { folder, tagged: tags }, ctx);

    if (metadata) {
      await ctx.files.write(filePath(folder, `${identifier}.json`), `${JSON.stringify(item.metadata, null, 2)}\n`);
    }

    return saving.summary;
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

/** What the host knows of the keys of `files`, by key, asked about as many at once as it takes. */
async function statesOf(files: readonly KeyedFile[], ctx: Context<Settings>): Promise<Map<string, KeyState>> {
  const keys = files.map((file) => file.key);
  const states = new Map<string, KeyState>();

  for (let start = 0; start < keys.length; start += MAX_KEYS) {
    for (const state of await ctx.downloads.states(keys.slice(start, start + MAX_KEYS))) {
      states.set(state.key, state);
    }
  }

  return states;
}

/** The files to queue, and the summary the run ends with when there are none to offer. */
interface Saving {
  files: KeyedFile[];
  summary?: string;
}

/**
 * The files of the format `format` to queue, as `states` tell where their keys stand, or `null` if the user closes the
 * picker of files. A file in the queue is neither offered nor queued again. Checked at first are the files neither
 * downloaded before nor in the queue; when there are none, all the others, to be downloaded again, as long as no file
 * of the format is in the queue; and when some are, there is nothing to offer: no file is queued, and the run ends with
 * a summary that says so. The picker of files, under no question to remember, offers the files not in the queue and
 * tells in its title how many are; a format of one file, or of more than the picker takes, is not asked about, and its
 * files checked at first are queued.
 */
async function filesToSave(
  format: FormatOption,
  states: ReadonlyMap<string, KeyState>,
  ctx: Context<Settings>
): Promise<Saving | null> {
  const offered = format.files.filter((file) => states.get(file.key)?.queued !== true);
  const queued = format.files.length - offered.length;
  const free = offered.filter((file) => states.get(file.key)?.downloaded !== true);
  const checked = free.length > 0 || queued > 0 ? free : offered;

  if (checked.length === 0) {
    return { files: [], summary: ctx.text('summary.nothingToQueue', { format: format.label }) };
  }

  if (format.files.length === 1 || format.files.length > MAX_OPTIONS) {
    return { files: checked };
  }

  const chosen = await ctx.ui.chooseMany({
    title:
      queued > 0
        ? ctx.text('picker.filesTitleQueued', { format: format.label, queued })
        : ctx.text('picker.filesTitle', { format: format.label }),
    options: fileOptions(offered, new Set(checked.map((file) => file.key)), states, ctx),
  });

  return chosen && { files: chosen.map((option) => option.file) };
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
