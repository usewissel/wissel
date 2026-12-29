/**
 * The sign-in page among `pages`, those a manifest declares, that a plugin asks for with `page`: the page that is the
 * same address once both are written as `URL` writes them, or the first of `pages` when the plugin names none.
 * `undefined` when `pages` is empty or `page` is none of them.
 */
export function signInPage(pages: readonly string[], page?: string): string | undefined {
  if (page === undefined) {
    return pages[0];
  }

  const asked = URL.parse(page)?.href;

  return asked === undefined ? undefined : pages.find((candidate) => URL.parse(candidate)?.href === asked);
}
