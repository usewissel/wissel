import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { fileKey } from '../src/keys';

describe('fileKey', () => {
  it('joins the identifier and the name while they fit in an item key', async () => {
    await expect(fileKey('AboutBan1935', 'AboutBan1935.mp4')).resolves.toBe('AboutBan1935/AboutBan1935.mp4');
  });

  it('takes the SHA-256 of a name too long for an item key, the same for the same name', async () => {
    const identifier = 'i'.repeat(100);
    const name = `disc 1/${'n'.repeat(300)}.flac`;
    const key = await fileKey(identifier, name);

    expect(key).toBe(`${identifier}/${createHash('sha256').update(name).digest('hex')}`);
    expect(key.length).toBeLessThanOrEqual(200);
    await expect(fileKey(identifier, name)).resolves.toBe(key);
  });
});
