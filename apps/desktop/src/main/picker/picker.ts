import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ContextCallArgs, ContextCallResult } from '@wissel/sdk/schemas';

import type { Plugins } from '../plugins';

import { deleteRememberedChoice, listRememberedChoices, rememberedOption, saveRememberedChoice } from './remembered';
import type { RememberedChoice } from './remembered';

type ChooseRequest = ContextCallArgs<'ui.choose'>;

type ChooseResult = ContextCallResult<'ui.choose'>;

/** An option of an open picker, as the interface shows it: whether it has a thumbnail, never the thumbnail's address. */
export interface ShownOption {
  id: string;
  label: string;
  details?: string;
  size?: number;
  thumbnail: boolean;
}

/** A picker open in the host's interface, waiting for the user. */
export interface OpenPicker {
  /** Names the picker in the interface's answer and in the addresses of its thumbnails; never repeats. */
  token: string;
  plugin: string;
  title?: string;
  options: ShownOption[];
  /** Whether the user can have the host remember the answer: the request names a question to remember it under. */
  canRemember: boolean;
  /** Whether an answer to that question is remembered, though it is not among the options. */
  remembered: boolean;
}

/** What the user answered a picker with: the option chosen, and whether to remember it under the picker's question. */
export interface PickerAnswer {
  id: string;
  remember: boolean;
}

/** An image the host shows: its bytes and their content type. */
export interface PickerImage {
  bytes: Uint8Array;
  type: string;
}

/** The run a picker is asked for in: its plugin, and its signal, aborted once the run is cancelled or over. */
export interface PickerRun {
  plugin: string;
  signal: AbortSignal;
}

/** The host's picker: the pickers open in its interface, and the answers the user asked it to remember. */
export interface Picker {
  /** The pickers open now, in the order the plugins asked for them. */
  open(): OpenPicker[];
  /** The remembered choices of every plugin, in the order they were first remembered. */
  remembered(): RememberedChoice[];
  /**
   * Calls `listener` after every change to the open pickers or to the remembered choices, until the returned function
   * is called.
   */
  onChange(listener: () => void): () => void;
  /**
   * Asks the user to choose among the options of `request` for the plugin of `run` (`ctx.ui.choose`), and resolves
   * with the id of the option chosen, or `null` if the picker is closed. A request whose question has an answer
   * remembered among its options is answered with it at once, and no picker opens. A picker stays open until the user
   * answers it or the run's signal is aborted, which closes it and rejects with the signal's reason.
   */
  choose(request: ChooseRequest, run: PickerRun): Promise<ChooseResult>;
  /**
   * Answers the open picker `token` with `answer`, or closes it with `null`. An answer remembers the option under the
   * picker's question if it asks to, and forgets what was remembered under it otherwise. A picker no longer open is
   * let be; an option the picker does not offer, and an answer to remember without a question, are refused.
   */
  answer(token: string, answer: PickerAnswer | null): void;
  /** Forgets the answer remembered for the plugin `plugin` under `rememberAs`. */
  forget(plugin: string, rememberAs: string): void;
  /**
   * The thumbnail of the option at `index` of the open picker `token`, fetched once for each address while the picker
   * is open, and stopped once it closes; `undefined` for an option with none, or one that cannot be had.
   */
  thumbnail(token: string, index: number): Promise<PickerImage | undefined>;
}

export interface PickerOptions {
  database: DatabaseSync;
  plugins: Pick<Plugins, 'onChange'>;
  /** Fetches the image at `url` in the session of the plugin `plugin`, stopped once `signal` is aborted. */
  image(plugin: string, url: string, signal: AbortSignal): Promise<PickerImage | undefined>;
  /** Draws the user's attention to a picker that just opened. */
  attention(): void;
}

