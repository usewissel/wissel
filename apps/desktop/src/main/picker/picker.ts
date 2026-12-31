import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ContextCallArgs, ContextCallResult } from '@wissel/sdk/schemas';

import type { Plugins } from '../plugins';

import { deleteRememberedChoice, listRememberedChoices, rememberedOption, saveRememberedChoice } from './remembered';
import type { RememberedChoice } from './remembered';

type ChooseRequest = ContextCallArgs<'ui.choose'>;

type ChooseResult = ContextCallResult<'ui.choose'>;

type ChooseManyRequest = ContextCallArgs<'ui.chooseMany'>;

type ChooseManyResult = ContextCallResult<'ui.chooseMany'>;

/** An option of an open picker, as the interface shows it: whether it has a thumbnail, never the thumbnail's address. */
export interface ShownOption {
  id: string;
  label: string;
  details?: string;
  size?: number;
  thumbnail: boolean;
}

/** An option of an open picker of several, as the interface shows it, with whether it is checked at first. */
export interface ShownManyOption extends ShownOption {
  checked: boolean;
}

/** A picker open in the host's interface, waiting for the user: of one option, or of several. */
export type OpenPicker = OpenOnePicker | OpenManyPicker;

interface OpenPickerBase {
  /** Names the picker in the interface's answer and in the addresses of its thumbnails; never repeats. */
  token: string;
  plugin: string;
  title?: string;
}

/** A picker of one option (`ctx.ui.choose`). */
interface OpenOnePicker extends OpenPickerBase {
  kind: 'one';
  options: ShownOption[];
  /** Whether the user can have the host remember the answer: the request names a question to remember it under. */
  canRemember: boolean;
  /** Whether an answer to that question is remembered, though it is not among the options. */
  remembered: boolean;
}

/** A picker of several (`ctx.ui.chooseMany`), whose answer the host never remembers. */
interface OpenManyPicker extends OpenPickerBase {
  kind: 'many';
  options: ShownManyOption[];
}

/**
 * What the user answered a picker with: of one option, the option chosen, and whether to remember it under the
 * picker's question; of several, the options checked.
 */
export type PickerAnswer = OneAnswer | ManyAnswer;

interface OneAnswer {
  id: string;
  remember: boolean;
}

interface ManyAnswer {
  ids: readonly string[];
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
   * Asks the user to check any of the options of `request` for the plugin of `run` (`ctx.ui.chooseMany`), and resolves
   * with the ids of the options checked, in the order of the options, or `null` if the picker is closed. The picker
   * always opens, since the host remembers no answer to it, and stays open as a picker of one option does.
   */
  chooseMany(request: ChooseManyRequest, run: PickerRun): Promise<ChooseManyResult>;
  /**
   * Answers the open picker `token` with `answer`, or closes it with `null`. An answer of one option remembers it under
   * the picker's question if it asks to, and forgets what was remembered under it otherwise; an answer of several gives
   * the options checked in the order of the picker's options. A picker no longer open is let be; an answer of the other
   * kind than the picker's, an option the picker does not offer, an option given twice, and an answer to remember
   * without a question, are refused.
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

/**
 * What an open picker asks: of one option, with whether an answer to its question is remembered though it is not among
 * its options, or of several. Its `settle` resolves the request with the user's answer, and stops listening to the
 * run's signal.
 */
type Ask =
  | { kind: 'one'; request: ChooseRequest; remembered: boolean; settle(result: ChooseResult): void }
  | { kind: 'many'; request: ChooseManyRequest; settle(result: ChooseManyResult): void };

type Entry = Ask & {
  token: string;
  plugin: string;
  /** Aborted once the picker closes, which stops the fetches of its thumbnails. */
  controller: AbortController;
  /** The thumbnails of the picker, by address. */
  thumbnails: Map<string, Promise<PickerImage | undefined>>;
};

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
   * Opens the picker that `ask` makes for the plugin of `run`, given the function that settles it, and resolves with
   * what it settles with. Once the run's signal is aborted, closes it and rejects with the signal's reason; opens none
   * for a run already over.
   */
  function openPicker<Result>(run: PickerRun, ask: (settle: (result: Result) => void) => Ask): Promise<Result> {
    const { plugin, signal } = run;

    if (signal.aborted) {
      return Promise.reject(signal.reason);
    }

    return new Promise((resolve, reject) => {
      const onAbort = () => {
        close(entry);
        reject(signal.reason);
      };
      const entry: Entry = {
        ...ask((result) => {
          signal.removeEventListener('abort', onAbort);
          resolve(result);
        }),
        token: randomUUID(),
        plugin,
        controller: new AbortController(),
        thumbnails: new Map(),
      };

      signal.addEventListener('abort', onAbort, { once: true });
      entries.push(entry);
      notify();
      attention();
    });
  }

