import { describe, expect, it } from 'vitest';

import type { PluginPatterns } from '../plugins';

import { createMatching } from './matching';

/** Installed plugins whose patterns the test sets, telling their listeners of every change. */
function installed(initial: PluginPatterns[]) {
  let current = initial;
  const listeners = new Set<() => void>();

  return {
    plugins: {
      patterns: () => current,
      onChange(listener: () => void) {
        listeners.add(listener);

        return () => {
          listeners.delete(listener);
        };
      },
    },
    set(next: PluginPatterns[]) {
      current = next;

      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function plugin(id: string, matches: string[], revision = 1): PluginPatterns {
  return { id, revision, matches };
}

/** Whether a plugin whose manifest holds `matches` fits `url`. */
function fits(matches: string[], url: string): boolean {
  const { plugins } = installed([plugin('example.plugin', matches)]);

  return createMatching(plugins).match(url).length > 0;
}

describe('createMatching', () => {
  it('fits any link to a plugin for any link', () => {
    expect(fits(['*'], 'https://archive.org/details/x')).toBe(true);
    expect(fits(['*'], 'http://192.168.1.10:8080/')).toBe(true);
  });

  it('fits a link whose path a pattern describes', () => {
    const matches = ['https://archive.org/details/*'];

    expect(fits(matches, 'https://archive.org/details/x')).toBe(true);
    expect(fits(matches, 'https://archive.org/details/x/y')).toBe(true);
    expect(fits(matches, 'https://archive.org/search?query=x')).toBe(false);
  });

  it('fits a link whatever its query and fragment when a pattern leaves them out', () => {
    expect(fits(['https://archive.org/details/*'], 'https://archive.org/details/x?view=theater#page/2')).toBe(true);
  });

  it('matches a query as it is written, so the order of its parameters counts', () => {
    const matches = ['https://www.youtube.com/watch?v=*'];

    expect(fits(matches, 'https://www.youtube.com/watch?v=x&t=10')).toBe(true);
    expect(fits(matches, 'https://www.youtube.com/watch?t=10&v=x')).toBe(false);
  });

  it('fits a subdomain only to a pattern for subdomains, which leaves out the domain itself', () => {
    expect(fits(['https://archive.org/*'], 'https://www.archive.org/details/x')).toBe(false);
    expect(fits(['https://*.archive.org/*'], 'https://www.archive.org/details/x')).toBe(true);
    expect(fits(['https://*.archive.org/*'], 'https://ia800.us.archive.org/x')).toBe(true);
    expect(fits(['https://*.archive.org/*'], 'https://archive.org/details/x')).toBe(false);
  });

  it('fits a link only under the scheme a pattern names', () => {
    expect(fits(['https://archive.org/*'], 'http://archive.org/details/x')).toBe(false);
  });

  it("fits a link that any one of a plugin's patterns fits", () => {
    const matches = ['https://archive.org/details/*', 'https://archive.org/embed/*'];

    expect(fits(matches, 'https://archive.org/embed/x')).toBe(true);
    expect(fits(matches, 'https://archive.org/search?query=x')).toBe(false);
  });

  it('lists the plugins with patterns of their own before those for any link, each in the order of installing', () => {
    const { plugins } = installed([
      plugin('example.any', ['*']),
      plugin('example.archive', ['https://archive.org/*']),
      plugin('example.other', ['https://example.com/*']),
      plugin('example.anything', ['*']),
      plugin('example.details', ['https://archive.org/details/*']),
    ]);

    expect(createMatching(plugins).match('https://archive.org/details/x')).toEqual([
      'example.archive',
      'example.details',
      'example.any',
      'example.anything',
    ]);
  });

  it('matches against the patterns of a plugin read again', () => {
    const { plugins, set } = installed([plugin('example.archive', ['https://archive.org/details/*'])]);
    const matching = createMatching(plugins);

    set([plugin('example.archive', ['https://archive.org/embed/*'], 2)]);

    expect(matching.match('https://archive.org/details/x')).toEqual([]);
    expect(matching.match('https://archive.org/embed/x')).toEqual(['example.archive']);
  });

  it('keeps the compiled patterns of a plugin until its files are read again', () => {
    const { plugins, set } = installed([plugin('example.archive', ['https://archive.org/details/*'])]);
    const matching = createMatching(plugins);

    set([plugin('example.archive', ['https://archive.org/embed/*'])]);

    expect(matching.match('https://archive.org/details/x')).toEqual(['example.archive']);
  });

  it('matches against the patterns of a plugin no longer listed and then listed again at the same revision', () => {
    const { plugins, set } = installed([plugin('example.archive', ['https://archive.org/details/*'])]);
    const matching = createMatching(plugins);

    set([]);

    expect(matching.match('https://archive.org/details/x')).toEqual([]);

    set([plugin('example.archive', ['https://archive.org/embed/*'])]);

    expect(matching.match('https://archive.org/details/x')).toEqual([]);
    expect(matching.match('https://archive.org/embed/x')).toEqual(['example.archive']);
  });
});
