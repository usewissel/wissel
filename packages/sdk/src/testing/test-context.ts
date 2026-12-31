import { toChooseManyRequestData, toChooseRequestData } from '../plugin/choose-request.js';
import { createHostError } from '../plugin/host-error.js';
import { toHttpResponse } from '../plugin/http-response.js';
import type { HttpResponse } from '../plugin/http-response.js';
import type { ChooseManyRequest, ChooseRequest, Context, SettingsOf } from '../plugin/plugin.js';
import { createText } from '../plugin/texts.js';
import { signInPage } from '../rules/sign-in.js';
import { sitesAllow } from '../rules/sites.js';
import { translationProblems } from '../rules/texts.js';
import { parseContextCall } from '../schemas/context/calls.js';
import type { ContextCallArgs, ContextCallName } from '../schemas/context/calls.js';
import { keyStateSchema, MAX_QUEUED_DOWNLOADS } from '../schemas/context/downloads.js';
import type { DownloadRequest, KeyState } from '../schemas/context/downloads.js';
import { httpResponseSchema, MAX_HTTP_BODY_BYTES } from '../schemas/context/http.js';
import type { HttpRequest } from '../schemas/context/http.js';
import type { Progress } from '../schemas/context/progress.js';
import { MAX_STORAGE_BYTES, MAX_STORAGE_KEYS, storageEntryBytes } from '../schemas/context/storage.js';
import type { JsonValue } from '../schemas/context/storage.js';
import type {
  ChoiceOption,
  ChooseManyOption,
  ChooseManyRequestData,
  ChooseRequestData,
} from '../schemas/context/ui.js';
import { localeFileSchema, localeTagSchema } from '../schemas/manifest/locale.js';
import type { LocaleFile } from '../schemas/manifest/locale.js';
import { manifestSchema } from '../schemas/manifest/manifest.js';
import type { Manifest, ManifestInput } from '../schemas/manifest/manifest.js';
import { settingValueSchema } from '../schemas/manifest/settings.js';
import type { SettingsValues } from '../schemas/manifest/settings.js';

/** A test's answer to a request: a `200` with an empty body, at the address requested, unless it says otherwise. */
export interface TestResponse {
  url?: string;
  status?: number;
  headers?: Record<string, string>;
  body?: string | Uint8Array<ArrayBuffer>;
}

export interface TestContextOptions<S> {
  /**
   * The plugin's manifest. Its settings give the defaults of `ctx.settings`, and its sites limit requests and
   * downloads by host name as the host limits them. No name is resolved, so a request to a name that points into the
   * local network, which the host refuses, passes here.
   */
  manifest?: ManifestInput;

  /**
   * Values of settings, over the defaults the manifest declares. With a manifest, each names one of its settings and
   * is a value that setting takes, as every value the host hands a plugin is; otherwise the context is not made.
   */
  settings?: Partial<S>;

  /**
   * What the plugin's storage holds when the call starts. Each entry is one `ctx.storage.set` would keep, and all of
   * them fit in what the host keeps for a plugin, as the storage of every plugin the host runs does; otherwise the
   * context is not made.
   */
  storage?: Record<string, JsonValue>;

  /**
   * The plugin's locale files, by language. `ctx.text` gives the texts of the file of `locale`, and those of the
   * manifest's default language where that file has none, as the host does; without a manifest, those of `locale`
   * alone. Each file is one the host takes, under a language tag in its canonical case, and with a manifest, its default
   * language has a file, and the files of other languages hold only texts it backs, as `translationProblems` tells;
   * otherwise the context is not made. Without files, `ctx.text` has no text to give.
   */
  locales?: Readonly<Record<string, LocaleFile>>;

  /**
   * The language the host chose for the plugin's texts, which `ctx.locale` tells: one of `locales`, if the test gives
   * them, and by default the manifest's default language, or `en` without a manifest.
   */
  locale?: string;

  /**
   * Answers the plugin's requests, in place of the sites. A response with a body larger than 16 MiB is refused as
   * `too-large`, as the host refuses it.
   */
  http?: (request: HttpRequest) => TestResponse | Promise<TestResponse>;

  /** Plays the user at the picker: the id of the option to choose, or `null` to dismiss it. */
  choose?: (request: ChooseRequestData) => string | null | Promise<string | null>;

  /**
   * Plays the user at the picker of several: the ids of the options to check, in any order, none to confirm none, or
   * `null` to dismiss it. An id that is not one of the options, and one given twice, fail the test, as the host refuses
   * such an answer.
   */
  chooseMany?: (request: ChooseManyRequestData) => readonly string[] | null | Promise<readonly string[] | null>;

