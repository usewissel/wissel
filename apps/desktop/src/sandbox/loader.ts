export interface SpikeContext {
  call(method: string, payload?: unknown): Promise<unknown>;
  report(check: string, ok: boolean, detail?: unknown): void;
}

interface PluginModule {
  handle(url: string, ctx: SpikeContext): Promise<void>;
}

interface HostMessage {
  type: string;
  id?: number;
  result?: unknown;
  url?: string;
  entry?: string;
}

function start(port: MessagePort): void {
  const pending = new Map<number, (result: unknown) => void>();
  let nextId = 0;

  const ctx: SpikeContext = {
    call(method, payload) {
      const id = nextId++;

      return new Promise((resolve) => {
        pending.set(id, resolve);
        port.postMessage({ type: 'call', id, method, payload });
      });
    },
    report(check, ok, detail) {
      port.postMessage({ type: 'report', check, ok, detail });
    },
  };

  port.onmessage = async (event: MessageEvent<HostMessage>) => {
    const message = event.data;

    if (message.type === 'result' && message.id !== undefined) {
      pending.get(message.id)?.(message.result);
      pending.delete(message.id);
    }

    if (message.type === 'run' && message.url && message.entry) {
      try {
        const plugin = (await import(/* @vite-ignore */ message.entry)) as PluginModule;

        await plugin.handle(message.url, ctx);
        port.postMessage({ type: 'done' });
      } catch (error) {
        port.postMessage({ type: 'error', error: String(error) });
      }
    }
  };

  port.postMessage({ type: 'ready', origin: location.origin });
}

window.addEventListener('message', (event: MessageEvent<{ type?: string }>) => {
  if (event.source === window && event.data?.type === 'wissel:port' && event.ports[0]) {
    start(event.ports[0]);
  }
});
