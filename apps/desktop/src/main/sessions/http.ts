import { createHostError } from '@wissel/sdk';
import type { HttpRequest } from '@wissel/sdk';
import type { ContextCallResult } from '@wissel/sdk/schemas';

import { declaredLength, hasBody, sendRequest } from './request';
import type { RequestContext } from './request';

/** The response to a request, as the host hands it to the plugin. */
export type HttpResponse = ContextCallResult<'http.request'>;

/** What a request whose body the host holds in memory is made with: what any request is, and the most its body holds. */
export interface HttpRequestContext extends RequestContext {
  /** The most bytes the response's body may hold once decoded, and why, which the refusal of a larger one tells. */
  limit: { bytes: number; reason: string };
}

/**
 * Makes `request`, a request that parsed as one of `ctx.http`, in the plugin's session as `sendRequest` makes it, and
 * resolves with its response: the address it finally reached, its status, its headers, and its body, decoded as the
 * session decodes it, in bytes of their own. Besides the refusals of `sendRequest`, it rejects as `too-large` with a
 * body above `limit`, by its `content-length` when it is not encoded, or as its bytes come.
 */
export function makeRequest(request: HttpRequest, context: HttpRequestContext): Promise<HttpResponse> {
  const { call, limit } = context;
  const method = request.method ?? 'GET';

  return sendRequest(request, context, (head) => {
    const chunks: Buffer[] = [];
    let size = 0;

    if (hasBody(method, head.status) && (declaredLength(head.headers) ?? 0) > limit.bytes) {
      throw tooLarge(call, request.url, limit);
    }

    return {
      chunk(bytes) {
        size += bytes.length;

        if (size > limit.bytes) {
          throw tooLarge(call, request.url, limit);
        }

        chunks.push(bytes);
      },
      end: () => ({ ...head, body: joined(chunks, size) }),
    };
  });
}

/** The bytes of `chunks`, `size` of them in all, in an array of their own. */
function joined(chunks: readonly Buffer[], size: number): Uint8Array<ArrayBuffer> {
  const body = new Uint8Array(size);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }

  return body;
}

function tooLarge(call: string, url: string, { bytes, reason }: HttpRequestContext['limit']): Error {
  return createHostError({
    code: 'too-large',
    message: `${call} was refused: the response of ${url} is larger than ${bytes / 2 ** 20} MiB, ${reason}`,
  });
}
