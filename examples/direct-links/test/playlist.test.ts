import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { readPlaylist } from '../src/playlist';

const APPLE = 'https://devstreaming-cdn.apple.com/videos/streaming/examples/img_bipbop_adv_example_fmp4/';
const MUX = 'https://test-streams.mux.dev/x36xhzz/';

/** The text of the fixture `name`, a playlist recorded as a site served it. */
function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
}

describe('readPlaylist', () => {
  it('reads the variants of a master playlist and its audio renditions, addresses resolved against its own', () => {
    const playlist = readPlaylist(fixture('apple-master.m3u8'), `${APPLE}master.m3u8`);

    expect(playlist).toMatchObject({ kind: 'master', variables: false });
    expect(playlist?.kind === 'master' && playlist.variants).toHaveLength(24);
    expect(playlist?.kind === 'master' && playlist.variants[0]).toEqual({
      url: `${APPLE}v5/prog_index.m3u8`,
      bandwidth: 2168183,
      width: 960,
      height: 540,
      frameRate: 60,
      codecs: ['avc1.640020', 'mp4a.40.2'],
      audio: 'aud1',
    });
    expect(playlist?.kind === 'master' && playlist.audio).toEqual([
      { group: 'aud1', url: `${APPLE}a1/prog_index.m3u8`, default: true },
      { group: 'aud2', url: `${APPLE}a2/prog_index.m3u8`, default: true },
      { group: 'aud3', url: `${APPLE}a3/prog_index.m3u8`, default: true },
    ]);
  });

  it('reads a master playlist whose variants carry their audio, with no frame rate and only a BANDWIDTH', () => {
    const playlist = readPlaylist(fixture('mux-master.m3u8'), `${MUX}x36xhzz.m3u8`);

    expect(playlist?.kind === 'master' && playlist.audio).toEqual([]);
    expect(playlist?.kind === 'master' && playlist.variants.map(({ height }) => height)).toEqual([
      720, 184, 288, 480, 1080,
    ]);
    expect(playlist?.kind === 'master' && playlist.variants[0]).toEqual({
      url: `${MUX}url_0/193039199_mp4_h264_aac_hd_7.m3u8`,
      bandwidth: 2149280,
      width: 1280,
      height: 720,
      codecs: ['mp4a.40.2', 'avc1.64001f'],
    });
  });

  it('tells a media playlist that has ended from one that has not, a live one', () => {
    const media = fixture('apple-media.m3u8');

    expect(readPlaylist(media, `${APPLE}v2/prog_index.m3u8`)).toEqual({ kind: 'media', ended: true, audioOnly: false });
    expect(readPlaylist(media.replace('#EXT-X-ENDLIST', ''), `${APPLE}v2/prog_index.m3u8`)).toMatchObject({
      ended: false,
    });
  });

  it('tells a media playlist of packed audio, with a byte-order mark and CRLF line ends', () => {
    const text =
      '\uFEFF#EXTM3U\r\n#EXT-X-TARGETDURATION:10\r\n#EXTINF:10,\r\nsegment0.aac\r\n#EXTINF:10,\r\nsegment1.AAC?t=1\r\n';

    expect(readPlaylist(text, 'https://cdn.example.com/audio/index.m3u8')).toEqual({
      kind: 'media',
      ended: false,
      audioOnly: true,
    });
  });

  it('tells a plain M3U list of files, which has no target duration', () => {
    const text = '#EXTM3U\n#EXTINF:215,Artist - Track\nhttps://radio.example/track.mp3\n';

    expect(readPlaylist(text, 'https://radio.example/list.m3u')).toEqual({ kind: 'list' });
  });

  it('tells a master playlist that defines variables, and leaves out a variant that is not http or https', () => {
    const text = [
      '#EXTM3U',
      '#EXT-X-DEFINE:NAME="host",VALUE="cdn.example.com"',
      '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720',
      'ftp://cdn.example.com/720.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=500000,RESOLUTION=640x360',
      '360.m3u8',
    ].join('\n');

    expect(readPlaylist(text, 'https://cdn.example.com/master.m3u8')).toEqual({
      kind: 'master',
      variants: [{ url: 'https://cdn.example.com/360.m3u8', bandwidth: 500000, width: 640, height: 360, codecs: [] }],
      audio: [],
      variables: true,
    });
  });

  it('reads nothing that is not an M3U playlist', () => {
    expect(readPlaylist('<!doctype html><title>Not found</title>', 'https://cdn.example.com/x.m3u8')).toBeUndefined();
  });
});