  /**
   * Plays the user asked to sign in on `page`, the sign-in page the host opens: `ctx.ui.signIn` resolves once it does,
   * as once the user closes the sign-in window or declines. A test that has the user sign in changes what its `http`
   * answers from then on.
   */
  signIn?: (page: string) => void | Promise<void>;

  /** The item keys the history holds as downloaded: each as a key whose last item finished, unless `states` tells it. */
  downloaded?: readonly string[];

  /**
   * What the host knows of item keys when the call starts, as `ctx.downloads.states` tells it, each a state the host
   * could give; otherwise the context is not made. A key it gives as downloaded is downloaded for
   * `ctx.downloads.downloaded` too. A key the plugin queues in the test is in the queue from then on.
   */
  states?: readonly KeyState[];
}

/** A context for a plugin's tests, and what the plugin did with it. */
export interface TestContext<S extends SettingsOf<S> = SettingsValues> {
  readonly ctx: Context<S>;

  /** The requests the plugin made, as the host parsed them. */
  readonly requests: HttpRequest[];

  /** What the plugin asked the user to choose from, as the picker shows it. */
  readonly choices: ChooseRequestData[];

  /** What the plugin asked the user to check any of, as the picker of several shows it. */
  readonly manyChoices: ChooseManyRequestData[];

  /** The sign-in pages the plugin asked the user to sign in on, in the order it asked. */
  readonly signIns: string[];

  /**
   * The downloads the plugin queued. None of them is ever over, so a plugin that queues more than the host's queue
   * holds of it is refused as `too-large`, as the host refuses it.
   */
  readonly downloads: DownloadRequest[];

  /** The files the plugin wrote, by path; a later write to a path replaces an earlier one. */
  readonly files: Map<string, string>;

  /** The plugin's storage as it is now. */
  readonly storage: Map<string, JsonValue>;

  /** The progress the plugin reported. */
  readonly progress: Progress[];

  /**
   * Aborts `ctx.signal`, as the user cancelling the call would. Calls the plugin makes from then on, and those it made
   * that have not settled yet, reject with an `AbortError`.
   */
  abort(reason?: unknown): void;
}

/**
 * Makes a context in which a plugin's code runs as it would in the host, without one. Every call is checked against
 * the same schemas the host parses it with, and refused the same way, with a `HostError`, so that a test fails where
 * the host would refuse the call. Progress that does not parse throws, where the host would drop it unseen. Once the
 * test aborts the signal, calls reject with an `AbortError`, as a cancelled call does.
 */
