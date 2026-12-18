interface CheckResult {
  spike: string;
  check: string;
  ok: boolean;
  detail?: unknown;
}

const results: CheckResult[] = [];

function print(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

export function report(spike: string, check: string, ok: boolean, detail?: unknown): void {
  const result = { spike, check, ok, detail };

  results.push(result);
  print(result);
}

/** Runs `run` and reports its return value as the detail of a passed check, or what it threw as a failed one. */
export async function attempt(spike: string, check: string, run: () => unknown): Promise<void> {
  try {
    report(spike, check, true, await run());
  } catch (error) {
    report(spike, check, false, { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) });
  }
}

export function printSummary(): void {
  print({
    summary: {
      total: results.length,
      passed: results.filter((result) => result.ok).length,
      failed: results.filter((result) => !result.ok).map((result) => `${result.spike}/${result.check}`),
    },
  });
}
