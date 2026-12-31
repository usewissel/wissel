import { describe, expect, it } from 'vitest';

import { parseContextCall } from './calls.js';

describe('parseContextCall', () => {
  it('gives a call whose arguments parse, as they parse', () => {
    expect(parseContextCall('files.write', { path: 'film.json', content: '{}' })).toEqual({
      ok: true,
      call: { name: 'files.write', args: { path: 'film.json', content: '{}' } },
    });
    expect(parseContextCall('storage.keys', undefined)).toEqual({
      ok: true,
      call: { name: 'storage.keys', args: undefined },
    });
  });

  it('refuses arguments that do not parse as invalid, with their issues', () => {
    expect(parseContextCall('http.request', { url: 'file:///etc/passwd', headers: { Cookie: 'x' } })).toEqual({
      ok: false,
      error: {
        code: 'invalid',
        message: expect.stringMatching(/^ctx\.http\.request was refused:\n.*Cookie/s),
        issues: [
          { path: ['url'], message: expect.any(String) },
          { path: ['headers', 'Cookie'], message: 'A plugin may not set the Cookie header' },
        ],
      },
    });
  });

  it('refuses a question to remember in a choice of several as invalid', () => {
    expect(
      parseContextCall('ui.chooseMany', { options: [{ id: 'a', label: 'A' }], rememberAs: 'quality' })
    ).toMatchObject({
      ok: false,
      error: { code: 'invalid', message: expect.stringMatching(/^ctx\.ui\.chooseMany was refused:\n.*rememberAs/s) },
    });
  });

  it('refuses the arguments of a call of several arguments by the name of each', () => {
    expect(parseContextCall('storage.set', { key: '', value: new Date(0) })).toMatchObject({
      ok: false,
      error: { issues: [{ path: ['key'] }, { path: ['value'] }] },
    });
  });

  it('gives a request to sign in on a page or on the first, and refuses a page that is no https address', () => {
    expect(parseContextCall('ui.signIn', undefined)).toEqual({
      ok: true,
      call: { name: 'ui.signIn', args: undefined },
    });
    expect(parseContextCall('ui.signIn', 'https://archive.org/account/login')).toEqual({
      ok: true,
      call: { name: 'ui.signIn', args: 'https://archive.org/account/login' },
    });
    expect(parseContextCall('ui.signIn', 'http://archive.org/account/login')).toMatchObject({
      ok: false,
      error: { code: 'invalid', message: expect.stringMatching(/^ctx\.ui\.signIn was refused/) },
    });
    expect(parseContextCall('ui.signIn', { page: 'https://archive.org/account/login' })).toMatchObject({
      ok: false,
      error: { code: 'invalid' },
    });
  });

  it('refuses progress that does not parse', () => {
    expect(parseContextCall('progress', { fraction: 2 })).toMatchObject({
      ok: false,
      error: { code: 'invalid', message: expect.stringMatching(/^ctx\.progress was refused/) },
    });
  });

  it.each(['http.get', 'toString', '__proto__', ''])('refuses %j, which is not a call of the context', (name) => {
    expect(parseContextCall(name, undefined)).toEqual({
      ok: false,
      error: { code: 'invalid', message: `ctx.${name} is not a call of the context` },
    });
  });
});
