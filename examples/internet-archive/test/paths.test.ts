import { describe, expect, it } from 'vitest';

import { filePath } from '../src/paths';

describe('filePath', () => {
  it("puts a file in the folder, keeping the folders of its name and the extension of the file's", () => {
    expect(filePath('A Concert', 'disc 1/01 - Intro.flac')).toBe('A Concert/disc 1/01 - Intro.flac');
  });

  it('puts a file in no folder when given none', () => {
    expect(filePath(undefined, 'AboutBan1935.mp4')).toBe('AboutBan1935.mp4');
  });

  it('makes every segment one every desktop system takes', () => {
    expect(filePath('AC/DC: Live?', 'Track <1>.mp3')).toBe('AC_DC_ Live_/Track _1_.mp3');
    expect(filePath('  A title.  ', 'notes')).toBe('A title/notes');
  });

  it('cuts the longest segment, of the file its stem, until the path fits in 512 bytes, between characters', () => {
    const path = filePath('я'.repeat(127), `${'b'.repeat(250)}/${'c'.repeat(240)}.flac`);
    const [folder, middle, file] = path.split('/');

    expect(new TextEncoder().encode(path).length).toBeLessThanOrEqual(512);
    expect(file).toMatch(/^c+\.flac$/);
    expect(folder).toMatch(/^я+$/);
    expect([folder, middle, file].every((segment) => segment.length > 0)).toBe(true);
  });

  it('leaves a path that fits as it is', () => {
    const path = filePath('a'.repeat(255), `${'b'.repeat(250)}.flac`);

    expect(path).toBe(`${'a'.repeat(255)}/${'b'.repeat(250)}.flac`);
    expect(new TextEncoder().encode(path).length).toBe(511);
  });
});
