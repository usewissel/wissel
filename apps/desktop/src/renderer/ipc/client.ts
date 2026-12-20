import type { HostBridge } from '../../shared/ipc/bridge';

declare global {
  interface Window {
    wissel: HostBridge;
  }
}

/** The channel to the main process. */
export const client: HostBridge = window.wissel;

/** The message of a call the main process refused or failed, which a rejected call carries alone. */
export function failureMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
