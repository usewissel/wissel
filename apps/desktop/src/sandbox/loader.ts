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
  harden?: string[];
  sentAt?: number;
}

/** Deletes every WebRTC interface from the page's globals and returns what was there and what is left. */
function removeWebRtc(): { removed: string[]; left: string[] } {
  const scope = globalThis as Record<string, unknown>;
  const names = Object.getOwnPropertyNames(globalThis).filter((name) => /^(webkit)?RTC/.test(name));

  for (const name of names) {
    delete scope[name];
  }

  return { removed: names, left: names.filter((name) => name in globalThis) };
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

    if (message.type === 'ping') {
      port.postMessage({ type: 'pong', sentAt: message.sentAt });
    }

    if (message.type === 'run' && message.url && message.entry) {
      try {
        if (message.harden?.includes('webrtc')) {
          ctx.report('loader:webrtc-removed', true, removeWebRtc());
        }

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
