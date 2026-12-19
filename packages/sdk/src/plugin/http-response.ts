import type { HttpResponseData } from '../schemas/context/http.js';

/** A response to a request made through `ctx.http`: its data, with ways to read the body. */
export interface HttpResponse extends HttpResponseData {
  /** The body as text, in the charset its `content-type` names, or in UTF-8 if it names none the runtime knows. */
  text(): string;

  /** The body parsed as JSON; throws a `SyntaxError` if it is not JSON. */
  json(): unknown;
}

/** Gives the data of a response, as the host hands it over, the methods of `HttpResponse`. */
export function toHttpResponse(data: HttpResponseData): HttpResponse {
  return {
    ...data,
    text: () => decode(data),
    json: () => JSON.parse(decode(data)) as unknown,
  };
}

function decode(data: HttpResponseData): string {
  const charset = data.headers['content-type']?.match(/;\s*charset\s*=\s*"?([^";\s]+)/i)?.[1];
  let decoder: TextDecoder;

  try {
    decoder = new TextDecoder(charset ?? 'utf-8');
  } catch {
    decoder = new TextDecoder('utf-8');
  }

  return decoder.decode(data.body);
}
