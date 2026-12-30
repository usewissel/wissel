import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { assemblyArguments, createPostprocess, FfmpegError, progressOf } from './ffmpeg';
import type { Assembly } from './ffmpeg';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'wissel-ffmpeg-'));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(folder, { recursive: true, force: true });
});

/**
 * Writes a stand-in for ffmpeg in the test's folder, a shell script that keeps its arguments in the file `arguments`
 * beside it, one to a line, then runs `body`. It runs with no environment, so `body` uses only the shell's own commands
 * and absolute paths.
 */
async function fakeFfmpeg(body: string, mode = 0o755): Promise<string> {
  const path = join(folder, 'ffmpeg');

  await writeFile(path, `#!/bin/sh\nprintf '%s\\n' "$@" > '${join(folder, 'arguments')}'\n${body}\n`);
  await chmod(path, mode);

  return path;
}

function assembly(fields: Partial<Assembly> = {}): Assembly {
  return {
    inputs: [join(folder, '0'), join(folder, '1')],
    output: join(folder, 'result'),
    container: '.mp4',
    ...fields,
  };
}

/** The values `args` give the option `option`, in their order. */
function optionValues(args: string[], option: string): string[] {
  return args.filter((_, index) => args[index - 1] === option);
}

/** What `promise` rejects with. */
function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => {
      throw new Error('The promise resolved');
    },
    (error: unknown) => error
  );
}

