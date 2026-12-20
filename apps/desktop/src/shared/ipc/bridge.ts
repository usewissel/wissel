import type { CallArgs, CallChannel, CallResult, EventChannel, EventPayload } from './contract';

/** The channel between the host interface and the main process, which the interface's preload exposes. */
export interface HostBridge {
  /** Calls `channel` in the main process with `args`, and resolves with its result. */
  invoke<Channel extends CallChannel>(channel: Channel, args: CallArgs<Channel>): Promise<CallResult<Channel>>;
  /**
   * Passes `listener` the payload of every event the main process sends on `channel`, until the returned function is
   * called.
   */
  on<Channel extends EventChannel>(channel: Channel, listener: (payload: EventPayload<Channel>) => void): () => void;
}
