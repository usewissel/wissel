import type { DownloadRequest, KeyState } from '../schemas/context/downloads.js';
import type { HttpRequest } from '../schemas/context/http.js';
import type { Progress } from '../schemas/context/progress.js';
import type { JsonValue } from '../schemas/context/storage.js';
import type {
  ChoiceOption,
  ChooseManyOption,
  ChooseManyRequestData,
  ChooseRequestData,
} from '../schemas/context/ui.js';
import type { SettingsValues } from '../schemas/manifest/settings.js';

import type { HttpResponse } from './http-response.js';
import type { TextValues } from './texts.js';

type SettingValue = SettingsValues[string];

/** What the type of a plugin's settings values keeps to: every key holds a value a setting can have. */
export type SettingsOf<S> = Record<keyof S, SettingValue>;

/** What a plugin asks the user to choose from. Its options may carry fields of the plugin's own beside the shown ones. */
export type ChooseRequest<O extends ChoiceOption = ChoiceOption> = Omit<ChooseRequestData, 'options'> & {
  options: readonly O[];
};

/**
 * What a plugin asks the user to check any of. Its options may carry fields of the plugin's own beside the shown ones.
 */
export type ChooseManyRequest<O extends ChooseManyOption = ChooseManyOption> = Omit<
  ChooseManyRequestData,
  'options'
> & {
  options: readonly O[];
};

/** Requests in the plugin's session, to the sites it declares. */
export interface HttpCapability {
  /** Makes a request; resolves with the response whatever its status, and rejects if the host refuses or fails it. */
  request(request: HttpRequest): Promise<HttpResponse>;

  /** Makes a `GET` request. */
  get(url: string, options?: Pick<HttpRequest, 'headers'>): Promise<HttpResponse>;
}

/** The host's own interface, as far as a plugin may ask for it. */
export interface UiCapability {
  /**
   * Shows the picker; resolves with the option the user chose, the very object the plugin passed, or `null`. With
   * `rememberAs`, the host answers without showing anything when the user asked it to remember an answer to that
   * question and the answer is among the options.
   */
  choose<O extends ChoiceOption>(request: ChooseRequest<O>): Promise<O | null>;

  /**
   * Shows the picker with a box to check at each option, those marked `checked` checked at first; resolves with the
   * options the user checked, the very objects the plugin passed, in the order of the options, with none when the user
   * confirms none, or with `null` if the user dismissed the picker. The host never remembers the answer.
   */
  chooseMany<O extends ChooseManyOption>(request: ChooseManyRequest<O>): Promise<O[] | null>;

  /**
   * Asks the user to sign in on `page`, one of the sign-in pages the manifest declares, or on the first of them; the
   * host shows the request, and the user opens the sign-in window or declines. Resolves once the plugin's sign-in window
   * is closed or the user declines, and tells nothing of whether the user signed in: the plugin checks that with a
   * request of its own. Rejects as `forbidden` for a page the manifest does not declare.
   */
  signIn(page?: string): Promise<void>;
}

/** The host's download queue and its history. */
export interface DownloadsCapability {
  /** Queues a download and resolves without waiting for it. */
  enqueue(request: DownloadRequest): Promise<void>;

  /** Resolves with those of `keys` whose downloads finished, whenever they did. */
  downloaded(keys: readonly string[]): Promise<string[]>;

  /**
   * Resolves with what the host knows of each of `keys`, in their order: whether an item under it is in the queue now,
   * whether one ever finished, and how the last of them to end ended. The plugin is not told when that changes.
   */
  states(keys: readonly string[]): Promise<KeyState[]>;
}

/** The plugin's download folder. */
export interface FilesCapability {
  /** Writes a text file at `path`, relative to the folder. */
  write(path: string, content: string): Promise<void>;
}

/**
 * The plugin's own data, kept by the host across runs and updates: at most 10,000 keys, each of at most 200 characters,
 * and 10 MiB of keys and values written as JSON.
 */
export interface StorageCapability {
  /** Resolves with the value kept under `key`, or `undefined` if there is none. */
  get(key: string): Promise<JsonValue | undefined>;

  /**
   * Keeps `value` under `key`, in place of the value there: JSON of at most 1 MiB nesting at most 100 levels of arrays
   * and objects. Rejects as `too-large` when the storage would go past its keys or its bytes.
   */
  set(key: string, value: JsonValue): Promise<void>;

  delete(key: string): Promise<void>;

  /** Resolves with every key that holds a value, in the order of their code points. */
  keys(): Promise<string[]>;
}

/** The plugin's settings, which the user sets in the form the host draws from its manifest. */
export interface SettingsCapability<S extends SettingsOf<S> = SettingsValues> {
  /** Resolves with the current values, defaults filled in. */
  get(): Promise<Readonly<S>>;
}

/**
 * What the host hands a plugin when it calls it (`ctx` in the contract). Every capability crosses to the host, but for
 * the plugin's texts, which the host hands over with the call.
 */
export interface Context<S extends SettingsOf<S> = SettingsValues> {
  /** Aborted when the user cancels the current call or the host stops the plugin; the plugin then stops promptly. */
  readonly signal: AbortSignal;

  /** Reports how far the current call has got, for the host to show. */
  progress(progress: Progress): void;

  /**
   * The language of the texts `text` gives, the tag of one of the plugin's locale files, such as `ru`: the one the host
   * shows the plugin's name and settings in, for formatting numbers and dates with `Intl` to go with them.
   */
  readonly locale: string;

  /**
   * The plugin's text of `key` in the language of `locale`, or in its default language where that language's file has
   * none, with every placeholder in it, such as `{title}`, filled in with the value of its name among `values`. Throws
   * a `RangeError` for a key neither file has a text of, and a `TypeError` for a placeholder with no value.
   */
  text(key: string, values?: TextValues): string;

  readonly http: HttpCapability;

  readonly ui: UiCapability;

  readonly downloads: DownloadsCapability;

  readonly files: FilesCapability;

  readonly storage: StorageCapability;

  readonly settings: SettingsCapability<S>;
}

/** What a plugin's entry point exports by default. */
export interface Plugin<S extends SettingsOf<S> = SettingsValues> {
  /**
   * Handles a link the user handed to the plugin. From here the plugin leads (ADR-0004). It may resolve with a summary
   * of the run, a text the host shows as the run finished, cut to 1000 characters; resolving with anything else but a
   * text or nothing fails the run.
   */
  handle(url: string, ctx: Context<S>): Promise<string | void>;
}

/** Gives a plugin its type, with `ctx` typed in `handle`: `export default definePlugin({ async handle(url, ctx) {} })`. */
export function definePlugin<S extends SettingsOf<S> = SettingsValues>(plugin: Plugin<S>): Plugin<S> {
  return plugin;
}
