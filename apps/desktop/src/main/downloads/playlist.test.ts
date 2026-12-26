import { describe, expect, it } from 'vitest';

import { MAX_SEGMENTS, parsePlaylist, PlaylistError } from './playlist';

/** The address the request of the playlist reached, which relative addresses are resolved against. */
const ADDRESS = 'https://cdn.archive.org/films/a/prog_index.m3u8';

/** A playlist of `lines`, one to a line, after `#EXTM3U`. */
function playlist(...lines: string[]): string {
  return ['#EXTM3U', ...lines].join('\n');
}

/** What `parsePlaylist` throws for `text`. */
function refusal(text: string): unknown {
  try {
    parsePlaylist(text, ADDRESS);
  } catch (error) {
    return error;
  }

  throw new Error('Nothing was thrown');
}

/** The IV of the media sequence number `sequence`, as 16 bytes. */
function sequenceIv(sequence: number): Uint8Array {
  const iv = new Uint8Array(16);

  iv[15] = sequence;

  return iv;
}

describe('parsePlaylist', () => {
  it('reads the segments of a media playlist, resolved against its address, and how long it plays', () => {
    expect(
      parsePlaylist(
        playlist(
          '#EXT-X-VERSION:3',
          '#EXT-X-TARGETDURATION:6',
          '#EXT-X-MEDIA-SEQUENCE:0',
          '#EXT-X-PLAYLIST-TYPE:VOD',
          '#EXTINF:6.00000,\t',
          '#EXT-X-BITRATE:377',
          'fileSequence0.ts',
          '#EXTINF:5.5,A title, with a comma',
          '../b/fileSequence1.ts?token=1',
          '#EXTINF:4,',
          'https://other.archive.org/fileSequence2.ts',
          '#EXT-X-ENDLIST'
        ),
        ADDRESS
      )
    ).toEqual({
      segments: [
        { url: 'https://cdn.archive.org/films/a/fileSequence0.ts' },
        { url: 'https://cdn.archive.org/films/b/fileSequence1.ts?token=1' },
        { url: 'https://other.archive.org/fileSequence2.ts' },
      ],
      duration: 15.5,
    });
  });

  it('reads a playlist with a byte order mark, Windows line breaks and blank lines', () => {
    expect(parsePlaylist('\uFEFF#EXTM3U\r\n\r\n#EXTINF:6,\r\n0.ts\r\n#EXT-X-ENDLIST\r\n', ADDRESS).segments).toEqual([
      { url: 'https://cdn.archive.org/films/a/0.ts' },
    ]);
  });

  it('reads the initialisation segment of fMP4 and the byte ranges of one resource', () => {
    expect(
      parsePlaylist(
        playlist(
          '#EXT-X-MAP:URI="main.mp4",BYTERANGE="719@0"',
          '#EXTINF:6,',
          '#EXT-X-BYTERANGE:274201@719',
          'main.mp4',
          '#EXTINF:6,',
          '#EXT-X-BYTERANGE:280451',
          'main.mp4',
          '#EXT-X-ENDLIST'
        ),
        ADDRESS
      )
    ).toEqual({
      map: { url: 'https://cdn.archive.org/films/a/main.mp4', range: { offset: 0, length: 719 } },
      segments: [
        { url: 'https://cdn.archive.org/films/a/main.mp4', range: { offset: 719, length: 274201 } },
        { url: 'https://cdn.archive.org/films/a/main.mp4', range: { offset: 274920, length: 280451 } },
      ],
      duration: 12,
    });
  });

  it('takes an initialisation segment that is the whole of its resource, and one repeated as it was', () => {
    expect(
      parsePlaylist(
        playlist(
          '#EXT-X-MAP:URI="init.mp4"',
          '#EXTINF:6,',
          '0.m4s',
          '#EXT-X-MAP:URI="init.mp4"',
          '#EXTINF:6,',
          '1.m4s',
          '#EXT-X-ENDLIST'
        ),
        ADDRESS
      ).map
    ).toEqual({ url: 'https://cdn.archive.org/films/a/init.mp4' });
  });

  it('starts a byte range with no offset at 0 when no segment comes before it', () => {
    expect(
      parsePlaylist(playlist('#EXTINF:6,', '#EXT-X-BYTERANGE:100', 'all.ts', '#EXT-X-ENDLIST'), ADDRESS).segments
    ).toEqual([{ url: 'https://cdn.archive.org/films/a/all.ts', range: { offset: 0, length: 100 } }]);
  });

  it('gives each segment encrypted with AES-128 its key, and the IV the key gives', () => {
    const { segments } = parsePlaylist(
      playlist(
        '#EXT-X-KEY:METHOD=AES-128,URI="https://keys.archive.org/k?id=1",IV=0x1f',
        '#EXTINF:6,',
        '0.ts',
        '#EXT-X-KEY:METHOD=AES-128,URI="key2",IV=0X000102030405060708090A0B0C0D0E0F,KEYFORMAT="identity"',
        '#EXTINF:6,',
        '1.ts',
        '#EXT-X-KEY:METHOD=NONE',
        '#EXTINF:6,',
        '2.ts',
        '#EXT-X-ENDLIST'
      ),
      ADDRESS
    );

    expect(segments).toEqual([
      {
        url: 'https://cdn.archive.org/films/a/0.ts',
        key: { url: 'https://keys.archive.org/k?id=1', iv: Uint8Array.from([...Array(15).fill(0), 0x1f]) },
      },
      {
        url: 'https://cdn.archive.org/films/a/1.ts',
        key: {
          url: 'https://cdn.archive.org/films/a/key2',
          iv: Uint8Array.from(Array.from({ length: 16 }, (_, i) => i)),
        },
      },
      { url: 'https://cdn.archive.org/films/a/2.ts' },
    ]);
  });

  it('gives a segment whose key has no IV its media sequence number for one', () => {
    const { segments } = parsePlaylist(
      playlist(
        '#EXT-X-MEDIA-SEQUENCE:7',
        '#EXT-X-KEY:METHOD=AES-128,URI="key"',
        '#EXTINF:6,',
        '0.ts',
        '#EXTINF:6,',
        '1.ts',
        '#EXT-X-ENDLIST'
      ),
      ADDRESS
    );

    expect(segments.map((segment) => segment.key?.iv)).toEqual([sequenceIv(7), sequenceIv(8)]);
  });

  it('gives an initialisation segment after a key that key, with the IV it gives', () => {
    const { map, segments } = parsePlaylist(
      playlist(
        '#EXT-X-KEY:METHOD=AES-128,URI="key",IV=0x2a',
        '#EXT-X-MAP:URI="init.mp4"',
        '#EXTINF:6,',
        '0.m4s',
        '#EXT-X-ENDLIST'
      ),
      ADDRESS
    );
    const key = { url: 'https://cdn.archive.org/films/a/key', iv: Uint8Array.from([...Array(15).fill(0), 0x2a]) };

    expect(map).toEqual({ url: 'https://cdn.archive.org/films/a/init.mp4', key });
    expect(segments).toEqual([{ url: 'https://cdn.archive.org/films/a/0.m4s', key }]);
  });

  it('leaves an initialisation segment before the first key unencrypted', () => {
    const { map, segments } = parsePlaylist(
      playlist(
        '#EXT-X-MAP:URI="init.mp4"',
        '#EXT-X-KEY:METHOD=AES-128,URI="key",IV=0x2a',
        '#EXTINF:6,',
        '0.m4s',
        '#EXT-X-ENDLIST'
      ),
      ADDRESS
    );

    expect(map).toEqual({ url: 'https://cdn.archive.org/films/a/init.mp4' });
    expect(segments[0].key).toBeDefined();
  });

  it('gives an initialisation segment under a key with no IV the media sequence number of the first segment', () => {
    const { map, segments } = parsePlaylist(
      playlist(
        '#EXT-X-MEDIA-SEQUENCE:5',
        '#EXT-X-KEY:METHOD=AES-128,URI="key"',
        '#EXT-X-MAP:URI="init.mp4",BYTERANGE="719@0"',
        '#EXTINF:6,',
        '0.m4s',
        '#EXTINF:6,',
        '1.m4s',
        '#EXT-X-ENDLIST'
      ),
      ADDRESS
    );

    expect(map).toEqual({
      url: 'https://cdn.archive.org/films/a/init.mp4',
      range: { offset: 0, length: 719 },
      key: { url: 'https://cdn.archive.org/films/a/key', iv: sequenceIv(5) },
    });
    expect(segments.map((segment) => segment.key?.iv)).toEqual([sequenceIv(5), sequenceIv(6)]);
  });

  it('passes over the tags it does not need, discontinuities and comments included', () => {
    expect(
      parsePlaylist(
        playlist(
          '#EXT-X-INDEPENDENT-SEGMENTS',
          '# a comment',
          '#EXTINF:6,',
          '0.ts',
          '#EXT-X-DISCONTINUITY',
          '#EXT-X-PROGRAM-DATE-TIME:2026-12-26T10:00:00Z',
          '#EXTINF:6,',
          'ad.ts',
          '#EXT-X-ENDLIST'
        ),
        ADDRESS
      ).segments
    ).toHaveLength(2);
  });

  it.each([
    ['#EXT-X-STREAM-INF:BANDWIDTH=263851,RESOLUTION=416x234', 'gear1/prog_index.m3u8'],
    ['#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",URI="a1/prog_index.m3u8"', '#EXT-X-ENDLIST'],
    ['#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=28451,URI="gear1/iframe_index.m3u8"', '#EXT-X-ENDLIST'],
  ])('refuses a master playlist, which has %s', (...lines) => {
    expect(refusal(playlist(...lines))).toMatchObject({
      reason: 'master',
      message: expect.stringMatching(/is a master playlist/),
    });
  });

  it.each([
    ['a live stream', ['#EXTINF:6,', '0.ts']],
    ['an event still written', ['#EXT-X-PLAYLIST-TYPE:EVENT', '#EXTINF:6,', '0.ts']],
  ])('refuses %s, which has no #EXT-X-ENDLIST', (_, lines) => {
    expect(refusal(playlist(...lines))).toMatchObject({ reason: 'live' });
  });

  it.each([
    ['#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://key"', /encrypted with SAMPLE-AES/],
    ['#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,URI="key"', /encrypted with SAMPLE-AES-CTR/],
    ['#EXT-X-KEY:METHOD=AES-128,URI="skd://k",KEYFORMAT="com.apple.streamingkeydelivery"', /in the format com\.apple/],
  ])('refuses a playlist encrypted otherwise than with AES-128 in the identity format: %s', (tag, message) => {
    expect(refusal(playlist(tag, '#EXTINF:6,', '0.ts', '#EXT-X-ENDLIST'))).toMatchObject({
      reason: 'encrypted',
      message: expect.stringMatching(message),
    });
  });

  it.each([
    ['no #EXTM3U', '#EXTINF:6,\n0.ts\n#EXT-X-ENDLIST', /is not an HLS playlist/],
    ['no segment', playlist('#EXT-X-ENDLIST'), /holds no segment/],
    ['a segment with no #EXTINF', playlist('0.ts', '#EXT-X-ENDLIST'), /no #EXTINF/],
    ['a duration that is no number', playlist('#EXTINF:six,', '0.ts', '#EXT-X-ENDLIST'), /the duration six/],
    ['no duration', playlist('#EXTINF:,', '0.ts', '#EXT-X-ENDLIST'), /the duration ,/],
    ['a negative duration', playlist('#EXTINF:-1,', '0.ts', '#EXT-X-ENDLIST'), /the duration -1/],
    ['a key with no URI', playlist('#EXT-X-KEY:METHOD=AES-128', '#EXTINF:6,', '0.ts', '#EXT-X-ENDLIST'), /no URI/],
    [
      'an IV of more than 128 bits',
      playlist(`#EXT-X-KEY:METHOD=AES-128,URI="k",IV=0x${'0'.repeat(33)}`, '#EXTINF:6,', '0.ts', '#EXT-X-ENDLIST'),
      /the IV/,
    ],
    [
      'variables',
      playlist('#EXT-X-DEFINE:NAME="host",VALUE="a.org"', '#EXTINF:6,', '0.ts', '#EXT-X-ENDLIST'),
      /EXT-X-DEFINE/,
    ],
    ['a gap', playlist('#EXTINF:6,', '#EXT-X-GAP', '0.ts', '#EXT-X-ENDLIST'), /EXT-X-GAP/],
    [
      'a byte range that is no number',
      playlist('#EXTINF:6,', '#EXT-X-BYTERANGE:a@0', '0.ts', '#EXT-X-ENDLIST'),
      /a for a byte range/,
    ],
    [
      'a byte range that continues another resource',
      playlist(
        '#EXTINF:6,',
        '#EXT-X-BYTERANGE:10@0',
        'a.ts',
        '#EXTINF:6,',
        '#EXT-X-BYTERANGE:10',
        'b.ts',
        '#EXT-X-ENDLIST'
      ),
      /continues the byte range of another resource/,
    ],
    [
      'a byte range that continues a whole segment',
      playlist('#EXTINF:6,', 'a.ts', '#EXTINF:6,', '#EXT-X-BYTERANGE:10', 'a.ts', '#EXT-X-ENDLIST'),
      /after a segment that is no byte range/,
    ],
    [
      'an initialisation segment that changes',
      playlist(
        '#EXT-X-MAP:URI="init1.mp4"',
        '#EXTINF:6,',
        '0.m4s',
        '#EXT-X-MAP:URI="init2.mp4"',
        '#EXTINF:6,',
        '1.m4s',
        '#EXT-X-ENDLIST'
      ),
      /changes its initialisation segment/,
    ],
    [
      'an initialisation segment after a segment',
      playlist('#EXTINF:6,', '0.ts', '#EXT-X-MAP:URI="init.mp4"', '#EXTINF:6,', '1.m4s', '#EXT-X-ENDLIST'),
      /changes its initialisation segment/,
    ],
  ])('refuses a playlist with %s as invalid', (_, text, message) => {
    expect(refusal(text)).toMatchObject({ reason: 'invalid', message: expect.stringMatching(message) });
  });

  it.each(['data:video/mp2t;base64,AAAA', 'file:///etc/passwd', 'ftp://archive.org/0.ts', 'skd://key'])(
    'refuses a segment or a key at %s, which is no http: or https: address',
    (address) => {
      expect(refusal(playlist('#EXTINF:6,', address, '#EXT-X-ENDLIST'))).toMatchObject({ reason: 'invalid' });
      expect(
        refusal(playlist(`#EXT-X-KEY:METHOD=AES-128,URI="${address}"`, '#EXTINF:6,', '0.ts', '#EXT-X-ENDLIST'))
      ).toMatchObject({ reason: 'invalid' });
    }
  );

  it('takes an address of at most 8192 characters', () => {
    const address = `https://a.org/${'x'.repeat(8192 - 14)}`;

    expect(parsePlaylist(playlist('#EXTINF:6,', address, '#EXT-X-ENDLIST'), ADDRESS).segments).toHaveLength(1);
    expect(refusal(playlist('#EXTINF:6,', `${address}x`, '#EXT-X-ENDLIST'))).toMatchObject({ reason: 'invalid' });
  });

  it(`takes at most ${MAX_SEGMENTS} segments, and refuses more as too large`, () => {
    const segments = (count: number) => Array.from({ length: count }, (_, index) => `#EXTINF:1,\n${index}.ts`);

    expect(parsePlaylist(playlist(...segments(MAX_SEGMENTS), '#EXT-X-ENDLIST'), ADDRESS).segments).toHaveLength(
      MAX_SEGMENTS
    );
    expect(refusal(playlist(...segments(MAX_SEGMENTS + 1), '#EXT-X-ENDLIST'))).toMatchObject({
      reason: 'too-large',
    });
  });

  it('refuses short addresses that come to more than 32 MiB once resolved against a long address of the playlist', () => {
    const long = `https://cdn.archive.org/${'p'.repeat(8000)}/index.m3u8`;
    const lines = Array.from({ length: 4500 }, (_, index) => `#EXTINF:1,\ns${index}`);

    expect(parsePlaylist(playlist(...lines, '#EXT-X-ENDLIST'), ADDRESS).segments).toHaveLength(4500);
    expect(() => parsePlaylist(playlist(...lines, '#EXT-X-ENDLIST'), long)).toThrow(
      expect.objectContaining({ reason: 'too-large', message: expect.stringMatching(/more than 32 MiB/) })
    );
  });

  it('counts a key that many segments share once', () => {
    const key = `#EXT-X-KEY:METHOD=AES-128,URI="https://keys.archive.org/${'k'.repeat(8000)}"`;
    const lines = Array.from({ length: 4500 }, (_, index) => `#EXTINF:1,\ns${index}`);

    expect(parsePlaylist(playlist(key, ...lines, '#EXT-X-ENDLIST'), ADDRESS).segments).toHaveLength(4500);
  });

  it('refuses with a PlaylistError', () => {
    expect(refusal(playlist('#EXT-X-ENDLIST'))).toBeInstanceOf(PlaylistError);
  });
});
