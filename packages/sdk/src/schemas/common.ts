import * as z from 'zod';

import { relativePathProblem } from '../rules/paths.js';

/** A path relative to a folder: a plugin's download folder, or the root of its archive. */
export const relativePathSchema = z.string().superRefine((path, ctx) => {
  const problem = relativePathProblem(path);

  if (problem) {
    ctx.addIssue({ code: 'custom', message: problem });
  }
});

/**
 * An absolute `https` address, written out in full: it starts with `https://` and holds no whitespace, backslash or
 * control character, nothing the URL parser would drop or repair.
 */
export const httpsUrlSchema = urlSchema(/^https:\/\/[^\s\\]+$/);

/** An absolute `http` or `https` address, written out in full, as `httpsUrlSchema` requires. */
export const httpUrlSchema = urlSchema(/^https?:\/\/[^\s\\]+$/);

/** Adds an issue, at the path `path` gives for its index, for every item of `values` that repeats an earlier one. */
export function addRepeatIssues(
  values: readonly unknown[],
  ctx: z.RefinementCtx,
  path: (index: number) => (string | number)[]
): void {
  values.forEach((value, index) => {
    if (values.indexOf(value) !== index) {
      ctx.addIssue({ code: 'custom', message: 'Repeats an earlier entry', path: path(index) });
    }
  });
}

function urlSchema(pattern: RegExp) {
  return z
    .string()
    .regex(pattern, { abort: true })
    .refine((url) => !/\p{Cc}/u.test(url) && URL.canParse(url), 'The address is not a valid URL');
}
