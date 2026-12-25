import * as z from 'zod';

import { addRepeatIssues, httpUrlSchema } from '../common.js';

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const LOWER_CASE_HEADER_NAME = /^[!#$%&'*+.^_`|~0-9a-z-]+$/;

const FORBIDDEN_HEADERS = new Set([
  'cookie',
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
]);

const FORBIDDEN_HEADER_PREFIX = 'proxy-';

/** The most a body of `ctx.http` holds, in bytes, a request's and a response's alike: 16 MiB. */
export const MAX_HTTP_BODY_BYTES = 16 * 2 ** 20;

const encoder = new TextEncoder();

/**
 * The headers a plugin sets on a request or a stream: names are tokens, values hold no control character, and no
 * name repeats in another case. A plugin may not set `Cookie`, since the cookies of a request are its session's
 * alone, nor `Host`, which would lead a request on a shared server past the sites it declared, nor the headers the
 * network stack writes itself.
 */
export const headersSchema = z
  .record(z.string().regex(HEADER_NAME), z.string().regex(/^\P{Cc}*$/u))
  .superRefine((headers, ctx) => {
    const names = Object.keys(headers);
    const lowerCaseNames = names.map((name) => name.toLowerCase());

    lowerCaseNames.forEach((name, index) => {
      if (FORBIDDEN_HEADERS.has(name) || name.startsWith(FORBIDDEN_HEADER_PREFIX)) {
        ctx.addIssue({
          code: 'custom',
          message: `A plugin may not set the ${names[index]} header`,
          path: [names[index]],
        });
      }
    });

    addRepeatIssues(lowerCaseNames, ctx, (index) => [names[index]]);
  });

/**
 * A request a plugin asks the host to make in its session (`ctx.http`). Its body, text counted in UTF-8, holds at most
 * `MAX_HTTP_BODY_BYTES`.
 */
export const httpRequestSchema = z
  .strictObject({
    url: httpUrlSchema,
    method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']).optional(),
    headers: headersSchema.optional(),
    body: z.union([z.string(), z.instanceof(Uint8Array)]).optional(),
  })
  .superRefine((request, ctx) => {
    const method = request.method ?? 'GET';

    if (request.body !== undefined && (method === 'GET' || method === 'HEAD')) {
      ctx.addIssue({ code: 'custom', message: `A ${method} request has no body`, path: ['body'] });
    }

    if (request.body !== undefined && byteLength(request.body) > MAX_HTTP_BODY_BYTES) {
      ctx.addIssue({ code: 'custom', message: 'A request carries a body of at most 16 MiB', path: ['body'] });
    }
  });

/**
 * The response the host hands back for a request: the address the request finally reached after its redirects,
 * the headers with lower-case names and without `Set-Cookie`, and the body as bytes.
 */
export const httpResponseSchema = z.strictObject({
  url: httpUrlSchema,
  status: z.int().min(100).max(599),
  headers: z
    .record(z.string().regex(LOWER_CASE_HEADER_NAME), z.string())
    .refine((headers) => !('set-cookie' in headers), 'A response passes no Set-Cookie header to the plugin'),
  body: z.instanceof(Uint8Array),
});

export type HttpHeaders = z.infer<typeof headersSchema>;

export type HttpRequest = z.infer<typeof httpRequestSchema>;

/** The response to a request as the host hands it over: data only. */
export type HttpResponseData = z.infer<typeof httpResponseSchema>;

function byteLength(body: string | Uint8Array): number {
  return typeof body === 'string' ? encoder.encode(body).byteLength : body.byteLength;
}
