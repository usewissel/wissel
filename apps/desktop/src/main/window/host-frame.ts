import type { WebContents, WebFrameMain } from 'electron';

/**
 * Whether `frame` is the main frame of `contents`, the web contents of the host window, and shows a page on the origin
 * of `pageUrl`, the address the window loads the interface from.
 */
export function isInterfaceFrame(
  frame: WebFrameMain | null,
  contents: WebContents | undefined,
  pageUrl: string
): boolean {
  if (!frame || !contents) {
    return false;
  }

  const { mainFrame } = contents;

  if (frame.processId !== mainFrame.processId || frame.routingId !== mainFrame.routingId) {
    return false;
  }

  const url = URL.parse(frame.url);
  const page = new URL(pageUrl);

  return url !== null && url.protocol === page.protocol && url.host === page.host;
}