  /**
   * The result of the picker `entry` of one option answered with `answer`, once the answer is checked: an answer of one
   * option, which `remember` checks and keeps or forgets.
   */
  function answerOne(entry: Extract<Entry, { kind: 'one' }>, answer: PickerAnswer): ChooseResult {
    if (!('id' in answer)) {
      throw new Error(`The picker ${entry.token} takes one option, not several`);
    }

    remember(entry, answer);

    return { id: answer.id };
  }

  /**
   * The result of the picker `entry` of several answered with `answer`, once the answer is checked: options the picker
   * offers, none of them twice, given in the order of the picker's options.
   */
  function answerMany({ token, request }: Extract<Entry, { kind: 'many' }>, answer: PickerAnswer): ChooseManyResult {
    if (!('ids' in answer)) {
      throw new Error(`The picker ${token} takes the options checked, not one`);
    }

    const offered = new Set(request.options.map((option) => option.id));
    const unknown = answer.ids.find((id) => !offered.has(id));

    if (unknown !== undefined) {
      throw new Error(`The picker ${token} offers no option ${unknown}`);
    }

    const repeated = answer.ids.find((id, index) => answer.ids.indexOf(id) !== index);

    if (repeated !== undefined) {
      throw new Error(`The picker ${token} was answered with the option ${repeated} twice`);
    }

    return { ids: request.options.map((option) => option.id).filter((id) => answer.ids.includes(id)) };
  }

  /**
   * Keeps or forgets, as `answer` asks, the answer to the question of the picker `entry`, once the answer is checked:
   * its option is one the picker offers, and it asks to be remembered only under a question.
   */
  function remember({ token, plugin, request }: Extract<Entry, { kind: 'one' }>, answer: OneAnswer): void {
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
      entries.map((entry): OpenPicker => {
        const { token, plugin, request } = entry;

        if (entry.kind === 'one') {
          return {
            kind: 'one',
            token,
            plugin,
            title: request.title,
            options: entry.request.options.map(({ thumbnail, ...shown }) => ({
              ...shown,
              thumbnail: thumbnail !== undefined,
            })),
            canRemember: entry.request.rememberAs !== undefined,
            remembered: entry.remembered,
          };
        }

        return {
          kind: 'many',
          token,
          plugin,
          title: request.title,
          options: entry.request.options.map(({ thumbnail, checked, ...shown }) => ({
            ...shown,
            thumbnail: thumbnail !== undefined,
            checked: checked === true,
          })),
        };
      }),
    remembered: () => listRememberedChoices(database),
    onChange(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    choose(request, run) {
      const { rememberAs, options } = request;
      const remembered = rememberAs === undefined ? undefined : rememberedOption(database, run.plugin, rememberAs);

      if (remembered !== undefined && options.some((option) => option.id === remembered)) {
        return Promise.resolve({ id: remembered });
      }

      return openPicker<ChooseResult>(run, (settle) => ({
        kind: 'one',
        request,
        remembered: remembered !== undefined,
        settle,
      }));
    },
    chooseMany(request, run) {
      return openPicker<ChooseManyResult>(run, (settle) => ({ kind: 'many', request, settle }));
    },
    answer(token, answer) {
      const entry = entries.find((candidate) => candidate.token === token);

      if (!entry) {
        return;
      }

      if (entry.kind === 'one') {
        const result = answer && answerOne(entry, answer);

        close(entry);
        entry.settle(result);
      } else {
        const result = answer && answerMany(entry, answer);

        close(entry);
        entry.settle(result);
      }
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