export function createTestContext<S extends SettingsOf<S> = SettingsValues>(
  options: TestContextOptions<S> = {}
): TestContext<S> {
  const manifest = options.manifest === undefined ? undefined : manifestSchema.parse(options.manifest);

  checkSettings(manifest, options.settings);

  const storage = startingStorage(options.storage);
  const texts = startingTexts(manifest, options.locales, options.locale);

  const controller = new AbortController();
  const { signal } = controller;
  const known = startingStates(options.downloaded, options.states);
  const queuedKeys = new Set<string>();

  const test: TestContext<S> = {
    requests: [],
    choices: [],
    manyChoices: [],
    signIns: [],
    downloads: [],
    files: new Map(),
    storage,
    progress: [],
    abort: (reason) => controller.abort(reason),
    ctx: {
      signal,

      progress(progress) {
        test.progress.push(parse('progress', progress));
      },

      locale: texts.locale,

      text: createText(texts.texts),

      http: {
        request: (request) => makeRequest(request),
        get: (url, init) => makeRequest(init?.headers === undefined ? { url } : { url, headers: init.headers }),
      },

      ui: {
        choose<O extends ChoiceOption>(request: ChooseRequest<O>): Promise<O | null> {
          return asHostCall(signal, async () => {
            const shown = parse('ui.choose', toChooseRequestData(request));

            test.choices.push(shown);

            if (options.choose === undefined) {
              throw new Error('ctx.ui.choose was called, but the test context was given no choose');
            }

            const id = await options.choose(shown);

            return id === null ? null : findOption(request.options, id);
          });
        },

        chooseMany<O extends ChooseManyOption>(request: ChooseManyRequest<O>): Promise<O[] | null> {
          return asHostCall(signal, async () => {
            const shown = parse('ui.chooseMany', toChooseManyRequestData(request));

            test.manyChoices.push(shown);

            if (options.chooseMany === undefined) {
              throw new Error('ctx.ui.chooseMany was called, but the test context was given no chooseMany');
            }

            const ids = await options.chooseMany(shown);

            return ids === null ? null : findOptions(request.options, ids);
          });
        },

        signIn: (page) =>
          asHostCall(signal, async () => {
            const url = signInPageOf(manifest, parse('ui.signIn', page));

            test.signIns.push(url);

            if (options.signIn === undefined) {
              throw new Error('ctx.ui.signIn was called, but the test context was given no signIn');
            }

            await options.signIn(url);
          }),
      },

      downloads: {
        enqueue: (request) =>
          asHostCall(signal, () => {
            const parsed = parse('downloads.enqueue', request);

            for (const stream of parsed.streams) {
              checkSite(manifest, 'ctx.downloads.enqueue', stream.url);
            }

            if (parsed.cover !== undefined) {
              checkSite(manifest, 'ctx.downloads.enqueue', parsed.cover);
            }

            if (test.downloads.length >= MAX_QUEUED_DOWNLOADS) {
              throw createHostError({
                code: 'too-large',
                message: `ctx.downloads.enqueue was refused: the queue holds at most ${MAX_QUEUED_DOWNLOADS} downloads of a plugin that are not over`,
              });
            }

            test.downloads.push(parsed);

            if (parsed.key !== undefined) {
              queuedKeys.add(parsed.key);
            }
          }),

        downloaded: (keys) =>
          asHostCall(signal, () =>
            parse('downloads.downloaded', keys).filter((key) => known.get(key)?.downloaded === true)
          ),

        states: (keys) =>
          asHostCall(signal, () =>
            parse('downloads.states', keys).map((key) => {
              const state = known.get(key) ?? { key, queued: false, downloaded: false };

              return { ...state, queued: state.queued || queuedKeys.has(key) };
            })
          ),
      },

      files: {
        write: (path, content) =>
          asHostCall(signal, () => {
            const file = parse('files.write', { path, content });

            test.files.set(file.path, file.content);
          }),
      },

      storage: {
        get: (key) =>
          asHostCall(signal, () => {
            const value = test.storage.get(parse('storage.get', key));

            return value === undefined ? undefined : structuredClone(value);
          }),

        set: (key, value) =>
          asHostCall(signal, () => {
            const entry = parse('storage.set', { key, value });

            checkStorageRoom(test.storage, entry.key, entry.value);
            test.storage.set(entry.key, entry.value);
          }),

        delete: (key) =>
          asHostCall(signal, () => {
            test.storage.delete(parse('storage.delete', key));
          }),

        keys: () =>
          asHostCall(signal, () => {
            parse('storage.keys', undefined);

            return [...test.storage.keys()].sort(byCodePoints);
          }),
      },

      settings: {
        get: () =>
          asHostCall(signal, () => {
            parse('settings.get', undefined);

            const defaults = Object.fromEntries(
              (manifest?.settings ?? []).map((setting) => [setting.key, setting.default])
            );

            return { ...defaults, ...options.settings } as S;
          }),
      },
    },
  };

  function makeRequest(request: HttpRequest): Promise<HttpResponse> {
    return asHostCall(signal, async () => {
      const parsed = parse('http.request', request);

      checkSite(manifest, 'ctx.http.request', parsed.url);
      test.requests.push(parsed);

      if (options.http === undefined) {
        throw new Error('ctx.http.request was called, but the test context was given no http');
      }

      const data = toResponseData(await options.http(parsed), parsed.url);

      if (data.body.byteLength > MAX_HTTP_BODY_BYTES) {
        throw createHostError({
          code: 'too-large',
          message: `ctx.http.request was refused: the response of ${parsed.url} is larger than 16 MiB, the most ctx.http hands to a plugin; a file this large is a download`,
        });
      }

      return toHttpResponse(data);
    });
  }

  return test;
}

/**
 * Runs `work` as a call to the host runs: later, with its result or its error delivered through the promise. A call
 * made once `signal` is aborted does not run and rejects with an `AbortError`, and so does one still running when it
 * is aborted.
 */
