/** Why the host refused a call. */
export type HostErrorCode = 'invalid' | 'forbidden' | 'network' | 'internal';

/** Something in a call's arguments that does not parse: where it is, and why it does not. */
export interface HostErrorIssue {
  /** The place in the call's arguments, key by key; empty for the arguments as a whole. */
  path: (string | number)[];
  message: string;
}

/** A refusal as data, the form in which it crosses from the host to the plugin. */
export interface HostErrorData {
  code: HostErrorCode;
  message: string;
  /** What does not parse, when the code is `invalid`. */
  issues?: HostErrorIssue[];
}

/** The error a call to the host rejects with when the host refuses it. */
export interface HostError extends Error, HostErrorData {
  name: 'HostError';
}

const CODES: readonly unknown[] = ['invalid', 'forbidden', 'network', 'internal'] satisfies HostErrorCode[];

/** Builds the error a refusal described by `data` rejects with: an `Error` named `HostError`, carrying `data`. */
export function createHostError({ code, message, issues }: HostErrorData): HostError {
  const error = new Error(message) as HostError;

  error.name = 'HostError';
  error.code = code;

  if (issues !== undefined) {
    error.issues = issues;
  }

  return error;
}

/**
 * Whether `error` is the host's refusal of a call. It is told by its name and code, not by `instanceof`: the error is
 * built anew wherever it is thrown, from the data the host sends.
 */
export function isHostError(error: unknown): error is HostError {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'HostError' &&
    'code' in error &&
    CODES.includes(error.code)
  );
}