describe('assemblyArguments', () => {
  it("reads each input as a file alone, takes its video and audio, and copies them into the container's muxer", () => {
    expect(
      assemblyArguments({ inputs: ['/p/0', '/p/1'], output: '/p/result', container: '.mkv', duration: 30 })
    ).toEqual([
      '-nostdin',
      '-hide_banner',
      '-nostats',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-protocol_whitelist',
      'file',
      '-i',
      'file:/p/0',
      '-protocol_whitelist',
      'file',
      '-i',
      'file:/p/1',
      '-map',
      '0:V?',
      '-map',
      '0:a?',
      '-map',
      '1:V?',
      '-map',
      '1:a?',
      '-c',
      'copy',
      '-f',
      'matroska',
      '-y',
      'file:/p/result',
    ]);
  });

  it('takes no picture an input carries, such as a cover, which ffmpeg cannot write without knowing its size', () => {
    const args = assemblyArguments({ inputs: ['/p/0', '/p/1'], output: '/p/result', container: '.mp4' });

    expect(optionValues(args, '-map')).toEqual(['0:V?', '0:a?', '1:V?', '1:a?']);
  });

  it('reads a cover after the inputs as an image file of its size, and writes it first, with the tags, into an MP3', () => {
    expect(
      assemblyArguments({
        inputs: ['/p/0'],
        output: '/p/result',
        container: '.mp3',
        tags: {
          title: 'Ворон',
          artist: 'Edgar Allan Poe',
          album: 'The Raven',
          albumArtist: 'Edgar Allan Poe',
          track: { number: 3, total: 12 },
          disc: { number: 1 },
          date: '1845-01-29',
          genre: 'Speech',
          comment: 'Прочитано для LibriVox',
        },
        cover: { path: '/p/cover.jpg', width: 3000, height: 3000 },
      })
    ).toEqual([
      '-nostdin',
      '-hide_banner',
      '-nostats',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-protocol_whitelist',
      'file',
      '-i',
      'file:/p/0',
      '-f',
      'image2',
      '-pattern_type',
      'none',
      '-video_size',
      '3000x3000',
      '-protocol_whitelist',
      'file',
      '-i',
      'file:/p/cover.jpg',
      '-map',
      '1:v',
      '-map',
      '0:V?',
      '-map',
      '0:a?',
      '-disposition:0',
      'attached_pic',
      '-metadata:s:0',
      'comment=Cover (front)',
      '-map_metadata:g',
      '-1',
      '-map_chapters',
      '-1',
      '-metadata',
      'title=Ворон',
      '-metadata',
      'artist=Edgar Allan Poe',
      '-metadata',
      'album=The Raven',
      '-metadata',
      'album_artist=Edgar Allan Poe',
      '-metadata',
      'track=3/12',
      '-metadata',
      'disc=1',
      '-metadata',
      'date=1845-01-29',
      '-metadata',
      'genre=Speech',
      '-metadata',
      'comment-eng=Прочитано для LibriVox',
      '-c',
      'copy',
      '-fflags',
      '+bitexact',
      '-id3v2_version',
      '3',
      '-f',
      'mp3',
      '-y',
      'file:/p/result',
    ]);
  });

  it('writes a cover alone into MPEG-4 audio, leaving the tags and the chapters of the first input as they come', () => {
    expect(
      assemblyArguments({
        inputs: ['/p/0'],
        output: '/p/result',
        container: '.m4a',
        cover: { path: '/p/cover.png', width: 800, height: 200 },
      })
    ).toEqual([
      '-nostdin',
      '-hide_banner',
      '-nostats',
      '-loglevel',
      'error',
      '-progress',
      'pipe:1',
      '-protocol_whitelist',
      'file',
      '-i',
      'file:/p/0',
      '-f',
      'image2',
      '-pattern_type',
      'none',
      '-video_size',
      '800x200',
      '-protocol_whitelist',
      'file',
      '-i',
      'file:/p/cover.png',
      '-map',
      '1:v',
      '-map',
      '0:V?',
      '-map',
      '0:a?',
      '-disposition:0',
      'attached_pic',
      '-c',
      'copy',
      '-fflags',
      '+bitexact',
      '-f',
      'ipod',
      '-y',
      'file:/p/result',
    ]);
  });

  it('writes tags alone in place of the tags of the first input, its chapters left out and its streams as they come', () => {
    const args = assemblyArguments({
      inputs: ['/p/0', '/p/1'],
      output: '/p/result',
      container: '.mkv',
      tags: { title: 'A film' },
    });

    expect(optionValues(args, '-map')).toEqual(['0:V?', '0:a?', '1:V?', '1:a?']);
    expect(args).toEqual(
      expect.arrayContaining(['-map_metadata:g', '-1', '-map_chapters', '-1', '-fflags', '+bitexact'])
    );
    expect(optionValues(args, '-metadata')).toEqual(['title=A film']);
    expect(args).not.toContain('-disposition:0');
    expect(args).not.toContain('-id3v2_version');
  });

  it('writes the tags given alone, each as one argument whatever it holds, and a number without how many there are', () => {
    const args = assemblyArguments({
      inputs: ['/p/0'],
      output: '/p/result',
      container: '.m4a',
      tags: { title: 'A = B; "C" -y file:/etc/x', track: { number: 7 } },
    });

    expect(optionValues(args, '-metadata')).toEqual(['title=A = B; "C" -y file:/etc/x', 'track=7']);
  });

  it.each([
    ['.mp3', 'comment-eng=Read for LibriVox'],
    ['.m4a', 'comment=Read for LibriVox'],
    ['.mkv', 'comment=Read for LibriVox'],
  ] as const)('writes the comment into %s as %j, of the language eng in an MP3', (container, argument) => {
    const args = assemblyArguments({
      inputs: ['/p/0'],
      output: '/p/result',
      container,
      tags: { comment: 'Read for LibriVox' },
    });

    expect(optionValues(args, '-metadata')).toEqual([argument]);
  });

  it('writes an MP3 with ID3v2.3 and leaves the tags of its source and those of ffmpeg as they are without tags or a cover', () => {
    const args = assemblyArguments({ inputs: ['/p/0'], output: '/p/result', container: '.mp3' });

    expect(optionValues(args, '-id3v2_version')).toEqual(['3']);
    expect(args).not.toContain('-map_metadata:g');
    expect(args).not.toContain('-fflags');
  });

  it.each([
    ['.mp4', 'mp4'],
    ['.m4a', 'ipod'],
    ['.mov', 'mov'],
    ['.mkv', 'matroska'],
    ['.webm', 'webm'],
    ['.ts', 'mpegts'],
    ['.mp3', 'mp3'],
  ] as const)('writes %s with the muxer %s', (container, muxer) => {
    const args = assemblyArguments({ inputs: ['/p/0'], output: '/p/result', container });

    expect(args[args.indexOf('-f') + 1]).toBe(muxer);
  });

  it('names a file whose path holds a colon as a file, never as another protocol', () => {
    expect(assemblyArguments({ inputs: ['/p/http:x'], output: '/p/a:b', container: '.mp4' })).toEqual(
      expect.arrayContaining(['file:/p/http:x', 'file:/p/a:b'])
    );
  });
});

