import * as z from 'zod';

import { relativePathProblem } from '../paths.js';

/** A path relative to a folder: a plugin's download folder, or the root of its archive. */
export const relativePathSchema = z.string().superRefine((path, ctx) => {
  const problem = relativePathProblem(path);

  if (problem) {
    ctx.addIssue({ code: 'custom', message: problem });
  }
});
