/** The most characters an item key holds. */
const MAX_KEY_LENGTH = 200;

/**
 * The item key of the file `name` of the item `identifier`, by which the history tells which files were downloaded:
 * the two joined by a slash while that fits in an item key, and otherwise the identifier, a slash and the SHA-256 of
 * the name in hex, which an identifier of at most 100 characters keeps within it.
 */
export async function fileKey(identifier: string, name: string): Promise<string> {
  const key = `${identifier}/${name}`;

  if (key.length <= MAX_KEY_LENGTH) {
    return key;
  }

  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(name));

  return `${identifier}/${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
