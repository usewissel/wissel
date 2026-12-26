import type { ChooseRequestData } from '../schemas/context/ui.js';

import type { ChooseRequest } from './plugin.js';

/**
 * What the host receives of `request`: its title, the question it is remembered under, and of each option only the
 * fields the picker shows, without the plugin's own. A request or an option that is not an object is passed on as it
 * is, for the host's schema to refuse.
 */
export function toChooseRequestData(request: ChooseRequest): ChooseRequestData {
  const value: unknown = request;

  if (!isObject(value) || !Array.isArray(value.options)) {
    return value as ChooseRequestData;
  }

  return {
    title: value.title,
    options: value.options.map((option: unknown) => (isObject(option) ? shownFields(option) : option)),
    rememberAs: value.rememberAs,
  } as ChooseRequestData;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function shownFields({ id, label, details, size, thumbnail }: Record<string, unknown>): Record<string, unknown> {
  return { id, label, details, size, thumbnail };
}