function asHostCall<T>(signal: AbortSignal, work: () => T | Promise<T>): Promise<T> {
  if (signal.aborted) {
    return Promise.reject(cancelled());
  }

  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(cancelled());

    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve()
      .then(work)
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

function cancelled(): DOMException {
  return new DOMException('The call was cancelled', 'AbortError');
}

/** The arguments of the call `name` as they parse, or the host's refusal thrown if they do not. */
function parse<Name extends ContextCallName>(name: Name, args: unknown): ContextCallArgs<Name> {
  const parsed = parseContextCall(name, args);

  if (!parsed.ok) {
    throw createHostError(parsed.error);
  }

  return parsed.call.args as ContextCallArgs<Name>;
}

/**
 * What the host knows of item keys when a test starts, by key: the keys of `downloaded` as keys whose last item
 * finished, then `states` over them, each parsed as the host's answer. Throws for a state the host could not give.
 */
function startingStates(downloaded: readonly string[] = [], states: readonly KeyState[] = []): Map<string, KeyState> {
  const known = new Map<string, KeyState>();

  for (const key of downloaded) {
    known.set(key, { key, queued: false, downloaded: true, ended: 'finished' });
  }

  for (const state of states) {
    const parsed = keyStateSchema.safeParse(state);

    if (!parsed.success) {
      throw new Error(`The test starts with a state of a key the host would not give: ${parsed.error.message}`);
    }

    const { key, downloaded: finishedOnce, ended } = parsed.data;

    if ((finishedOnce && ended === undefined) || (ended === 'finished' && !finishedOnce)) {
      throw new Error(
        `The test starts with a state of the key ${key} the host would not give: a key downloaded has an item that ended, and one whose last item finished is downloaded`
      );
    }

    known.set(key, parsed.data);
  }

  return known;
}

/**
 * The storage a test starts with, each entry parsed as `ctx.storage.set` parses it. Throws if an entry does not parse,
 * or if the entries hold more keys or bytes than the host keeps for a plugin.
 */
function startingStorage(entries: Record<string, JsonValue> = {}): Map<string, JsonValue> {
  const storage = new Map<string, JsonValue>();
  let bytes = 0;

  for (const [key, value] of Object.entries(entries)) {
    const parsed = parseContextCall('storage.set', { key, value });

    if (!parsed.ok) {
      throw new Error(
        `The test starts the storage with a value ctx.storage.set would not keep: ${parsed.error.message}`
      );
    }

    storage.set(parsed.call.args.key, parsed.call.args.value);
    bytes += storageEntryBytes(parsed.call.args.key, parsed.call.args.value);
  }

  if (storage.size > MAX_STORAGE_KEYS) {
    throw new Error(
      `The test starts the storage with ${storage.size} keys, and the host keeps ${MAX_STORAGE_KEYS} at most`
    );
  }

  if (bytes > MAX_STORAGE_BYTES) {
    throw new Error(
      `The test starts the storage with ${bytes} bytes of keys and values written as JSON, and the host keeps 10 MiB at most`
    );
  }

  return storage;
}

/**
 * The language of the plugin's texts, `locale`, and its texts in it, as the host hands them over: the texts of the file
 * of `locale` among `locales`, over those of the manifest's default language. Throws if a file is not one the host
 * takes, if the test gives files and none of `locale`, or if, with a manifest, the default language has no file or
 * another language's file holds a text it does not back.
 */
function startingTexts(
  manifest: Manifest | undefined,
  locales: Readonly<Record<string, LocaleFile>> | undefined,
  locale = manifest?.defaultLocale ?? 'en'
): { locale: string; texts: LocaleFile } {
  if (locales === undefined) {
    return { locale, texts: {} };
  }

  for (const [tag, texts] of Object.entries(locales)) {
    if (!localeTagSchema.safeParse(tag).success || !localeFileSchema.safeParse(texts).success) {
      throw new Error(`The test gave the locale file ${tag}.json, which the host would not take`);
    }
  }

  if (!Object.hasOwn(locales, locale)) {
    throw new Error(`The test chose the language ${locale}, of which it gave no locale file`);
  }

  const defaultLocale = manifest?.defaultLocale ?? locale;

  if (!Object.hasOwn(locales, defaultLocale)) {
    throw new Error(`The test gave no locale file of ${defaultLocale}, the manifest's default language`);
  }

  for (const [tag, texts] of manifest === undefined ? [] : Object.entries(locales)) {
    const [unbacked] = tag === defaultLocale ? [] : translationProblems(locales[defaultLocale], texts);

    if (unbacked !== undefined) {
      throw new Error(
        `The test gave the locale file ${tag}.json, which the host would not take: ${unbacked.key}: ${unbacked.message}`
      );
    }
  }

  return { locale, texts: { ...locales[defaultLocale], ...locales[locale] } };
}

/** Throws if `values` gives a value of a setting `manifest` does not declare, or one its setting does not take. */
function checkSettings(manifest: Manifest | undefined, values: object | undefined): void {
  if (manifest === undefined || values === undefined) {
    return;
  }

  for (const [key, value] of Object.entries(values)) {
    const setting = manifest.settings.find((candidate) => candidate.key === key);

    if (setting === undefined) {
      throw new Error(`The test gave a value of ${key}, but the manifest declares no such setting`);
    }

    if (!settingValueSchema(setting).safeParse(value).success) {
      throw new Error(`The test gave ${key} the value ${JSON.stringify(value)}, which its setting does not take`);
    }
  }
}

/**
 * Throws the host's refusal if keeping `value` under `key`, in place of the value there, would take `storage` past the
 * keys or the bytes the host keeps for a plugin.
 */
function checkStorageRoom(storage: ReadonlyMap<string, JsonValue>, key: string, value: JsonValue): void {
  if (!storage.has(key) && storage.size >= MAX_STORAGE_KEYS) {
    throw createHostError({
      code: 'too-large',
      message: `ctx.storage.set was refused: the plugin's storage holds at most ${MAX_STORAGE_KEYS} keys`,
    });
  }

  let bytes = storageEntryBytes(key, value);

  for (const [other, kept] of storage) {
    if (other !== key) {
      bytes += storageEntryBytes(other, kept);
    }
  }

  if (bytes > MAX_STORAGE_BYTES) {
    throw createHostError({
      code: 'too-large',
      message:
        "ctx.storage.set was refused: the plugin's storage holds at most 10 MiB of keys and values written as JSON",
    });
  }
}

/** Orders `a` and `b` by their code points, as SQLite orders text by its bytes in UTF-8. */
function byCodePoints(a: string, b: string): number {
  const left = [...a];
  const right = [...b];

  for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
    const difference = (left[index].codePointAt(0) ?? 0) - (right[index].codePointAt(0) ?? 0);

    if (difference !== 0) {
      return difference;
    }
  }

  return left.length - right.length;
}

