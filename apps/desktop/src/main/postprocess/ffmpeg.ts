import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import type { ContainerExtension, DownloadTags } from '@wissel/sdk';

/** The most characters of what ffmpeg wrote to its standard error that a failure keeps, from its end. */
const STDERR_TAIL = 1000;

/** The muxer of ffmpeg that writes each container a result may be put together in. */
const MUXERS: Record<ContainerExtension, string> = {
  '.mp4': 'mp4',
  '.m4a': 'ipod',
  '.mov': 'mov',
  '.mkv': 'matroska',
  '.webm': 'webm',
  '.ts': 'mpegts',
  '.mp3': 'mp3',
};

/** Files on the disk put together in one, as they are, with nothing re-encoded. */
export interface Assembly {
  /**
   * The absolute paths of the files to put together, in order: the video and the audio of each are taken, and none of
   * the pictures they carry, such as a cover.
   */
  inputs: readonly string[];
  /** The absolute path of the file to write, in place of whatever is there. */
  output: string;
  /** The container to write, by the extension that names it. */
  container: ContainerExtension;
  /** How long the result plays, in seconds, if it is known: what the progress of putting it together is a share of. */
  duration?: number;
  /**
   * The tags of the file the result carries in place of those of the first input, and without its chapters; the
   * metadata of the streams, such as their language, stay as they come.
   */
  tags?: DownloadTags;
  /** The image the result carries as its cover, its only picture. */
  cover?: AssemblyCover;
}

/** An image a result carries as its cover: a JPEG or a PNG, as the image's header tells. */
export interface AssemblyCover {
  /** The absolute path of its file, whose name ends with `.jpg` for a JPEG and `.png` for a PNG. */
  path: string;
  /** Its size in pixels: ffmpeg writes no picture whose size it does not know, and without a decoder learns none. */
  width: number;
  height: number;
}

/** Why ffmpeg could not put files together: it is not there to run, or it ran and failed. */
export class FfmpegError extends Error {
  constructor(
    readonly reason: 'missing' | 'failed',
    message: string
  ) {
    super(message);
  }
}

/** The host's operations on files with ffmpeg. */
export interface Postprocess {
  /** Resolves once ffmpeg is there to run; rejects with an `FfmpegError` of the reason `missing` otherwise. */
  ready(): Promise<void>;
  /**
   * Puts the files of `assembly` together with ffmpeg, and resolves once the result is written. While it runs, it
   * calls `progress` with the share of the result written, from 0 to 1, if `assembly` tells how long the result
   * plays. It rejects with an `FfmpegError`: `missing` when ffmpeg is not there to run, `failed` when it fails, with
   * the end of what it wrote to its standard error. Once `signal` is aborted, ffmpeg is killed and the promise rejects
   * with the signal's reason, once ffmpeg has exited.
   */
  assemble(assembly: Assembly, signal: AbortSignal, progress: (fraction: number) => void): Promise<void>;
}

export interface PostprocessOptions {
  /** The absolute path of the ffmpeg the host ships. */
  ffmpeg: string;
}

/**
 * Runs the ffmpeg at `ffmpeg` on local files: by its path, with its arguments as a list and no shell, with no
 * environment and nothing on its standard input. It reads files alone (`-protocol_whitelist file`) and copies the
 * streams it takes as they are.
 */
export function createPostprocess({ ffmpeg }: PostprocessOptions): Postprocess {
  function missing(): FfmpegError {
    return new FfmpegError('missing', `ffmpeg is not at ${ffmpeg}`);
  }

  return {
    async ready() {
      try {
        await access(ffmpeg, constants.X_OK);
      } catch {
        throw missing();
      }
    },
    assemble(assembly, signal, progress) {
      return new Promise((resolve, reject) => {
        if (signal.aborted) {
          reject(signal.reason);
          return;
        }

        const child = spawn(ffmpeg, assemblyArguments(assembly), { env: {}, stdio: ['ignore', 'pipe', 'pipe'] });
        const progressLines = lineReader((line) => {
          const fraction = progressOf(line, assembly.duration);

          if (fraction !== undefined) {
            progress(fraction);
          }
        });
        let stderr = '';
        let spawnError: NodeJS.ErrnoException | undefined;

        function kill(): void {
          child.kill('SIGKILL');
        }

        signal.addEventListener('abort', kill, { once: true });
        child.stdout.setEncoding('utf8');
        child.stderr.setEncoding('utf8');
        child.stdout.on('data', progressLines);
        child.stderr.on('data', (text: string) => {
          stderr = (stderr + text).slice(-STDERR_TAIL);
        });
        child.on('error', (error: NodeJS.ErrnoException) => {
          spawnError = error;
        });
        child.on('close', (code, exitSignal) => {
          signal.removeEventListener('abort', kill);

          if (signal.aborted) {
            reject(signal.reason);
          } else if (spawnError?.code === 'ENOENT' || spawnError?.code === 'EACCES') {
            reject(missing());
          } else if (spawnError) {
            reject(new FfmpegError('failed', `ffmpeg could not be started: ${spawnError.message}`));
          } else if (code === 0) {
            resolve();
          } else {
            reject(new FfmpegError('failed', failureMessage(code, exitSignal, stderr)));
          }
        });
      });
    },
  };
}

