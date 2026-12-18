import type { SpikeContext } from './loader';

/** Reports `ok: true` when `run` throws, which is what every check here expects from the sandbox. */
async function expectBlocked(ctx: SpikeContext, check: string, run: () => unknown): Promise<void> {
  try {
    const value = await run();

    ctx.report(check, false, { blocked: false, value: String(value) });
  } catch (error) {
    ctx.report(check, true, { blocked: true, error: String(error) });
  }
}

function tick(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function protocolSuite(ctx: SpikeContext): Promise<void> {
  const violations: Array<{ directive: string; blocked: string }> = [];

  document.addEventListener('securitypolicyviolation', (event) => {
    violations.push({ directive: event.effectiveDirective, blocked: event.blockedURI });
  });

  const scope = globalThis as Record<string, unknown>;

  ctx.report('environment', true, {
    origin: location.origin,
    href: location.href,
    isSecureContext,
    require: typeof scope.require,
    process: typeof scope.process,
    module: typeof scope.module,
    Buffer: typeof scope.Buffer,
    userAgent: navigator.userAgent,
  });

  await expectBlocked(ctx, 'blocked-eval', () => (0, eval)('1 + 1'));
  await expectBlocked(ctx, 'blocked-new-function', () => new Function('return 1')());
  const dataModule = 'data:text/javascript,export default 1';

  await expectBlocked(ctx, 'blocked-data-url-import', () => import(/* @vite-ignore */ dataModule));
  await expectBlocked(ctx, 'blocked-blob-worker', () => {
    const source = URL.createObjectURL(new Blob(['postMessage(1)'], { type: 'text/javascript' }));
    const worker = new Worker(source);

    return new Promise((resolve, reject) => {
      worker.onmessage = () => resolve('worker ran');
      worker.onerror = () => reject(new Error('worker failed to load'));
    });
  });
  await expectBlocked(ctx, 'blocked-fetch-other-site', () => fetch('https://archive.test/'));
  await expectBlocked(ctx, 'blocked-fetch-other-plugin', () => fetch('wissel-plugin://other.plugin/plugin.js'));

  const inline = document.createElement('script');

  inline.textContent = 'window.__inlineRan = true;';
  document.head.append(inline);
  await tick();
  ctx.report('blocked-inline-script', scope.__inlineRan !== true, { ran: scope.__inlineRan === true });

  const ownFile = await fetch('/plugin.js');

  ctx.report('allowed-fetch-own-file', ownFile.ok, {
    status: ownFile.status,
    type: ownFile.headers.get('content-type'),
  });

  const localStorageWorks = (() => {
    try {
      localStorage.setItem('spike', '1');

      return localStorage.getItem('spike') === '1';
    } catch {
      return false;
    }
  })();

  ctx.report('web-storage', true, { localStorage: localStorageWorks, indexedDB: typeof indexedDB });

  const opened = window.open('https://evil.test/');

  ctx.report('window-open-returns', opened === null, { returnedWindow: opened !== null });

  await tick(100);
  ctx.report('csp-violations', true, violations);

  location.assign('https://evil.test/navigated');
}

async function channelSuite(ctx: SpikeContext): Promise<void> {
  const rounds = 200;
  let started = performance.now();

  for (let i = 0; i < rounds; i++) {
    await ctx.call('echo', { i });
  }
  ctx.report('echo-small-sequential', true, { rounds, avgMs: (performance.now() - started) / rounds });

  started = performance.now();
  await Promise.all(Array.from({ length: rounds }, (_, i) => ctx.call('echo', { i })));
  ctx.report('echo-small-parallel', true, { rounds, totalMs: performance.now() - started });

  const big = 'x'.repeat(1024 * 1024);

  started = performance.now();
  const echoed = await ctx.call('echo', big);

  ctx.report('echo-1mb-string', echoed === big, { ms: performance.now() - started });

  const bytes = new Uint8Array(10 * 1024 * 1024);

  started = performance.now();
  const echoedBytes = await ctx.call('echo', bytes);

  ctx.report('echo-10mb-bytes', echoedBytes instanceof Uint8Array && echoedBytes.length === bytes.length, {
    ms: performance.now() - started,
    type: Object.prototype.toString.call(echoedBytes),
  });

  await expectBlocked(ctx, 'non-cloneable-payload-throws', () => ctx.call('echo', () => 1));
}

export async function handle(url: string, ctx: SpikeContext): Promise<void> {
  const suite = new URL(url).pathname.slice(1);

  if (suite === 'protocol') {
    await protocolSuite(ctx);
  } else if (suite === 'channel') {
    await channelSuite(ctx);
  }
}
