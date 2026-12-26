import { describe, expect, it } from 'vitest';

import { relativePathProblem, safeFileName } from './paths.js';

describe('relativePathProblem', () => {
  it.each([
    'video.mp4',
    'Archive/2024/video.mp4',
    'Привет, мир.mp4',
    'a b/c d.json',
    'a..b.txt',
    "it's.mp4",
    'CONSOLE.txt',
    'con-tribution.txt',
  ])('accepts %j', (path) => {
    expect(relativePathProblem(path)).toBeUndefined();
  });

  it('accepts a segment of exactly 255 bytes', () => {
    expect(relativePathProblem('я'.repeat(127) + 'a')).toBeUndefined();
  });

  it('accepts a path of exactly 512 bytes, and refuses one byte more', () => {
    const path = `${'я'.repeat(127)}a/${'b'.repeat(200)}/${'c'.repeat(55)}`;

    expect(relativePathProblem(path)).toBeUndefined();
    expect(relativePathProblem(`${path}c`)).toBe('The path is longer than 512 bytes');
  });

  it.each([
    ['', 'The path is empty'],
    ['/etc/passwd', 'The path is absolute'],
    ['//server/share', 'The path is absolute'],
    ['../outside.mp4', 'A segment of the path starts with a dot'],
    ['a/../../outside.mp4', 'A segment of the path starts with a dot'],
    ['a/..', 'A segment of the path starts with a dot'],
    ['./a.mp4', 'A segment of the path starts with a dot'],
    ['a/./b.mp4', 'A segment of the path starts with a dot'],
    ['.hidden', 'A segment of the path starts with a dot'],
    ['.git/config', 'A segment of the path starts with a dot'],
    ['.. /outside.mp4', 'A segment of the path starts with a dot'],
    ['a//b.mp4', 'The path has an empty segment'],
    ['a/', 'The path has an empty segment'],
    ['a\\..\\..\\outside.mp4', 'The path has a character that a file name cannot hold'],
    ['\\\\server\\share', 'The path has a character that a file name cannot hold'],
    ['C:\\outside.mp4', 'The path has a character that a file name cannot hold'],
    ['C:outside.mp4', 'The path has a character that a file name cannot hold'],
    ['C:/outside.mp4', 'The path has a character that a file name cannot hold'],
    ['a\u0000b.mp4', 'The path has a character that a file name cannot hold'],
    ['a\nb.mp4', 'The path has a character that a file name cannot hold'],
    ['harmless\u202Etxt.exe', 'The path has a character that a file name cannot hold'],
    ['harmless\u2066txt.exe', 'The path has a character that a file name cannot hold'],
    ['a<b', 'The path has a character that a file name cannot hold'],
    ['a|b', 'The path has a character that a file name cannot hold'],
    ['a?b', 'The path has a character that a file name cannot hold'],
    ['a*b', 'The path has a character that a file name cannot hold'],
    ['a"b', 'The path has a character that a file name cannot hold'],
    ['a.', 'A segment of the path ends with a dot or a space'],
    ['folder./b.mp4', 'A segment of the path ends with a dot or a space'],
    ['a ', 'A segment of the path ends with a dot or a space'],
    ['CON', 'A segment of the path is a name Windows reserves for a device'],
    ['con.txt', 'A segment of the path is a name Windows reserves for a device'],
    ['NUL .txt', 'A segment of the path is a name Windows reserves for a device'],
    ['a/aux/b.mp4', 'A segment of the path is a name Windows reserves for a device'],
    ['lpt1', 'A segment of the path is a name Windows reserves for a device'],
    ['COM¹.log', 'A segment of the path is a name Windows reserves for a device'],
    ['CONIN$', 'A segment of the path is a name Windows reserves for a device'],
    ['я'.repeat(128), 'A segment of the path is longer than 255 bytes'],
  ])('refuses %j', (path, problem) => {
    expect(relativePathProblem(path)).toBe(problem);
  });
});

describe('safeFileName', () => {
  it.each([
    ['AC/DC: Live', '', 'AC_DC_ Live'],
    ['AC/DC', '.mp4', 'AC_DC.mp4'],
    ['a\\b<c>d"e|f?g*h', '', 'a_b_c_d_e_f_g_h'],
    ['...And Justice for All', '.mp3', 'And Justice for All.mp3'],
    ['  Title. ', '.json', 'Title.json'],
    ['Line\nbreak', '', 'Line break'],
    ['harmless\u202Etxt.exe', '', 'harmlesstxt.exe'],
    ['', '.mp4', '_.mp4'],
    ['...', '', '_'],
    ['CON', '', '_CON'],
    ['con', '.txt', '_con.txt'],
    ['Привет, мир', '.mp4', 'Привет, мир.mp4'],
  ])('turns %j with %j into %j', (text, extension, fileName) => {
    expect(safeFileName(text, extension)).toBe(fileName);
  });

  it('shortens a long name to fit 255 bytes with its extension', () => {
    const fileName = safeFileName('я'.repeat(300), '.mp4');

    expect(new TextEncoder().encode(fileName).length).toBeLessThanOrEqual(255);
    expect(fileName).toBe('я'.repeat(125) + '.mp4');
  });

  it('never splits a character when shortening', () => {
    expect(safeFileName('😀'.repeat(100))).toBe('😀'.repeat(63));
  });

  it('removes a dot or a space left at the end by shortening', () => {
    expect(safeFileName('a'.repeat(250) + '. b', '.mp4')).toBe('a'.repeat(250) + '.mp4');
  });

  it.each([
    'AC/DC: Live',
    '../../outside',
    'C:\\Windows\\system32',
    '.hidden',
    'trailing. . .',
    'NUL',
    'harmless\u202Etxt.exe',
    'я'.repeat(300),
    'a'.repeat(250) + '. b',
  ])('always makes a valid path segment out of %j', (text) => {
    expect(relativePathProblem(safeFileName(text))).toBeUndefined();
    expect(relativePathProblem(safeFileName(text, '.mp4'))).toBeUndefined();
  });
});
