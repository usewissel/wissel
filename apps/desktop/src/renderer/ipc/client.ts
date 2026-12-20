import type { HostBridge } from '../../shared/ipc/bridge';

declare global {
  interface Window {
    wissel: HostBridge;
  }
}

/** The channel to the main process. */
export const client: HostBridge = window.wissel;
