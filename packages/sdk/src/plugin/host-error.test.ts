import { describe, expect, it } from 'vitest';

import { createHostError, isHostError } from './host-error.js';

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
  it.each(['invalid', 'forbidden', 'network', 'internal'] as const)('tells a refusal with the code %j', (code) => {
    expect(isHostError(createHostError({ code, message: 'Refused' }))).toBe(true);
  });

  it('tells a refusal built elsewhere by its name and code', () => {
    expect(isHostError({ name: 'HostError', code: 'forbidden', message: 'Refused' })).toBe(true);
  });

  it.each([
    ['an error with another name', Object.assign(new Error('Refused'), { code: 'invalid' })],
    ['an error with an unknown code', Object.assign(new Error('Refused'), { name: 'HostError', code: 'busy' })],
    ['an AbortError', new DOMException('The call was cancelled', 'AbortError')],
    ['a string', 'HostError'],
    ['null', null],
  ])('does not take %s for one', (_, error) => {
    expect(isHostError(error)).toBe(false);
  });
});
