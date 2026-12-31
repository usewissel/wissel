import type { ChooseManyRequestData, ChooseRequestData } from '../schemas/context/ui.js';

import type { ChooseManyRequest, ChooseRequest } from './plugin.js';

/** The fields of an option the picker shows. */
const CHOICE_FIELDS = ['id', 'label', 'details', 'size', 'thumbnail'];

/** The fields of an option the picker of several shows. */
const MANY_CHOICE_FIELDS = [...CHOICE_FIELDS, 'checked'];

/** What the host receives of `request` to the picker, as `toRequestData` makes it. */
export function toChooseRequestData(request: ChooseRequest): ChooseRequestData {
  return toRequestData(request, CHOICE_FIELDS) as ChooseRequestData;
}

/** What the host receives of `request` to the picker of several, as `toRequestData` makes it. */
export function toChooseManyRequestData(request: ChooseManyRequest): ChooseManyRequestData {
  return toRequestData(request, MANY_CHOICE_FIELDS) as ChooseManyRequestData;
}

/**
 * `request` as the plugin passed it, but of each option only the fields of `shown`, without the plugin's own, so that
 * the host's schema refuses anything else the request holds. A request or an option that is not an object is passed on
 * as it is, for the host's schema to refuse.
 */
function toRequestData(request: unknown, shown: readonly string[]): unknown {
  if (!isObject(request) || !Array.isArray(request.options)) {
    return request;
  }

  return {
    ...request,
    options: request.options.map((option: unknown) =>
      isObject(option) ? Object.fromEntries(shown.map((field) => [field, option[field]])) : option
    ),
  };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
