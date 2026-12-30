import { describe, expect, it } from 'vitest';

import { downloadRequestSchema, itemKeysSchema } from './downloads.js';

const request = {
  streams: [{ url: 'https://ia800.us.archive.org/x/film.mp4', headers: { Referer: 'https://archive.org/' } }],
  path: 'Films/A film.mp4',
  key: 'film-x',
  title: 'A film',
  thumbnail: 'https://archive.org/services/img/x',
};

describe('downloadRequestSchema', () => {
  it('accepts a request', () => {
    expect(downloadRequestSchema.parse(request)).toEqual(request);
  });

  it('accepts a stream and a path alone', () => {
    const bare = { streams: [{ url: 'https://a.org/x.mp4' }], path: 'x.mp4' };

    expect(downloadRequestSchema.parse(bare)).toEqual(bare);
  });

  it('accepts an HLS media playlist as a stream', () => {
    const streams = [{ url: 'https://a.org/x/index.m3u8', kind: 'hls' }];

    expect(downloadRequestSchema.safeParse({ ...request, streams }).success).toBe(true);
  });

  it.each(['../../.ssh/id_rsa', '/Users/someone/.zshrc', 'Films/../../outside.mp4', 'C:\\outside.exe', '.hidden'])(
    'refuses the path %j, which leaves the download folder or hides a file in it',
    (path) => {
      expect(downloadRequestSchema.safeParse({ ...request, path }).error?.issues).toMatchObject([{ path: ['path'] }]);
    }
  );

  it('takes one to four streams', () => {
    const stream = request.streams[0];

    expect(downloadRequestSchema.safeParse({ ...request, streams: Array(4).fill(stream) }).success).toBe(true);
    expect(downloadRequestSchema.safeParse({ ...request, streams: [] }).error?.issues).toMatchObject([
      { path: ['streams'] },
    ]);
    expect(downloadRequestSchema.safeParse({ ...request, streams: Array(5).fill(stream) }).error?.issues).toMatchObject(
      [{ path: ['streams'] }]
    );
  });

  it('saves one plain file under a path of any extension, or of none', () => {
    for (const path of ['Track.mp3', 'Page.html', 'Notes']) {
      expect(downloadRequestSchema.safeParse({ ...request, path }).success).toBe(true);
    }
  });

  it.each(['A film.mp4', 'A track.m4a', 'A film.mov', 'A film.mkv', 'A film.webm', 'A film.ts', 'Films/A film.MKV'])(
    'puts several streams together under the path %j, which names a container',
    (path) => {
      const streams = [{ url: 'https://a.org/video.mp4' }, { url: 'https://a.org/audio.m4a' }];

      expect(downloadRequestSchema.safeParse({ ...request, streams, path }).success).toBe(true);
    }
  );

  it.each(['A film.avi', 'A film', 'Films.mp4/A film', 'A film.mp4.part'])(
    'refuses several streams under the path %j, which names no container they are put together in',
    (path) => {
      const streams = [{ url: 'https://a.org/video.mp4' }, { url: 'https://a.org/audio.m4a' }];

      expect(downloadRequestSchema.safeParse({ ...request, streams, path }).error?.issues).toMatchObject([
        { path: ['path'], message: expect.stringMatching(/^Several streams, or an HLS stream, are put together/) },
      ]);
    }
  );

  it('puts an HLS stream together under a path that names a container, and refuses it under another', () => {
    const streams = [{ url: 'https://a.org/x/index.m3u8', kind: 'hls' }];

    expect(downloadRequestSchema.safeParse({ ...request, streams, path: 'A film.ts' }).success).toBe(true);
    expect(downloadRequestSchema.safeParse({ ...request, streams, path: 'A film.m3u8' }).error?.issues).toMatchObject([
      { path: ['path'] },
    ]);
  });

  it('puts one HLS stream into an MP3, and refuses several streams in one', () => {
    const hls = [{ url: 'https://a.org/x/index.m3u8', kind: 'hls' }];
    const two = [{ url: 'https://a.org/a.mp3' }, { url: 'https://a.org/b.mp3' }];

    expect(downloadRequestSchema.safeParse({ ...request, streams: hls, path: 'A track.mp3' }).success).toBe(true);
    expect(downloadRequestSchema.safeParse({ ...request, streams: two, path: 'A track.mp3' }).error?.issues).toEqual([
      expect.objectContaining({ path: ['streams'], message: 'An MP3 file holds one stream' }),
    ]);
  });

  describe('tags and a cover', () => {
    const tagged = {
      streams: [{ url: 'https://a.org/track.mp3' }],
      path: 'Album/01 Track.mp3',
      tags: {
        title: 'Ворон (The Raven) 🎵',
        artist: 'Edgar Allan Poe',
        album: 'The Raven',
        albumArtist: 'Edgar Allan Poe',
        track: { number: 1, total: 12 },
        disc: { number: 1 },
        date: '1845-01-29',
        genre: 'Speech',
        comment: 'Прочитано для LibriVox',
      },
      cover: 'https://a.org/cover.jpg',
    };

    it('accepts them', () => {
      expect(downloadRequestSchema.parse(tagged)).toEqual(tagged);
    });

    it.each(['A track.mp3', 'A track.m4a', 'A film.mp4', 'A film.mkv', 'A film.webm', 'A track.M4A'])(
      'writes tags into %j',
      (path) => {
        expect(downloadRequestSchema.safeParse({ ...tagged, path, cover: undefined }).success).toBe(true);
      }
    );

    it.each(['A film.mov', 'A film.ts', 'A track.flac', 'A track'])('refuses tags in %j', (path) => {
      expect(downloadRequestSchema.safeParse({ ...tagged, path, cover: undefined }).error?.issues).toEqual([
        expect.objectContaining({ path: ['path'], message: expect.stringMatching(/^Tags are written into a file/) }),
      ]);
    });

    it.each(['A track.mp3', 'A track.m4a'])('writes a cover into %j', (path) => {
      expect(downloadRequestSchema.safeParse({ ...tagged, path, tags: undefined }).success).toBe(true);
    });

    it.each(['A film.mp4', 'A film.mkv', 'A film.webm', 'A film.mov', 'A film.ts', 'A track.flac'])(
      'refuses a cover in %j',
      (path) => {
        expect(downloadRequestSchema.safeParse({ ...tagged, path, tags: undefined }).error?.issues).toEqual([
          expect.objectContaining({
            path: ['path'],
            message: expect.stringMatching(/^A cover is written into a file/),
          }),
        ]);
      }
    );

    it('refuses tags with no tag in them', () => {
      for (const tags of [{}, { title: undefined }]) {
        expect(downloadRequestSchema.safeParse({ ...tagged, tags }).error?.issues).toMatchObject([
          { path: ['tags'], message: 'Tags hold at least one tag' },
        ]);
      }
    });

    it('refuses a tag the host does not write', () => {
      const tags = { title: 'A title', composer: 'A composer' };

      expect(downloadRequestSchema.safeParse({ ...tagged, tags }).error?.issues).toMatchObject([
        { path: ['tags'], code: 'unrecognized_keys', keys: ['composer'] },
      ]);
    });

    it.each(['title', 'artist', 'album', 'albumArtist', 'genre', 'comment'])(
      'takes a %s of 1 to 300 characters',
      (field) => {
        const tags = (text: string) => ({ ...tagged, tags: { [field]: text } });

        expect(downloadRequestSchema.safeParse(tags('x'.repeat(300))).success).toBe(true);

        for (const text of ['', 'x'.repeat(301)]) {
          expect(downloadRequestSchema.safeParse(tags(text)).error?.issues).toMatchObject([{ path: ['tags', field] }]);
        }
      }
    );

    it.each(['A\0title', 'A\ntitle', 'A\ttitle', 'A\u007ftitle', 'A \ud800 title', 'A \udfff title'])(
      'refuses the tag %j, which holds a control character or a lone surrogate',
      (title) => {
        expect(downloadRequestSchema.safeParse({ ...tagged, tags: { title } }).error?.issues).toMatchObject([
          { path: ['tags', 'title'], message: 'A tag holds no control character or lone surrogate' },
        ]);
      }
    );

    it('refuses a comment of several lines, as any tag', () => {
      const tags = { comment: 'Read for LibriVox\nin 2017' };

      expect(downloadRequestSchema.safeParse({ ...tagged, tags }).error?.issues).toMatchObject([
        { path: ['tags', 'comment'], message: 'A tag holds no control character or lone surrogate' },
      ]);
    });

    it.each([
      [{ number: 1 }, true],
      [{ number: 65_535, total: 65_535 }, true],
      [{ number: 0 }, false],
      [{ number: 65_536 }, false],
      [{ number: 1.5 }, false],
      [{ number: 1, total: 0 }, false],
      [{ total: 12 }, false],
      [{ number: 1, side: 'A' }, false],
    ])('takes the track and the disc %j: %s', (position, accepted) => {
      for (const field of ['track', 'disc']) {
        expect(downloadRequestSchema.safeParse({ ...tagged, tags: { [field]: position } }).success).toBe(accepted);
      }
    });

    it.each(['1845', '1845-01-29', '2024-02-29', '0001'])('takes the date %j', (date) => {
      expect(downloadRequestSchema.safeParse({ ...tagged, tags: { date } }).success).toBe(true);
    });

    it.each(['1845-01', '1845-13-01', '1845-02-29', '2023-02-29', '845', '18450', '1845-01-29T00:00:00Z', ' 1845'])(
      'refuses the date %j',
      (date) => {
        expect(downloadRequestSchema.safeParse({ ...tagged, tags: { date } }).error?.issues).toMatchObject([
          { path: ['tags', 'date'], message: 'A date is a year, YYYY, or a day of the calendar, YYYY-MM-DD' },
        ]);
      }
    );

    it('takes a cover address of at most 8192 characters, and only an http or https one', () => {
      const cover = `https://a.org/${'x'.repeat(8192 - 14)}`;

      expect(downloadRequestSchema.safeParse({ ...tagged, cover }).success).toBe(true);

      for (const refused of [`${cover}x`, 'data:image/png;base64,AAAA', 'file:///cover.jpg']) {
        expect(downloadRequestSchema.safeParse({ ...tagged, cover: refused }).error?.issues).toMatchObject([
          { path: ['cover'] },
        ]);
      }
    });
  });

  it('refuses a post-processing step', () => {
    expect(
      downloadRequestSchema.safeParse({ ...request, postprocess: { op: 'merge', container: 'mp4' } }).success
    ).toBe(false);
  });

  it('refuses a stream with a Cookie header', () => {
    const streams = [{ url: 'https://a.org/x.mp4', headers: { Cookie: 'session=1' } }];

    expect(downloadRequestSchema.safeParse({ ...request, streams }).error?.issues).toMatchObject([
      { path: ['streams', 0, 'headers', 'Cookie'] },
    ]);
  });

  it.each(['file:///etc/passwd', 'ftp://a.org/x.mp4', 'a.org/x.mp4'])('refuses the stream address %j', (url) => {
    expect(downloadRequestSchema.safeParse({ ...request, streams: [{ url }] }).success).toBe(false);
  });

  it('refuses a kind of stream the host does not fetch', () => {
    const streams = [{ url: 'https://a.org/x.mpd', kind: 'dash' }];

    expect(downloadRequestSchema.safeParse({ ...request, streams }).success).toBe(false);
  });

  it.each([
    ['key', ''],
    ['title', ''],
    ['thumbnail', 'data:image/png;base64,AAAA'],
  ])('refuses the %s %j', (field, value) => {
    expect(downloadRequestSchema.safeParse({ ...request, [field]: value }).error?.issues).toMatchObject([
      { path: [field] },
    ]);
  });

  it.each([
    ['key', 200],
    ['title', 300],
    ['thumbnail', 8192],
  ])('takes a %s of at most %i characters', (field, length) => {
    const value = field === 'thumbnail' ? `https://a.org/${'x'.repeat(length - 14)}` : 'x'.repeat(length);

    expect(downloadRequestSchema.safeParse({ ...request, [field]: value }).success).toBe(true);
    expect(downloadRequestSchema.safeParse({ ...request, [field]: `${value}x` }).error?.issues).toMatchObject([
      { path: [field] },
    ]);
  });

  it('takes a stream address of at most 8192 characters', () => {
    const url = `https://a.org/${'x'.repeat(8192 - 14)}`;

    expect(downloadRequestSchema.safeParse({ ...request, streams: [{ url }] }).success).toBe(true);
    expect(downloadRequestSchema.safeParse({ ...request, streams: [{ url: `${url}x` }] }).error?.issues).toMatchObject([
      { path: ['streams', 0, 'url'] },
    ]);
  });
});

describe('itemKeysSchema', () => {
  it('takes at most 1000 keys', () => {
    const keys = Array.from({ length: 1000 }, (_, index) => `key-${index}`);

    expect(itemKeysSchema.safeParse(keys).success).toBe(true);
    expect(itemKeysSchema.safeParse([...keys, 'one more']).success).toBe(false);
  });

  it('refuses an empty key and a key longer than 200 characters', () => {
    expect(itemKeysSchema.safeParse(['']).error?.issues).toMatchObject([{ path: [0] }]);
    expect(itemKeysSchema.safeParse(['a', 'x'.repeat(201)]).error?.issues).toMatchObject([{ path: [1] }]);
  });
});