interface Entry {
  token: string;
  plugin: string;
  request: ChooseRequest;
  remembered: boolean;
  /** Aborted once the picker closes, which stops the fetches of its thumbnails. */
  controller: AbortController;
  /** The thumbnails of the picker, by address. */
  thumbnails: Map<string, Promise<PickerImage | undefined>>;
  /** Resolves the request with the user's answer, and stops listening to the run's signal. */
  settle(result: ChooseResult): void;
}

/**
 * Keeps the pickers open in the host's interface, in the order the plugins asked for them, and the answers the user
 * asked it to remember in `database`, which go with their plugin when it is removed.
 */
export function createPicker({ database, plugins, image, attention }: PickerOptions): Picker {
  const entries: Entry[] = [];
  const listeners = new Set<() => void>();

  plugins.onChange(notify);

  function notify(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function close(entry: Entry): void {
    entries.splice(entries.indexOf(entry), 1);
    entry.controller.abort();
    notify();
  }

  /**
   * Keeps or forgets, as `answer` asks, the answer to the question of the picker `entry`, once the answer is checked:
   * its option is one the picker offers, and it asks to be remembered only under a question.
   */
  function remember({ token, plugin, request }: Entry, answer: PickerAnswer): void {
    const option = request.options.find((candidate) => candidate.id === answer.id);
    const { rememberAs } = request;

    if (!option) {
      throw new Error(`The picker ${token} offers no option ${answer.id}`);
    }

    if (rememberAs === undefined) {
      if (answer.remember) {
        throw new Error(`The picker ${token} names no question to remember its answer under`);
      }

      return;
    }

    if (answer.remember) {
      saveRememberedChoice(database, { plugin, rememberAs, optionId: option.id, label: option.label });
    } else {
      deleteRememberedChoice(database, plugin, rememberAs);
    }
  }

  return {
    open: () =>
      entries.map(({ token, plugin, request, remembered }) => ({
        token,
        plugin,
        title: request.title,
        options: request.options.map(({ thumbnail, ...shown }) => ({ ...shown, thumbnail: thumbnail !== undefined })),
        canRemember: request.rememberAs !== undefined,
        remembered,
      })),
    remembered: () => listRememberedChoices(database),
    onChange(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    choose(request, { plugin, signal }) {
      const { rememberAs, options } = request;
      const remembered = rememberAs === undefined ? undefined : rememberedOption(database, plugin, rememberAs);

      if (remembered !== undefined && options.some((option) => option.id === remembered)) {
        return Promise.resolve({ id: remembered });
      }

      if (signal.aborted) {
        return Promise.reject(signal.reason);
      }

      return new Promise((resolve, reject) => {
        const onAbort = () => {
          close(entry);
          reject(signal.reason);
        };
        const entry: Entry = {
          token: randomUUID(),
          plugin,
          request,
          remembered: remembered !== undefined,
          controller: new AbortController(),
          thumbnails: new Map(),
          settle(result) {
            signal.removeEventListener('abort', onAbort);
            resolve(result);
          },
        };

        signal.addEventListener('abort', onAbort, { once: true });
        entries.push(entry);
        notify();
        attention();
      });
    },
    answer(token, answer) {
      const entry = entries.find((candidate) => candidate.token === token);

      if (!entry) {
        return;
      }

      if (answer !== null) {
        remember(entry, answer);
      }

      close(entry);
      entry.settle(answer && { id: answer.id });
    },
    forget(plugin, rememberAs) {
      deleteRememberedChoice(database, plugin, rememberAs);
      notify();
    },
    thumbnail(token, index) {
      const entry = entries.find((candidate) => candidate.token === token);
      const url = entry?.request.options[index]?.thumbnail;

      if (!entry || url === undefined) {
        return Promise.resolve(undefined);
      }

      let fetched = entry.thumbnails.get(url);

      if (!fetched) {
        fetched = image(entry.plugin, url, entry.controller.signal);
        entry.thumbnails.set(url, fetched);
      }

      return fetched;
    },
  };
}
