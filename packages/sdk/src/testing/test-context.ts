import * as z from 'zod';

import { toHttpResponse } from '../plugin/http-response.js';
import type { HttpResponse } from '../plugin/http-response.js';
import type { ChooseRequest, Context, SettingsOf } from '../plugin/plugin.js';
import { sitesAllow } from '../rules/sites.js';
import { relativePathSchema } from '../schemas/common.js';
import { downloadRequestSchema, itemKeySchema } from '../schemas/context/downloads.js';
import type { DownloadRequest } from '../schemas/context/downloads.js';
import { httpRequestSchema, httpResponseSchema } from '../schemas/context/http.js';
import type { HttpRequest } from '../schemas/context/http.js';
import { progressSchema } from '../schemas/context/progress.js';
import type { Progress } from '../schemas/context/progress.js';
import { jsonValueSchema, storageKeySchema } from '../schemas/context/storage.js';
import type { JsonValue } from '../schemas/context/storage.js';
import { chooseRequestSchema } from '../schemas/context/ui.js';
import type { ChoiceOption, ChooseRequestData } from '../schemas/context/ui.js';
import { manifestSchema } from '../schemas/manifest/manifest.js';
import type { Manifest, ManifestInput } from '../schemas/manifest/manifest.js';
import type { SettingsValues } from '../schemas/manifest/settings.js';

const fileWriteSchema = z.strictObject({ path: relativePathSchema, content: z.string() });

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
   * downloads as the host limits them.
   */
  manifest?: ManifestInput;

  /** Values of settings, over the defaults the manifest declares. */
  settings?: Partial<S>;

  /** What the plugin's storage holds when the call starts. */
  storage?: Record<string, JsonValue>;

  /** Answers the plugin's requests, in place of the sites. */
  http?: (request: HttpRequest) => TestResponse | Promise<TestResponse>;

  /** Plays the user at the picker: the id of the option to choose, or `null` to dismiss it. */
  choose?: (request: ChooseRequestData) => string | null | Promise<string | null>;

  /** The item keys the history holds as downloaded. */
  downloaded?: readonly string[];
}

/** A context for a plugin's tests, and what the plugin did with it. */
export interface TestContext<S extends SettingsOf<S> = SettingsValues> {
  readonly ctx: Context<S>;

  /** The requests the plugin made, as the host parsed them. */
  readonly requests: HttpRequest[];

  /** What the plugin asked the user to choose from, as the picker shows it. */
  readonly choices: ChooseRequestData[];

  /** The downloads the plugin queued. */
  readonly downloads: DownloadRequest[];

  /** The files the plugin wrote, by path; a later write to a path replaces an earlier one. */
  readonly files: Map<string, string>;

  /** The plugin's storage as it is now. */
  readonly storage: Map<string, JsonValue>;

  /** The progress the plugin reported. */
  readonly progress: Progress[];

  /** Aborts `ctx.signal`, as the user cancelling the call would. */
  abort(reason?: unknown): void;
}

/**
 * Makes a context in which a plugin's code runs as it would in the host, without one. Every call is checked against
 * the same schemas the host parses it with, and refused the same way, so that a test fails where the host would
 * refuse the call. Progress that does not parse throws, where the host would drop it unseen.
 */
