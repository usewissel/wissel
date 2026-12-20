import { MEDIA_ORIGIN } from '../../shared/ipc/media';

/** The Content Security Policy of the host interface, the same in development and in the packaged app. */
export const HOST_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' ${MEDIA_ORIGIN}`,
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');
