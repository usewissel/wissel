/** How many options of a picker of several are checked, and their size. */
export interface CheckedTotal {
  count: number;
  /**
   * The sum of the sizes of the options checked that have one, if any of them has; `complete` when every one of them
   * has, and otherwise the sum is of some of them only.
   */
  size?: { bytes: number; complete: boolean };
}

/** How many of `options` are checked, by the ids of `checked`, and the sum of their sizes, as `CheckedTotal` tells it. */
export function checkedTotal(
  options: readonly { id: string; size?: number }[],
  checked: ReadonlySet<string>
): CheckedTotal {
  const chosen = options.filter((option) => checked.has(option.id));
  const sized = chosen.filter((option) => option.size !== undefined);

  if (sized.length === 0) {
    return { count: chosen.length };
  }

  return {
    count: chosen.length,
    size: {
      bytes: sized.reduce((sum, option) => sum + (option.size ?? 0), 0),
      complete: sized.length === chosen.length,
    },
  };
}
