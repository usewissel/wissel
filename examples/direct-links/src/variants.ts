import type { Context, Stream } from '@wissel/sdk';

import type { AudioRendition, Variant } from './playlist';

/** A variant offered in the picker, with the streams the host downloads for it and the container they go into. */
export interface VariantOption {
  id: string;
  label: string;
  details: string;
  streams: Stream[];
  container: '.mp4' | '.m4a';
}

/** A codec the plugin names: the start of its `CODECS` entry, its short name in an option's id, and its name shown. */
type Codec = readonly [prefix: string, tag: string, name: string];

const VIDEO_CODECS: readonly Codec[] = [
  ['avc1', 'h264', 'H.264'],
  ['avc3', 'h264', 'H.264'],
  ['hvc1', 'hevc', 'HEVC'],
  ['hev1', 'hevc', 'HEVC'],
  ['av01', 'av1', 'AV1'],
  ['vp09', 'vp9', 'VP9'],
];

/** The audio codecs, in the order the picker offers a video with them, AAC first, as every player takes it. */
const AUDIO_CODECS: readonly Codec[] = [
  ['mp4a', 'aac', 'AAC'],
  ['ac-3', 'ac3', 'AC-3'],
  ['ec-3', 'eac3', 'E-AC-3'],
  ['opus', 'opus', 'Opus'],
  ['flac', 'flac', 'FLAC'],
];

/** The most options the picker takes. */
const MAX_OPTIONS = 100;

interface Candidate {
  option: VariantOption;
  variant: Variant;
  /** The place of its audio codec in `AUDIO_CODECS`, past the end for one the plugin does not know. */
  audioOrder: number;
}

/**
 * The options the picker offers for the variants of a master playlist, `audio` being its audio renditions. A video is
 * offered once for each height, frame rate, video codec and audio codec, its id, such as `1080p60-h264-aac`, the same
 * from one link to the next, and of the variants alike in all of them the one of the highest bandwidth: the tallest
 * first, then the fastest, then AAC before other audio. A variant that plays with a group of audio renditions comes with
 * the group's default one as a second stream. Audio alone is offered last, from the best variant of audio alone, or
 * else from the default rendition of the group the first video plays with.
 */
export function variantOptions(
  variants: readonly Variant[],
  audio: readonly AudioRendition[],
  ctx: Pick<Context, 'locale' | 'text'>
): VariantOption[] {
  const videos = new Map<string, Candidate>();
  let audioOnly: Variant | undefined;

  for (const variant of variants) {
    if (isAudioOnly(variant)) {
      audioOnly = audioOnly && audioOnly.bandwidth >= variant.bandwidth ? audioOnly : variant;

      continue;
    }

    const candidate = videoCandidate(variant, audio, ctx.locale);
    const kept = videos.get(candidate.option.id);

    if (!kept || kept.variant.bandwidth < variant.bandwidth) {
      videos.set(candidate.option.id, candidate);
    }
  }

  const sorted = [...videos.values()].sort(byQuality);
  const sound = audioOption(audioOnly, sorted.at(0)?.variant, audio, ctx);

  return [...sorted.map(({ option }) => option), ...(sound ? [sound] : [])].slice(0, MAX_OPTIONS);
}

function videoCandidate(variant: Variant, audio: readonly AudioRendition[], locale: string): Candidate {
  const video = codecOf(variant, VIDEO_CODECS);
  const sound = codecOf(variant, AUDIO_CODECS);
  const label = qualityOf(variant);
  const rendition = renditionOf(variant, audio);

  return {
    variant,
    audioOrder: sound === undefined ? AUDIO_CODECS.length : AUDIO_CODECS.indexOf(sound),
    option: {
      id: [label, video?.[1], sound?.[1]].filter((part) => part !== undefined).join('-'),
      label,
      details: [
        variant.width === undefined ? undefined : `${variant.width}×${variant.height}`,
        video?.[2],
        sound?.[2],
        rate(variant.bandwidth, locale),
      ]
        .filter((part) => part !== undefined)
        .join(' · '),
      streams: [
        { url: variant.url, kind: 'hls' },
        ...(rendition ? [{ url: rendition.url, kind: 'hls' as const }] : []),
      ],
      container: '.mp4',
    },
  };
}

function audioOption(
  audioOnly: Variant | undefined,
  firstVideo: Variant | undefined,
  audio: readonly AudioRendition[],
  ctx: Pick<Context, 'locale' | 'text'>
): VariantOption | undefined {
  if (audioOnly) {
    return soundOption(audioOnly.url, codecOf(audioOnly, AUDIO_CODECS), rate(audioOnly.bandwidth, ctx.locale), ctx);
  }

  const rendition = firstVideo && renditionOf(firstVideo, audio);

  return rendition && soundOption(rendition.url, codecOf(firstVideo, AUDIO_CODECS), undefined, ctx);
}

/** The option of audio alone, from the media playlist at `url`, of the codec `sound`, at the rate `bitrate` if known. */
function soundOption(
  url: string,
  sound: Codec | undefined,
  bitrate: string | undefined,
  ctx: Pick<Context, 'text'>
): VariantOption {
  return {
    id: 'audio',
    label: ctx.text('variants.audio'),
    details: [sound?.[2], bitrate].filter((part) => part !== undefined).join(' · '),
    streams: [{ url, kind: 'hls' }],
    container: sound?.[1] === 'aac' ? '.m4a' : '.mp4',
  };
}

/** Whether `variant` is of audio alone: it tells no resolution, and every codec it names is audio. */
function isAudioOnly(variant: Variant): boolean {
  return (
    variant.height === undefined &&
    variant.codecs.length > 0 &&
    variant.codecs.every((codec) => AUDIO_CODECS.some(([prefix]) => codec.toLowerCase().startsWith(prefix)))
  );
}

/** The quality of a video variant as a label: its height, with its frame rate above 30, as `1080p60`; or its bitrate. */
function qualityOf({ height, frameRate, bandwidth }: Variant): string {
  if (height === undefined) {
    return `${Math.round(bandwidth / 1000)}k`;
  }

  return `${height}p${frameRate !== undefined && frameRate > 30 ? Math.round(frameRate) : ''}`;
}

/** The first codec of `table` that `variant` names. */
function codecOf(variant: Variant, table: readonly Codec[]): Codec | undefined {
  for (const codec of variant.codecs) {
    const known = table.find(([prefix]) => codec.toLowerCase().startsWith(prefix));

    if (known) {
      return known;
    }
  }

  return undefined;
}

/** The rendition `variant` plays with: the default one of its group, or the first. */
function renditionOf(variant: Variant, audio: readonly AudioRendition[]): AudioRendition | undefined {
  const group = audio.filter((rendition) => rendition.group === variant.audio);

  return group.find((rendition) => rendition.default) ?? group.at(0);
}

/** `bandwidth`, in bits per second, written as a rate in `locale`; `undefined` for none. */
function rate(bandwidth: number, locale: string): string | undefined {
  if (bandwidth <= 0) {
    return undefined;
  }

  const [unit, value, digits] =
    bandwidth >= 1_000_000
      ? ['megabit-per-second', bandwidth / 1_000_000, 1]
      : ['kilobit-per-second', bandwidth / 1000, 0];

  return new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: digits }).format(value);
}

function byQuality(a: Candidate, b: Candidate): number {
  return (
    (b.variant.height ?? 0) - (a.variant.height ?? 0) ||
    (b.variant.frameRate ?? 0) - (a.variant.frameRate ?? 0) ||
    a.audioOrder - b.audioOrder ||
    b.variant.bandwidth - a.variant.bandwidth
  );
}
