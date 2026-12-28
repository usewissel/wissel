import { describe, expect, it } from 'vitest';

import { filePath } from '../src/paths';

describe('filePath', () => {
  it("puts a file in the folder, keeping the folders of its name and the extension of the file's", () => {
    expect(filePath('A Concert', 'disc 1/01 - Intro.flac')).toBe('A Concert/disc 1/01 - Intro.flac');
  });

  it('makes every segment one every desktop system takes', () => {
    expect(filePath('AC/DC: Live?', 'Track <1>.mp3')).toBe('AC_DC_ Live_/Track _1_.mp3');
    expect(filePath('  A title.  ', 'notes')).toBe('A title/notes');
  });
});
