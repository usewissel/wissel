/** The decimal units of a size, smallest first. */
const SIZE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;

/** `bytes` in the largest decimal unit that keeps the number at 1 or above, as the system shows sizes: 1.5 GB. */
export function formatSize(bytes: number, language: string): string {
  const power = Math.min(Math.floor(Math.log10(Math.max(bytes, 1)) / 3), SIZE_UNITS.length - 1);

  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: SIZE_UNITS[power],
    maximumFractionDigits: power === 0 ? 0 : 1,
  }).format(bytes / 1000 ** power);
}
