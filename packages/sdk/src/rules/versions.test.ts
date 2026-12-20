import { describe, expect, it } from 'vitest';

import { apiVersionAllows } from './versions.js';

describe('apiVersionAllows', () => {
  it.each(['0.1.0', '0.1.7', '0.1.0-beta.1', '0.1.2+build.5'])('allows Wissel %s for ^0.1.0', (version) => {
    expect(apiVersionAllows('^0.1.0', version)).toBe(true);
  });

  it.each(['0.0.9', '0.2.0', '1.1.0'])('refuses Wissel %s for ^0.1.0, which allows 0.1 alone', (version) => {
    expect(apiVersionAllows('^0.1.0', version)).toBe(false);
  });

  it('allows Wissel 0.0 alone for ^0.0.0', () => {
    expect(apiVersionAllows('^0.0.0', '0.0.4')).toBe(true);
    expect(apiVersionAllows('^0.0.0', '0.1.0')).toBe(false);
  });

  it.each(['1.4.0', '1.4.3', '1.5.0', '1.10.0', '1.5.0-beta.1'])('allows Wissel %s for ^1.4.0', (version) => {
    expect(apiVersionAllows('^1.4.0', version)).toBe(true);
  });

  it.each(['1.3.9', '2.4.0', '0.4.0'])('refuses Wissel %s for ^1.4.0', (version) => {
    expect(apiVersionAllows('^1.4.0', version)).toBe(false);
  });

  it('compares minor versions as numbers', () => {
    expect(apiVersionAllows('^1.9.0', '1.10.0')).toBe(true);
    expect(apiVersionAllows('^1.10.0', '1.9.0')).toBe(false);
  });

  it.each(['1.4.0', '^1.4.2', '^1.4', '~1.4.0', '>=1.4.0', '*', ''])(
    'allows nothing for the API version %j',
    (apiVersion) => {
      expect(apiVersionAllows(apiVersion, '1.4.0')).toBe(false);
    }
  );

  it.each(['1.4', 'v1.4.0', '1.4.0.1', '01.4.0', ''])('allows nothing on the version %j', (version) => {
    expect(apiVersionAllows('^1.4.0', version)).toBe(false);
  });
});
