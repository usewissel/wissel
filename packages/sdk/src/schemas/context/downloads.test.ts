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
