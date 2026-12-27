import { createHostError } from '@wissel/sdk';
import { describe, expect, it, vi } from 'vitest';

import { answerCall } from './calls';
import type { CallHandlers, CallMessage, CallRun } from './calls';

function call(name: string, args: unknown): CallMessage {
  return { type: 'call', run: 1, call: 7, name, args };
}

const keys: CallHandlers = { 'storage.keys': () => Promise.resolve(['offered']) };

const run: CallRun = { plugin: 'example.archive', signal: new AbortController().signal };

describe('answerCall', () => {
  it('hands the handler the arguments as they parse and the run of the call', async () => {
    const handler = vi.fn(() => Promise.resolve('value'));

    await answerCall(call('storage.get', 'offered'), run, { 'storage.get': handler });

    expect(handler).toHaveBeenCalledWith('offered', run);
  });

  it('answers a call that passes every check with what its handler resolves with', async () => {
    expect(await answerCall(call('storage.keys', undefined), run, keys)).toEqual({
      type: 'result',
      call: 7,
      ok: true,
      value: ['offered'],
    });
  });

  it('refuses a call whose run is over as aborted, before looking at it', async () => {
    expect(await answerCall(call('storage.get', 42), undefined, keys)).toEqual({
      type: 'result',
      call: 7,
      ok: false,
      error: { name: 'AbortError', message: 'The run of this call is over' },
    });
  });

  it('refuses a call that does not parse as invalid, with its issues', async () => {
    expect(await answerCall(call('files.write', { path: '../x', content: 1 }), run, keys)).toMatchObject({
      ok: false,
      error: {
        name: 'HostError',
        code: 'invalid',
        message: expect.stringMatching(/^ctx\.files\.write was refused/),
        issues: [{ path: ['path'] }, { path: ['content'] }],
      },
    });
    expect(await answerCall(call('shell.run', 'rm -rf /'), run, keys)).toMatchObject({
      ok: false,
      error: { name: 'HostError', code: 'invalid', message: 'ctx.shell.run is not a call of the context' },
    });
  });

  it('tells a call whose parse throws as a failure in the host, as it tells a handler that throws', async () => {
    const handler = vi.fn(() => Promise.resolve());
    const argsThatThrow = {
      value: 1,
      get key(): string {
        throw new Error('The arguments broke the parse');
      },
    };

    expect(await answerCall(call('storage.set', argsThatThrow), run, { 'storage.set': handler })).toEqual({
      type: 'result',
      call: 7,
      ok: false,
      error: { name: 'HostError', code: 'internal', message: 'ctx.storage.set failed in the host' },
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it('refuses a call the host has no handler for as not available yet', async () => {
    expect(await answerCall(call('http.request', { url: 'https://archive.org/' }), run, keys)).toEqual({
      type: 'result',
      call: 7,
      ok: false,
      error: {
        name: 'HostError',
        code: 'internal',
        message: 'ctx.http.request is not available in this version of Wissel yet',
      },
    });
  });

  it("passes on a handler's refusal, and tells any other failure of a handler as internal", async () => {
    const handlers: CallHandlers = {
      'http.request': () => Promise.reject(createHostError({ code: 'network', message: 'The connection was reset' })),
      'storage.keys': () => Promise.reject(new Error('The database is locked')),
      'settings.get': () => Promise.reject(Object.assign(new Error('Busy'), { name: 'HostError', code: 'busy' })),
    };

    expect(await answerCall(call('http.request', { url: 'https://archive.org/' }), run, handlers)).toMatchObject({
      ok: false,
      error: { name: 'HostError', code: 'network', message: 'The connection was reset' },
    });
    expect(await answerCall(call('storage.keys', undefined), run, handlers)).toEqual({
      type: 'result',
      call: 7,
      ok: false,
      error: { name: 'HostError', code: 'internal', message: 'ctx.storage.keys failed in the host' },
    });
    expect(await answerCall(call('settings.get', undefined), run, handlers)).toMatchObject({
      ok: false,
      error: { name: 'HostError', code: 'internal', message: 'ctx.settings.get failed in the host' },
    });
  });

  it('tells a handler that fails once the signal of its run is aborted as aborted, whatever it rejects with', async () => {
    const controller = new AbortController();
    const aborted: CallRun = { plugin: 'example.archive', signal: controller.signal };
    const handlers: CallHandlers = {
      'storage.keys': (_args, { signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('The request was aborted')));
        }),
      'settings.get': () => Promise.reject(createHostError({ code: 'network', message: 'The connection was reset' })),
    };
    const keysAnswer = answerCall(call('storage.keys', undefined), aborted, handlers);

    controller.abort();

    for (const answer of [await keysAnswer, await answerCall(call('settings.get', undefined), aborted, handlers)]) {
      expect(answer).toEqual({
        type: 'result',
        call: 7,
        ok: false,
        error: { name: 'AbortError', message: 'The run of this call is over' },
      });
    }
  });
});
