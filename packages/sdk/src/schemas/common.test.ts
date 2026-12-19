import { describe, expect, it } from 'vitest';

import { relativePathSchema } from './common.js';

describe('relativePathSchema', () => {
  it('accepts a path inside the folder', () => {
    expect(relativePathSchema.parse('Archive/video.mp4')).toBe('Archive/video.mp4');
  });

  it('refuses a path that climbs out of the folder, saying why', () => {
    const result = relativePathSchema.safeParse('../outside.mp4');

    expect(result.success).toBe(false);
    expect(result.error?.issues).toMatchObject([{ message: 'A segment of the path starts with a dot' }]);
  });

  it('refuses what is not a string', () => {
    expect(relativePathSchema.safeParse(42).success).toBe(false);
  });
});
