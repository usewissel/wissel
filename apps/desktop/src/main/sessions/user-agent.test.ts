import { describe, expect, it } from 'vitest';

import { acceptLanguages, chromeUserAgent } from './user-agent';

const CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';

describe('chromeUserAgent', () => {
  it("drops the tokens of the app and of Electron, and cuts Chrome's version to its major", () => {
    const fallback =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Wissel/0.1.0 ' +
      'Chrome/156.0.8078.159 Electron/45.8.2 Safari/537.36';

    expect(chromeUserAgent(fallback, 'Wissel')).toBe(CHROME);
  });

  it('takes a fallback that names no app, as Electron makes it for the app named Electron', () => {
    const fallback =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) ' +
      'Chrome/156.0.8078.159 Electron/45.8.2 Safari/537.36';

    expect(chromeUserAgent(fallback, 'Electron')).toBe(CHROME);
  });

  it('takes the name of the app as text, not as a pattern', () => {
    expect(chromeUserAgent('Mozilla/5.0 (X11) A.B/1 AxB/2 Chrome/156.1.2.3 Safari/537.36', 'A.B')).toBe(
      'Mozilla/5.0 (X11) AxB/2 Chrome/156.0.0.0 Safari/537.36'
    );
  });
});

describe('acceptLanguages', () => {
  it('adds the base language after a language with a region', () => {
    expect(acceptLanguages(['en-US', 'ru-RU'])).toBe('en-US,en,ru-RU,ru');
  });

  it('adds it after the last of the languages with the same base that follow one another', () => {
    expect(acceptLanguages(['en-US', 'en-GB', 'ru'])).toBe('en-US,en-GB,en,ru');
  });

  it('lists no language twice', () => {
    expect(acceptLanguages(['en-US', 'ru', 'en'])).toBe('en-US,en,ru');
    expect(acceptLanguages(['de', 'de-AT'])).toBe('de,de-AT');
  });

  it('takes the first subtag for the base of a longer tag', () => {
    expect(acceptLanguages(['zh-Hans-CN'])).toBe('zh-Hans-CN,zh');
  });

  it('gives nothing for no languages', () => {
    expect(acceptLanguages([])).toBe('');
  });
});
