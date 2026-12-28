import { createTestContext } from '@wissel/sdk/testing';
import { describe, expect, it } from 'vitest';

import en from '../public/locales/en.json';
import ru from '../public/locales/ru.json';
import manifest from '../public/manifest.json';
import { readPlaylist } from '../src/playlist';
import { variantOptions } from '../src/variants';

/** The options of the master playlist `lines` offers, in the language `locale`. */
function optionsOf(lines: string[], locale = 'en') {
  const playlist = readPlaylist(['#EXTM3U', ...lines].join('\n'), 'https://cdn.example.com/master.m3u8');

  if (playlist?.kind !== 'master') {
    throw new Error('The test gave no master playlist');
  }

  const { ctx } = createTestContext({ manifest, locales: { en, ru }, locale });

  return variantOptions(playlist.variants, playlist.audio, ctx);
}

/** `mbps` written as a rate in `locale`, as the options write a bandwidth. */
function rate(locale: string, value: number, unit = 'megabit-per-second', digits = 1): string {
  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: digits }).format(value);
}

describe('variantOptions', () => {
  it('offers audio alone from the best variant of audio alone, with its bitrate, in an M4A file for AAC', () => {
    const options = optionsOf([
      '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2"',
      '720.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.5"',
      'audio-64.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=128000,CODECS="mp4a.40.2"',
      'audio-128.m3u8',
    ]);

    expect(options.at(-1)).toEqual({
      id: 'audio',
      label: 'Audio only',
      details: `AAC · ${rate('en', 128, 'kilobit-per-second', 0)}`,
      streams: [{ url: 'https://cdn.example.com/audio-128.m3u8', kind: 'hls' }],
      container: '.m4a',
    });
  });

  it('names a video variant with no resolution by its bitrate, and offers no audio alone it has no stream of', () => {
    expect(optionsOf(['#EXT-X-STREAM-INF:BANDWIDTH=2500000', 'video.m3u8'], 'ru')).toEqual([
      {
        id: '2500k',
        label: '2500k',
        details: rate('ru', 2.5),
        streams: [{ url: 'https://cdn.example.com/video.m3u8', kind: 'hls' }],
        container: '.mp4',
      },
    ]);
  });

  it('offers audio alone in an MP4 file for a codec M4A does not name, AC-3', () => {
    const options = optionsOf([
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="surround",NAME="5.1",URI="surround.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080,CODECS="hvc1.2.4.L123.B0,ac-3",AUDIO="surround"',
      '1080.m3u8',
    ]);

    expect(options).toMatchObject([
      {
        id: '1080p-hevc-ac3',
        details: `1920×1080 · HEVC · AC-3 · ${rate('en', 3)}`,
        streams: [
          { url: 'https://cdn.example.com/1080.m3u8', kind: 'hls' },
          { url: 'https://cdn.example.com/surround.m3u8', kind: 'hls' },
        ],
      },
      { id: 'audio', details: 'AC-3', streams: [{ url: 'https://cdn.example.com/surround.m3u8' }], container: '.mp4' },
    ]);
  });
});
