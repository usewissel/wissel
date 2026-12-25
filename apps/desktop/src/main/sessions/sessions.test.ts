import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { InstalledPlugin } from '../plugins';

import { createSessions } from './sessions';

const ID = 'example.hello';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wissel-sessions-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

/** Sessions over plugins the test installs and removes, loaded and cleared by mocks the test can hold back. */
async function setUp(ids: string[] = [ID]) {
  const installed = new Set(ids);
  const listeners = new Set<() => void>();
  const load = vi.fn((id: string) => Promise.resolve({ id }));
  const clear = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve());
  const sessions = await createSessions({
    plugins: {
      list: () => [...installed].map((id) => ({ id }) as InstalledPlugin),
      onChange(listener) {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
    },
    folder,
    load,
    clear,
  });

  function change(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  return {
    sessions,
    load,
    clear,
    install(id: string) {
      installed.add(id);
      change();
    },
    remove(id: string) {
      installed.delete(id);
      change();
    },
  };
}

/** A promise and the function that resolves it. */
function held() {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });

  return { promise, release };
}

describe('createSessions', () => {
  it('deletes the sessions left by plugins no longer installed before it loads any', async () => {
    await mkdir(join(folder, `plugin.${ID}`));
    await mkdir(join(folder, 'plugin.example.gone'));

    await setUp();

    expect(await readdir(folder)).toEqual([`plugin.${ID}`]);
  });

  it("loads a plugin's session the first time it is asked for, and gives the same one after", async () => {
    const { sessions, load } = await setUp();

    expect(load).not.toHaveBeenCalled();

    const first = await sessions.of(ID);

    expect(await sessions.of(ID)).toBe(first);
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(ID);
  });

  it('clears the session of a plugin removed while the app runs, whether it was loaded or not', async () => {
    const { sessions, clear, remove } = await setUp([ID, 'example.idle']);

    await sessions.of(ID);
    remove(ID);
    remove('example.idle');

    await vi.waitFor(() => expect(clear.mock.calls).toEqual([[ID], ['example.idle']]));
  });

  it('clears nothing for a change that removes no plugin', async () => {
    const { clear, install } = await setUp();

    install('example.other');

    expect(clear).not.toHaveBeenCalled();
  });

  it('gives a plugin removed and installed again in the same run its session loaded before, once cleared', async () => {
    const { sessions, load, clear, install, remove } = await setUp();
    const first = await sessions.of(ID);
    const clearing = held();

    clear.mockImplementationOnce(() => clearing.promise);
    remove(ID);
    install(ID);

    let given: unknown;
    const asked = sessions.of(ID).then((session) => {
      given = session;
    });

    await Promise.resolve();
    expect(given).toBeUndefined();

    clearing.release();
    await asked;

    expect(given).toBe(first);
    expect(load).toHaveBeenCalledOnce();
  });

  it('clears a session removed twice in a row only once the first clearing is over', async () => {
    const { clear, install, remove } = await setUp();
    const first = held();
    const order: string[] = [];

    clear.mockImplementationOnce(async () => {
      await first.promise;
      order.push('first');
    });
    clear.mockImplementationOnce(() => {
      order.push('second');

      return Promise.resolve();
    });
    remove(ID);
    install(ID);
    remove(ID);
    await Promise.resolve();

    expect(order).toEqual([]);

    first.release();
    await vi.waitFor(() => expect(order).toEqual(['first', 'second']));
  });
});
