import { createHostError } from '@wissel/sdk';
import { describe, expect, it } from 'vitest';

import { answerCall } from './calls';
import type { CallHandlers, CallMessage } from './calls';

function call(name: string, args: unknown): CallMessage {
  return { type: 'call', run: 1, call: 7, name, args };
}

const keys: CallHandlers = { 'storage.keys': () => Promise.resolve(['offered']) };

describe('answerCall', () => {
  it('answers a call that passes every check with what its handler resolves with', async () => {
    expect(await answerCall(call('storage.keys', undefined), true, keys)).toEqual({
      type: 'result',
      call: 7,
      ok: true,
      value: ['offered'],
    });
  });

  it('refuses a call whose run is over as aborted, before looking at it', async () => {
    expect(await answerCall(call('storage.get', 42), false, keys)).toEqual({
      type: 'result',
      call: 7,
      ok: false,
      error: { name: 'AbortError', message: 'The run of this call is over' },
    });
  });

  it('refuses a call that does not parse as invalid, with its issues', async () => {
    expect(await answerCall(call('files.write', { path: '../x', content: 1 }), true, keys)).toMatchObject({
      ok: false,
      error: {
        name: 'HostError',
        code: 'invalid',
        message: expect.stringMatching(/^ctx\.files\.write was refused/),
        issues: [{ path: ['path'] }, { path: ['content'] }],
      },
    });
    expect(await answerCall(call('shell.run', 'rm -rf /'), true, keys)).toMatchObject({
      ok: false,
      error: { name: 'HostError', code: 'invalid', message: 'ctx.shell.run is not a call of the context' },
    });
  });

  it('refuses a call the host has no handler for as not available yet', async () => {
    expect(await answerCall(call('http.request', { url: 'https://archive.org/' }), true, keys)).toEqual({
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

    expect(await answerCall(call('http.request', { url: 'https://archive.org/' }), true, handlers)).toMatchObject({
      ok: false,
      error: { name: 'HostError', code: 'network', message: 'The connection was reset' },
    });
    expect(await answerCall(call('storage.keys', undefined), true, handlers)).toEqual({
      type: 'result',
      call: 7,
      ok: false,
      error: { name: 'HostError', code: 'internal', message: 'ctx.storage.keys failed in the host' },
    });
    expect(await answerCall(call('settings.get', undefined), true, handlers)).toMatchObject({
      ok: false,
      error: { name: 'HostError', code: 'internal', message: 'ctx.settings.get failed in the host' },
    });
  });
});
