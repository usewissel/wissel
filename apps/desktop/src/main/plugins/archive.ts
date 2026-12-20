import { relativePathProblem } from '@wissel/sdk/schemas';
import { Unzip, UnzipInflate, unzipSync } from 'fflate';
import type { FlateError } from 'fflate';

import type { Problem } from './problems';

/** How large an archive may be: as a file and once unpacked, in bytes, and in entries. */
export interface ArchiveLimits {
  archiveBytes: number;
  entries: number;
  unpackedBytes: number;
}

const MEBIBYTE = 2 ** 20;

/** The limits of a plugin's `.wissel` archive. */
export const ARCHIVE_LIMITS: ArchiveLimits = {
  archiveBytes: 16 * MEBIBYTE,
  entries: 1000,
  unpackedBytes: 64 * MEBIBYTE,
};

/** The files of an archive by their paths, its folders left out; or the problems that keep the host from reading it. */
export type ArchiveRead = { ok: true; files: Map<string, Uint8Array> } | { ok: false; problems: Problem[] };

interface Entry {
  name: string;
  size: number;
  compression: number;
}

const STORED = 0;
const DEFLATED = 8;

const CHUNK_BYTES = 16 * 1024;

/**
 * Reads the zip archive `archive` within `limits`. The archive's index is read first, and the names and sizes it gives
 * are checked before anything is unpacked. Then the entries are unpacked with the bytes each one actually yields
 * counted, and the reading stops at the first entry that yields more than the index says. Every entry unpacked must
 * match the index by name and size, so the files read are the ones any zip tool shows.
 */
export function readArchive(archive: Uint8Array, limits: ArchiveLimits = ARCHIVE_LIMITS): ArchiveRead {
  const sizeProblem = archiveSizeProblem(archive.length, limits);

  if (sizeProblem) {
    return { ok: false, problems: [sizeProblem] };
  }

  const entries = listEntries(archive);

  if (!entries) {
    return refused(null, 'The file is not a zip archive, or the archive is damaged');
  }

  const problems = indexProblems(entries, limits);

  if (problems.length > 0) {
    return { ok: false, problems };
  }

  return unpack(archive, entries);
}

/** The problem of an archive of `bytes` bytes, if it is larger than `limits` allow. */
export function archiveSizeProblem(bytes: number, limits: ArchiveLimits = ARCHIVE_LIMITS): Problem | undefined {
  return bytes > limits.archiveBytes
    ? problem(null, `The archive is larger than ${mebibytes(limits.archiveBytes)}`)
    : undefined;
}

/** The entries that the index of `archive` lists, none of them unpacked; `undefined` if the index does not read. */
function listEntries(archive: Uint8Array): Entry[] | undefined {
  const entries: Entry[] = [];

  try {
    unzipSync(archive, {
      filter: ({ name, originalSize, compression }) => {
        entries.push({ name, size: originalSize, compression });

        return false;
      },
    });
  } catch (error) {
    if (isFlateError(error)) {
      return undefined;
    }

    throw error;
  }

  return entries;
}

function indexProblems(entries: readonly Entry[], limits: ArchiveLimits): Problem[] {
  if (entries.length > limits.entries) {
    return [problem(null, `The archive holds more than ${limits.entries} entries`)];
  }

  const unpackedBytes = entries.reduce((total, entry) => total + entry.size, 0);

  if (unpackedBytes > limits.unpackedBytes) {
    return [problem(null, `The archive unpacks to more than ${mebibytes(limits.unpackedBytes)}`)];
  }

  return [...entries.flatMap(entryProblems), ...nameProblems(entries)];
}

function entryProblems(entry: Entry): Problem[] {
  const pathProblem = relativePathProblem(pathOf(entry.name));

  if (pathProblem) {
    return [problem(entry.name, pathProblem)];
  }

  if (entry.compression !== STORED && entry.compression !== DEFLATED) {
    return [problem(entry.name, 'The entry is compressed with a method other than deflate')];
  }

  return [];
}

/**
 * The problems of the names of `entries` taken together: an entry that repeats another, a name of a file and of a
 * folder at once, and two names that a file system ignoring case and Unicode normalization, as APFS does by default,
 * takes for one.
 */
