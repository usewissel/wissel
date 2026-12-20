import type { IpcMain, WebFrameMain } from 'electron';
import * as z from 'zod';

import { calls } from '../../shared/ipc/contract';
import type { CallChannel, CallResult } from '../../shared/ipc/contract';

type ParsedArgs<Channel extends CallChannel> = z.output<(typeof calls)[Channel]['args']>;

/**
 * Handles the calls on `channel` with `handler`, which receives a call's argument once it parses against the channel's
 * schema. A call from a frame that `isHostFrame` does not accept is refused before its argument is read, and a call
 * whose argument does not parse is refused with the issues; neither reaches `handler`.
 */
export function handleCall<Channel extends CallChannel>(
  ipcMain: Pick<IpcMain, 'handle'>,
  channel: Channel,
  isHostFrame: (frame: WebFrameMain | null) => boolean,
  handler: (args: ParsedArgs<Channel>) => CallResult<Channel> | Promise<CallResult<Channel>>
): void {
  ipcMain.handle(channel, (event, args: unknown) => {
    if (!isHostFrame(event.senderFrame)) {
      throw new Error(`Refused ${channel}: the call does not come from the host interface`);
    }

    const schema: (typeof calls)[Channel]['args'] = calls[channel].args;
    const parsed = schema.safeParse(args);

    if (!parsed.success) {
      throw new Error(`Refused ${channel}: ${z.prettifyError(parsed.error)}`);
    }

    return handler(parsed.data as ParsedArgs<Channel>);
  });
}