export function createTestContext<S extends SettingsOf<S> = SettingsValues>(
  options: TestContextOptions<S> = {}
): TestContext<S> {
  const manifest = options.manifest === undefined ? undefined : manifestSchema.parse(options.manifest);
  const controller = new AbortController();
  const downloaded = new Set(options.downloaded);

  const test: TestContext<S> = {
    requests: [],
    choices: [],
    downloads: [],
    files: new Map(),
    storage: new Map(Object.entries(options.storage ?? {})),
    progress: [],
    abort: (reason) => controller.abort(reason),
    ctx: {
      signal: controller.signal,

      progress(progress) {
        test.progress.push(parse('ctx.progress', progressSchema, progress));
      },

      http: {
        request: (request) => makeRequest(request),
        get: (url, init) => makeRequest(init?.headers === undefined ? { url } : { url, headers: init.headers }),
      },

      ui: {
        async choose<O extends ChoiceOption>(request: ChooseRequest<O>): Promise<O | null> {
          const shown = parse('ctx.ui.choose', chooseRequestSchema, {
            title: request.title,
            options: request.options.map(({ id, label, details, size, thumbnail }) => ({
              id,
              label,
              details,
              size,
              thumbnail,
            })),
          });

          test.choices.push(shown);

          if (options.choose === undefined) {
            throw new Error('ctx.ui.choose was called, but the test context was given no choose');
          }

          const id = await options.choose(shown);

          return id === null ? null : findOption(request.options, id);
        },
      },

      downloads: {
        enqueue: (request) =>
          asHostCall(() => {
            const parsed = parse('ctx.downloads.enqueue', downloadRequestSchema, request);

            for (const stream of parsed.streams) {
              checkSite(manifest, 'ctx.downloads.enqueue', stream.url);
            }

            test.downloads.push(parsed);
          }),

        downloaded: (keys) =>
          asHostCall(() =>
            parse('ctx.downloads.downloaded', z.array(itemKeySchema), keys).filter((key) => downloaded.has(key))
          ),
      },

      files: {
        write: (path, content) =>
          asHostCall(() => {
            const file = parse('ctx.files.write', fileWriteSchema, { path, content });

            test.files.set(file.path, file.content);
          }),
      },

      storage: {
        get: (key) =>
          asHostCall(() => {
            const value = test.storage.get(parse('ctx.storage.get', storageKeySchema, key));

            return value === undefined ? undefined : structuredClone(value);
          }),

        set: (key, value) =>
          asHostCall(() => {
            test.storage.set(
              parse('ctx.storage.set', storageKeySchema, key),
              parse('ctx.storage.set', jsonValueSchema, value)
            );
          }),

        delete: (key) =>
          asHostCall(() => {
            test.storage.delete(parse('ctx.storage.delete', storageKeySchema, key));
          }),

        keys: () => asHostCall(() => [...test.storage.keys()]),
      },

      settings: {
        get: () =>
          asHostCall(() => {
            const defaults = Object.fromEntries(
              (manifest?.settings ?? []).map((setting) => [setting.key, setting.default])
            );

            return { ...defaults, ...options.settings } as S;
          }),
      },
    },
  };

  async function makeRequest(request: HttpRequest): Promise<HttpResponse> {
    const parsed = parse('ctx.http.request', httpRequestSchema, request);

    checkSite(manifest, 'ctx.http.request', parsed.url);
    test.requests.push(parsed);

    if (options.http === undefined) {
      throw new Error('ctx.http.request was called, but the test context was given no http');
    }

    return toHttpResponse(toResponseData(await options.http(parsed), parsed.url));
  }

  return test;
}

/** Runs `work` as a call to the host runs: later, with its result or its error delivered through the promise. */
function asHostCall<T>(work: () => T): Promise<T> {
  return Promise.resolve().then(work);
}

function parse<T extends z.ZodType>(call: string, schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);

  if (!result.success) {
    throw new Error(`${call} was refused:\n${z.prettifyError(result.error)}`, { cause: result.error });
  }

  return result.data;
}

function checkSite(manifest: Manifest | undefined, call: string, url: string): void {
  if (manifest !== undefined && !sitesAllow(manifest.permissions.sites, new URL(url).hostname)) {
    throw new Error(`${call} was refused: ${url} is not on a site the plugin declares`);
  }
}

function findOption<O extends ChoiceOption>(options: readonly O[], id: string): O {
  const option = options.find((candidate) => candidate.id === id);

  if (option === undefined) {
    throw new Error(`The test chose ${id}, which is not one of the options`);
  }

  return option;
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
