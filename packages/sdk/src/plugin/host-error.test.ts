import { describe, expect, it } from 'vitest';

import { createHostError, isHostError, isHostErrorCode } from './host-error.js';

describe('createHostError', () => {
  it('builds an Error named HostError that carries the refusal', () => {
    const issues = [{ path: ['url'], message: 'Invalid URL' }];
    const error = createHostError({ code: 'invalid', message: 'ctx.http.request was refused', issues });

    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: 'HostError',
      code: 'invalid',
      message: 'ctx.http.request was refused',
      issues,
    });
  });

  it('leaves out the issues of a refusal that has none', () => {
    expect(createHostError({ code: 'network', message: 'The connection was reset' })).not.toHaveProperty('issues');
  });
});

describe('isHostError', () => {
  it.each(['invalid', 'forbidden', 'network', 'too-large', 'internal'] as const)(
    'tells a refusal with the code %j',
    (code) => {
      expect(isHostError(createHostError({ code, message: 'Refused' }))).toBe(true);
    }
  );

  it('tells a refusal built elsewhere by its name and code', () => {
    expect(isHostError({ name: 'HostError', code: 'forbidden', message: 'Refused' })).toBe(true);
  });

  it('tells a refusal with a code this version does not know, as a later host may send', () => {
    expect(isHostError(Object.assign(new Error('Refused'), { name: 'HostError', code: 'busy' }))).toBe(true);
  });

  it.each([
    ['an error with another name', Object.assign(new Error('Refused'), { code: 'invalid' })],
    ['an error named HostError without a code', Object.assign(new Error('Refused'), { name: 'HostError' })],
    [
      'an error named HostError with a code that is no text',
      Object.assign(new Error('Refused'), { name: 'HostError', code: 7 }),
    ],
    ['an AbortError', new DOMException('The call was cancelled', 'AbortError')],
    ['a string', 'HostError'],
    ['null', null],
  ])('does not take %s for one', (_, error) => {
    expect(isHostError(error)).toBe(false);
  });
});

describe('isHostErrorCode', () => {
  it.each(['invalid', 'forbidden', 'network', 'too-large', 'internal'])('knows %j', (code) => {
    expect(isHostErrorCode(code)).toBe(true);
  });

  it.each(['busy', 'Invalid', '', 7, undefined])('does not know %j', (code) => {
    expect(isHostErrorCode(code)).toBe(false);
  });
});