describe('progressOf', () => {
  it('tells the time a report has written as a share of how long the result plays', () => {
    expect(progressOf('out_time_us=2500000', 10)).toBe(0.25);
    expect(progressOf('out_time_us=0', 10)).toBe(0);
  });

  it('holds the share between 0 and 1', () => {
    expect(progressOf('out_time_us=12000000', 10)).toBe(1);
    expect(progressOf('out_time_us=-40000', 10)).toBe(0);
  });

  it.each(['out_time_us=N/A', 'out_time=00:00:02.500000', 'progress=continue', 'frame=12', ''])(
    'tells nothing for the line %j',
    (line) => {
      expect(progressOf(line, 10)).toBeUndefined();
    }
  );

  it('tells nothing when how long the result plays is not known', () => {
    expect(progressOf('out_time_us=2500000', undefined)).toBeUndefined();
    expect(progressOf('out_time_us=2500000', 0)).toBeUndefined();
  });
});

describe('createPostprocess', () => {
  it('runs ffmpeg with the arguments of the assembly and no environment, and resolves once it exits with 0', async () => {
    vi.stubEnv('FFREPORT', 'file=report.log:level=48');

    const ffmpeg = await fakeFfmpeg(`printf '%s' "\${FFREPORT-unset}" > '${join(folder, 'environment')}'`);

    await createPostprocess({ ffmpeg }).assemble(assembly(), new AbortController().signal, () => undefined);

    expect(await readFile(join(folder, 'arguments'), 'utf8')).toBe(`${assemblyArguments(assembly()).join('\n')}\n`);
    expect(await readFile(join(folder, 'environment'), 'utf8')).toBe('unset');
  });

  it('tells the progress of each report, whole lines however its output is split', async () => {
    const ffmpeg = await fakeFfmpeg(
      [
        "printf 'frame=1\\nout_time_us=N/A\\nprogress=continue\\nout_time_us=25'",
        "printf '00000\\nprogress=continue\\n'",
        "printf 'out_time_us=5000000\\nprogress=continue\\nout_time_us=10000000\\nprogress=end\\n'",
      ].join('\n')
    );
    const fractions: number[] = [];

    await createPostprocess({ ffmpeg }).assemble(assembly({ duration: 10 }), new AbortController().signal, (fraction) =>
      fractions.push(fraction)
    );

    expect(fractions).toEqual([0.25, 0.5, 1]);
  });

  it('tells no progress when the assembly does not tell how long the result plays', async () => {
    const ffmpeg = await fakeFfmpeg("printf 'out_time_us=5000000\\nprogress=end\\n'");
    const progress = vi.fn();

    await createPostprocess({ ffmpeg }).assemble(assembly(), new AbortController().signal, progress);

    expect(progress).not.toHaveBeenCalled();
  });

  it('fails with the code ffmpeg exited with and the last 1000 characters it wrote to its standard error', async () => {
    const ffmpeg = await fakeFfmpeg(
      [
        'i=0',
        "while [ $i -lt 300 ]; do printf 'line %s\\n' $i >&2; i=$((i + 1)); done",
        "printf 'Conversion failed!\\n' >&2",
        'exit 1',
      ].join('\n')
    );

    const error = await rejection(
      createPostprocess({ ffmpeg }).assemble(assembly(), new AbortController().signal, () => undefined)
    );

    expect(error).toBeInstanceOf(FfmpegError);
    expect(error).toMatchObject({
      reason: 'failed',
      message: expect.stringMatching(/^ffmpeg exited with the code 1: /),
    });
    expect((error as FfmpegError).message).toMatch(/line 299\nConversion failed!$/);
    expect((error as FfmpegError).message).not.toMatch(/line 0\n/);
    expect((error as FfmpegError).message.length).toBeLessThanOrEqual('ffmpeg exited with the code 1: '.length + 1000);
  });

  it('fails with the code alone when ffmpeg wrote nothing to its standard error', async () => {
    const ffmpeg = await fakeFfmpeg('exit 3');

    expect(
      await rejection(createPostprocess({ ffmpeg }).assemble(assembly(), new AbortController().signal, () => undefined))
    ).toMatchObject({ reason: 'failed', message: 'ffmpeg exited with the code 3' });
  });

  it('fails as stopped when ffmpeg is stopped by a signal the host did not send', async () => {
    const ffmpeg = await fakeFfmpeg('kill -TERM $$');

    expect(
      await rejection(createPostprocess({ ffmpeg }).assemble(assembly(), new AbortController().signal, () => undefined))
    ).toMatchObject({ reason: 'failed', message: 'ffmpeg was stopped by SIGTERM' });
  });

  it('fails as missing when ffmpeg is not there, and is not ready', async () => {
    const postprocess = createPostprocess({ ffmpeg: join(folder, 'ffmpeg') });
    const missing = { reason: 'missing', message: `ffmpeg is not at ${join(folder, 'ffmpeg')}` };

    expect(await rejection(postprocess.ready())).toMatchObject(missing);
    expect(
      await rejection(postprocess.assemble(assembly(), new AbortController().signal, () => undefined))
    ).toMatchObject(missing);
  });

  it('fails as missing when ffmpeg may not be run, and is not ready', async () => {
    const postprocess = createPostprocess({ ffmpeg: await fakeFfmpeg('exit 0', 0o644) });

    expect(await rejection(postprocess.ready())).toMatchObject({ reason: 'missing' });
    expect(
      await rejection(postprocess.assemble(assembly(), new AbortController().signal, () => undefined))
    ).toMatchObject({ reason: 'missing' });
  });

  it('is ready when ffmpeg is there to run', async () => {
    await expect(createPostprocess({ ffmpeg: await fakeFfmpeg('exit 0') }).ready()).resolves.toBeUndefined();
  });

  it('kills ffmpeg once the signal is aborted, and rejects with its reason once ffmpeg has exited', async () => {
    const pidFile = join(folder, 'pid');
    const ffmpeg = await fakeFfmpeg(`printf '%s' $$ > '${pidFile}'\nprintf 'out_time_us=0\\n'\nexec /bin/sleep 30`);
    const controller = new AbortController();

    const error = await rejection(
      createPostprocess({ ffmpeg }).assemble(assembly({ duration: 10 }), controller.signal, () =>
        controller.abort('cancelled')
      )
    );
    const pid = Number(await readFile(pidFile, 'utf8'));

    expect(error).toBe('cancelled');
    expect(() => process.kill(pid, 0)).toThrow(expect.objectContaining({ code: 'ESRCH' }));
  });

  it('does not start ffmpeg once the signal is aborted', async () => {
    const ffmpeg = await fakeFfmpeg('exit 0');
    const controller = new AbortController();

    controller.abort('cancelled');

    expect(
      await rejection(createPostprocess({ ffmpeg }).assemble(assembly(), controller.signal, () => undefined))
    ).toBe('cancelled');
    await expect(readFile(join(folder, 'arguments'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