/**
 * The arguments that have ffmpeg put the files of `assembly` together: each input read as a file alone, its video and
 * audio taken but not its pictures, every stream copied as it is into the container's muxer, the progress written to
 * the standard output. A cover is read after the inputs, so that the file's tags still come from the first, as an
 * image file of the size it has, and taken as the first stream of the result, its attached picture. With tags or a
 * cover, ffmpeg writes no tag of its own. An MP3 is written with ID3v2.3.
 */
export function assemblyArguments({ inputs, output, container, tags, cover }: Assembly): string[] {
  return [
    '-nostdin',
    '-hide_banner',
    '-nostats',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    ...inputs.flatMap((input) => ['-protocol_whitelist', 'file', '-i', `file:${input}`]),
    ...(cover ? coverInput(cover, inputs.length) : []),
    ...inputs.flatMap((_, index) => ['-map', `${index}:V?`, '-map', `${index}:a?`]),
    ...(cover ? coverPicture(container) : []),
    ...(tags ? tagArguments(tags, container) : []),
    '-c',
    'copy',
    ...(tags || cover ? ['-fflags', '+bitexact'] : []),
    ...(container === '.mp3' ? ['-id3v2_version', '3'] : []),
    '-f',
    MUXERS[container],
    '-y',
    `file:${output}`,
  ];
}

/**
 * The arguments that read `cover`, the input `index`, as one image file of its size, with no pattern in its name, and
 * take it as the first stream of the result.
 */
function coverInput({ path, width, height }: AssemblyCover, index: number): string[] {
  return [
    '-f',
    'image2',
    '-pattern_type',
    'none',
    '-video_size',
    `${width}x${height}`,
    '-protocol_whitelist',
    'file',
    '-i',
    `file:${path}`,
    '-map',
    `${index}:v`,
  ];
}

/** The arguments that make the first stream of the result its cover, of the ID3 picture type "Cover (front)" in an MP3. */
function coverPicture(container: ContainerExtension): string[] {
  return [
    '-disposition:0',
    'attached_pic',
    ...(container === '.mp3' ? ['-metadata:s:0', 'comment=Cover (front)'] : []),
  ];
}

/**
 * The arguments that put `tags` in place of the file's tags of the first input, and leave out its chapters, while the
 * metadata of the streams stay as they come. The comment of an MP3 is a COMM frame of the language `eng`, which ffmpeg
 * takes from the suffix of its key.
 */
function tagArguments(tags: DownloadTags, container: ContainerExtension): string[] {
  const values: [key: string, value: string | undefined][] = [
    ['title', tags.title],
    ['artist', tags.artist],
    ['album', tags.album],
    ['album_artist', tags.albumArtist],
    ['track', tags.track && position(tags.track)],
    ['disc', tags.disc && position(tags.disc)],
    ['date', tags.date],
    ['genre', tags.genre],
    [container === '.mp3' ? 'comment-eng' : 'comment', tags.comment],
  ];

  return [
    '-map_metadata:g',
    '-1',
    '-map_chapters',
    '-1',
    ...values.flatMap(([key, value]) => (value === undefined ? [] : ['-metadata', `${key}=${value}`])),
  ];
}

/** A track or disc number as ffmpeg writes it: `3`, or `3/12` with how many there are. */
function position({ number, total }: NonNullable<DownloadTags['track']>): string {
  return total === undefined ? String(number) : `${number}/${total}`;
}

/**
 * The share of the result written, out of `duration` seconds, that `line` of ffmpeg's progress tells, if it is the
 * `out_time_us` of a report, held between 0 and 1. `undefined` for any other line, for a time ffmpeg does not know yet,
 * and when `duration` is not known.
 */
export function progressOf(line: string, duration: number | undefined): number | undefined {
  const [key, value] = line.split('=', 2);

  if (key !== 'out_time_us' || duration === undefined || duration <= 0) {
    return undefined;
  }

  const microseconds = Number(value);

  if (!Number.isFinite(microseconds)) {
    return undefined;
  }

  return Math.min(1, Math.max(0, microseconds / 1_000_000 / duration));
}

/** Calls `line` with every whole line of the text it is given, piece by piece, without its line break. */
function lineReader(line: (text: string) => void): (text: string) => void {
  let rest = '';

  return (text) => {
    const lines = (rest + text).split(/\r?\n/);

    rest = lines.pop() ?? '';

    for (const whole of lines) {
      line(whole);
    }
  };
}

/** What a failure of ffmpeg tells: how it ended, and the end of what it wrote to its standard error. */
function failureMessage(code: number | null, exitSignal: NodeJS.Signals | null, stderr: string): string {
  const ended =
    code === null ? `ffmpeg was stopped by ${exitSignal ?? 'a signal'}` : `ffmpeg exited with the code ${code}`;
  const tail = stderr.trim();

  return tail === '' ? ended : `${ended}: ${tail}`;
}
