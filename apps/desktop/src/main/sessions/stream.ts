import type { HttpRequest } from '@wissel/sdk';

import { declaredLength, failed, hasBody, sendRequest } from './request';
import type { RequestContext, ResponseHead } from './request';

/** The head of the response to a stream's request, and the bytes its body is to hold. */
export interface StreamHead extends ResponseHead {
  /** The bytes of the body by its `content-length`, for a body that is not encoded; `null` when that is not known. */
  size: number | null;
}

/** Takes the pieces of a stream's body, one at a time: the next waits until the promise it returns settles. */
export type StreamSink = (bytes: Uint8Array) => Promise<void>;

/**
 * Makes `request`, the `GET` of a stream of a download, in the plugin's session as `sendRequest` makes it, with no
 * limit on its body, and hands the response's head to `receive`, which gives the sink the body goes to, or throws to
 * stop the request, as for a status the download does not take. While the sink takes a piece, the response waits,
 * and no time counts towards the 30 seconds without a byte. It resolves with the bytes the body held, and rejects as
 * `sendRequest` does, with what `receive` or the sink throws, and as `network` with a body that ends at another size
 * than its head told.
 */
export function streamRequest(
  request: Pick<HttpRequest, 'url' | 'headers'>,
  context: RequestContext,
  receive: (head: StreamHead) => StreamSink
): Promise<number> {
  return sendRequest(request, context, (head) => {
    const size = hasBody('GET', head.status) ? (declaredLength(head.headers) ?? null) : null;
    const sink = receive({ ...head, size });
    let received = 0;

    return {
      chunk(bytes) {
        received += bytes.length;

        return sink(bytes);
      },
      end() {
        if (size !== null && received !== size) {
          throw failed(
            context.call,
            `the body of ${head.url} ended after ${received} of the ${size} bytes its content-length tells`
          );
        }

        return received;
      },
    };
  });
}
