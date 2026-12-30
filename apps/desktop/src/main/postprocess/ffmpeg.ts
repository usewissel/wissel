import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import type { ContainerExtension } from '@wissel/sdk';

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
 * the standard output.
 */
export function assemblyArguments({ inputs, output, container }: Assembly): string[] {
  return [
    '-nostdin',
    '-hide_banner',
    '-nostats',
    '-loglevel',
    'error',
    '-progress',
    'pipe:1',
    ...inputs.flatMap((input) => ['-protocol_whitelist', 'file', '-i', `file:${input}`]),
    ...inputs.flatMap((_, index) => ['-map', `${index}:V?`, '-map', `${index}:a?`]),
    '-c',
    'copy',
    '-f',
    MUXERS[container],
    '-y',
    `file:${output}`,
  ];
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