function checkSite(manifest: Manifest | undefined, call: string, url: string): void {
  if (manifest !== undefined && !sitesAllow(manifest.permissions.sites, new URL(url).hostname)) {
    throw createHostError({
      code: 'forbidden',
      message: `${call} was refused: ${url} is not on a site the plugin declares`,
    });
  }
}

/**
 * The sign-in page the host opens for `page`, as `ctx.ui.signIn` asks for it: with a manifest, the one among its sign-in
 * pages that `signInPage` gives, refused as the host refuses it when there is none; without one, `page` itself.
 */
function signInPageOf(manifest: Manifest | undefined, page: string | undefined): string {
  if (manifest === undefined) {
    if (page === undefined) {
      throw new Error(
        'ctx.ui.signIn was called with no page, and the test context was given no manifest to take one from'
      );
    }

    return page;
  }

  const url = signInPage(
    manifest.permissions.signIn.map((declared) => declared.url),
    page
  );

  if (url === undefined) {
    throw createHostError({
      code: 'forbidden',
      message:
        page === undefined
          ? 'ctx.ui.signIn was refused: the plugin declares no sign-in page'
          : `ctx.ui.signIn was refused: ${page} is not a sign-in page the plugin declares`,
    });
  }

  return url;
}

function findOption<O extends ChoiceOption>(options: readonly O[], id: string): O {
  const option = options.find((candidate) => candidate.id === id);

  if (option === undefined) {
    throw new Error(`The test chose ${id}, which is not one of the options`);
  }

  return option;
}

/**
 * The options of `ids`, in the order of `options`, whatever the order of `ids`; throws for an id that is not one of
 * them, and for one given twice.
 */
function findOptions<O extends ChoiceOption>(options: readonly O[], ids: readonly string[]): O[] {
  const chosen = new Set<string>();

  for (const id of ids) {
    findOption(options, id);

    if (chosen.has(id)) {
      throw new Error(`The test chose ${id} twice`);
    }

    chosen.add(id);
  }

  return options.filter((option) => chosen.has(option.id));
}

function toResponseData(response: TestResponse, requestedUrl: string) {
  const headers = Object.entries(response.headers ?? {})
    .map(([name, value]) => [name.toLowerCase(), value] as const)
    .filter(([name]) => name !== 'set-cookie');
  const body = typeof response.body === 'string' ? new TextEncoder().encode(response.body) : response.body;

  return httpResponseSchema.parse({
    url: response.url ?? requestedUrl,
    status: response.status ?? 200,
    headers: Object.fromEntries(headers),
    body: body ?? new Uint8Array(),
  });
}
