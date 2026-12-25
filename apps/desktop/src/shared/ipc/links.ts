/** The longest link Wissel takes, in characters, as its `href` reads. */
export const MAX_LINK_LENGTH = 8192;

/**
 * What the user entered, read as a link: nothing; a link, the first of `count` links if the text holds several; text
 * that is not a link; or a link longer than `MAX_LINK_LENGTH`.
 */
export type EnteredLink =
  { kind: 'empty' } | { kind: 'link'; url: string; count: number } | { kind: 'not-a-link' } | { kind: 'too-long' };

type WordRead = { kind: 'link'; url: string } | { kind: 'not-a-link' } | { kind: 'too-long' };

/**
 * Reads `text`, as the user entered it, as a link. The text is split on whitespace, and every word in it must be a
 * link: an `http:` or `https:` URL, or a word with no scheme that is one once `https://` is put before it and its host
 * has a dot in its name. The link is its `href`, and the first of several is the one read.
 */
export function parseLink(text: string): EnteredLink {
  const words = text.split(/\s+/).filter((word) => word !== '');

  if (words.length === 0) {
    return { kind: 'empty' };
  }

  const urls: string[] = [];

  for (const word of words) {
    const read = readWord(word);

    if (read.kind !== 'link') {
      return read;
    }

    urls.push(read.url);
  }

  return { kind: 'link', url: urls[0], count: urls.length };
}

/** Whether `text` is an absolute `http:` or `https:` URL. */
export function isWebLink(text: string): boolean {
  const url = URL.parse(text);

  return url !== null && isWebUrl(url);
}

function readWord(word: string): WordRead {
  const parsed = URL.parse(word);

  if (parsed) {
    return isWebUrl(parsed) ? linkRead(parsed) : { kind: 'not-a-link' };
  }

  const prefixed = URL.parse(`https://${word}`);

  return prefixed?.hostname.includes('.') ? linkRead(prefixed) : { kind: 'not-a-link' };
}

function linkRead({ href }: URL): WordRead {
  return href.length > MAX_LINK_LENGTH ? { kind: 'too-long' } : { kind: 'link', url: href };
}

function isWebUrl(url: URL): boolean {
  return url.protocol === 'http:' || url.protocol === 'https:';
}
