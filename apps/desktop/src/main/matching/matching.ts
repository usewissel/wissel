import type { PluginPatterns, Plugins } from '../plugins';

const EVERY_LINK = '*';

/** A plugin's match patterns compiled: `*`, which fits any link, or patterns that fit the links they describe. */
type Compiled = { kind: 'every-link' } | { kind: 'patterns'; patterns: URLPattern[] };

interface Matcher {
  id: string;
  revision: number;
  compiled: Compiled;
}

/** Finds the installed plugins whose match patterns fit a link. */
export interface Matching {
  /**
   * The ids of the installed plugins whose match patterns fit `url`, an absolute `http:` or `https:` link: the plugins
   * with patterns of their own first, then those for any link, each in the order they were first installed.
   */
  match(url: string): string[];
}

/**
 * Matches links against the patterns of `plugins`. A plugin's patterns are compiled once for each revision of its
 * files: every change to the plugins compiles those of the plugins at a revision not compiled yet, and lets go of those
 * of the plugins no longer listed, so that a plugin installed again under the same id, whose revisions start anew, is
 * compiled anew.
 */
export function createMatching(plugins: Pick<Plugins, 'patterns' | 'onChange'>): Matching {
  let matchers: Matcher[] = [];

  function update(): void {
    const compiled = new Map(matchers.map((matcher) => [matcher.id, matcher]));

    matchers = plugins.patterns().map((patterns) => {
      const matcher = compiled.get(patterns.id);

      return matcher?.revision === patterns.revision ? matcher : compile(patterns);
    });
  }

  update();
  plugins.onChange(update);

  return {
    match(url) {
      const fitting = matchers.filter(({ compiled }) => fits(compiled, url));

      return [
        ...fitting.filter(({ compiled }) => compiled.kind === 'patterns'),
        ...fitting.filter(({ compiled }) => compiled.kind === 'every-link'),
      ].map(({ id }) => id);
    },
  };
}

function compile({ id, revision, matches }: PluginPatterns): Matcher {
  const compiled: Compiled = matches.includes(EVERY_LINK)
    ? { kind: 'every-link' }
    : { kind: 'patterns', patterns: matches.map((pattern) => new URLPattern(pattern)) };

  return { id, revision, compiled };
}

function fits(compiled: Compiled, url: string): boolean {
  return compiled.kind === 'every-link' || compiled.patterns.some((pattern) => pattern.test(url));
}