function nameProblems(entries: readonly Entry[]): Problem[] {
  const problems: Problem[] = [];
  const names = new Set<string>();
  const files = new Set<string>();
  const folders = new Set<string>();

  for (const { name } of entries) {
    if (names.has(name)) {
      problems.push(problem(name, 'Repeats an earlier entry'));
    }

    names.add(name);

    const path = pathOf(name);
    const segments = path.split('/');

    (name.endsWith('/') ? folders : files).add(path);

    for (let end = 1; end < segments.length; end += 1) {
      folders.add(segments.slice(0, end).join('/'));
    }
  }

  for (const file of files) {
    if (folders.has(file)) {
      problems.push(problem(file, 'Is the name of a file and of a folder at once'));
    }
  }

  const pathsByKey = new Map<string, string>();

  for (const path of new Set([...files, ...folders])) {
    const key = path.normalize('NFC').toLowerCase();
    const earlier = pathsByKey.get(key);

    if (earlier === undefined) {
      pathsByKey.set(key, path);
    } else {
      problems.push(problem(path, `Is the same name as ${earlier} once case and Unicode normalization are ignored`));
    }
  }

  return problems;
}

/** Unpacks the entries of `archive`, which its index lists as `entries`, holding each to the size the index gives. */
function unpack(archive: Uint8Array, entries: readonly Entry[]): ArchiveRead {
  const sizes = new Map(entries.map((entry) => [entry.name, entry.size]));
  const started = new Set<string>();
  const finished = new Set<string>();
  const files = new Map<string, Uint8Array>();
  let failure: Problem | undefined;

  const unzip = new Unzip((file) => {
    const size = sizes.get(file.name);

    if (failure) {
      return;
    }

    if (size === undefined || started.has(file.name)) {
      failure = problem(file.name, "The entry is not in the archive's index, or not there once");
      return;
    }

    started.add(file.name);

    const chunks: Uint8Array[] = [];
    let length = 0;

    file.ondata = (error, chunk, final) => {
      if (failure) {
        return;
      }

      if (error) {
        failure = problem(file.name, 'The entry cannot be unpacked');
        return;
      }

      length += chunk.length;

      if (length > size) {
        failure = problem(file.name, "The entry unpacks to more than the archive's index says");
        return;
      }

      chunks.push(chunk);

      if (!final) {
        return;
      }

      if (length < size) {
        failure = problem(file.name, "The entry unpacks to less than the archive's index says");
        return;
      }

      finished.add(file.name);

      if (!file.name.endsWith('/')) {
        files.set(file.name, concat(chunks, length));
      }
    };

    file.start();
  });

  unzip.register(UnzipInflate);

  try {
    for (let offset = 0; offset < archive.length && !failure; offset += CHUNK_BYTES) {
      unzip.push(archive.subarray(offset, offset + CHUNK_BYTES), offset + CHUNK_BYTES >= archive.length);
    }
  } catch (error) {
    if (!isFlateError(error)) {
      throw error;
    }

    failure = problem(null, 'The archive is damaged');
  }

  const missing = entries.find((entry) => !finished.has(entry.name));

  if (!failure && missing) {
    failure = problem(missing.name, "The entry is in the archive's index but not in the archive");
  }

  return failure ? { ok: false, problems: [failure] } : { ok: true, files };
}

/** The path of an entry: its name without the slash that ends the name of a folder. */
function pathOf(name: string): string {
  return name.endsWith('/') ? name.slice(0, -1) : name;
}

function concat(chunks: readonly Uint8Array[], length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  return bytes;
}

function isFlateError(error: unknown): error is FlateError {
  return error instanceof Error && typeof (error as Partial<FlateError>).code === 'number';
}

function problem(file: string | null, message: string): Problem {
  return { file, path: null, message };
}

function refused(file: string | null, message: string): ArchiveRead {
  return { ok: false, problems: [problem(file, message)] };
}

function mebibytes(bytes: number): string {
  return `${bytes / MEBIBYTE} MiB`;
}
