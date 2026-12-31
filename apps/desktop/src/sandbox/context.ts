import { createHostError, createText, toChooseManyRequestData, toChooseRequestData, toHttpResponse } from '@wissel/sdk';
import type {
  ChoiceOption,
  ChooseManyOption,
  ChooseManyRequest,
  ChooseRequest,
  Context,
  HttpRequest,
} from '@wissel/sdk';
import type { ContextCallName, ContextCallResult } from '@wissel/sdk/schemas';

/** Makes the call `name` of the context with `args`, and resolves with the host's answer or rejects with its refusal. */
export type HostCall = <Name extends ContextCallName>(name: Name, args: unknown) => Promise<ContextCallResult<Name>>;

/** The plugin's texts the host hands over with a run: their language, and the texts by key. */
export interface RunTexts {
  locale: string;
  texts: Readonly<Record<string, string>>;
}

/**
 * The context of one run of the plugin's `handle`, over `call` and `progress`, which carry its calls to the host, with
 * `signal` as its signal and the plugin's texts in `texts`. What a call carries is as the plugin passed it, for the
 * host to parse, but for the options of the picker, which are cut down to the fields the picker shows.
 */
export function createContext(
  call: HostCall,
  progress: (progress: unknown) => void,
  signal: AbortSignal,
  { locale, texts }: RunTexts
): Context {
  async function request(httpRequest: HttpRequest) {
    return toHttpResponse(await call('http.request', httpRequest));
  }

  return {
    signal,

    progress,

    locale,

    text: createText(texts),

    http: {
      request,
      get: (url, options) => request(options?.headers === undefined ? { url } : { url, headers: options.headers }),
    },

    ui: {
      async choose<O extends ChoiceOption>(choice: ChooseRequest<O>): Promise<O | null> {
        const answer = await call('ui.choose', toChooseRequestData(choice));

        if (answer === null) {
          return null;
        }

        const option = choice.options.find((candidate) => candidate.id === answer.id);

        if (option === undefined) {
          throw createHostError({ code: 'internal', message: 'The host chose an option the plugin did not offer' });
        }

        return option;
      },
      async chooseMany<O extends ChooseManyOption>(choice: ChooseManyRequest<O>): Promise<O[] | null> {
        const answer = await call('ui.chooseMany', toChooseManyRequestData(choice));

        if (answer === null) {
          return null;
        }

        const ids = new Set(answer.ids);
        const chosen = choice.options.filter((option) => ids.has(option.id));

        if (chosen.length !== answer.ids.length) {
          throw createHostError({
            code: 'internal',
            message: 'The host checked an option the plugin did not offer, or one twice',
          });
        }

        return chosen;
      },
      async signIn(page) {
        await call('ui.signIn', page);
      },
    },

    downloads: {
      async enqueue(downloadRequest) {
        await call('downloads.enqueue', downloadRequest);
      },
      downloaded: (keys) => call('downloads.downloaded', keys),
      states: (keys) => call('downloads.states', keys),
    },

    files: {
      async write(path, content) {
        await call('files.write', { path, content });
      },
    },

    storage: {
      get: (key) => call('storage.get', key),
      async set(key, value) {
        await call('storage.set', { key, value });
      },
      async delete(key) {
        await call('storage.delete', key);
      },
      keys: () => call('storage.keys', undefined),
    },

    settings: {
      get: () => call('settings.get', undefined),
    },
  };
}
