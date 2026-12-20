import type { WebContents, WebFrameMain } from 'electron';
import { describe, expect, it } from 'vitest';

import { isInterfaceFrame } from './host-frame';

const PAGE_URL = 'wissel-host://app/index.html';

const mainFrame = { processId: 4, routingId: 1, url: PAGE_URL };
const contents = { mainFrame } as unknown as WebContents;

function frame(overrides: Partial<typeof mainFrame> = {}): WebFrameMain {
  return { ...mainFrame, ...overrides } as unknown as WebFrameMain;
}

describe('isInterfaceFrame', () => {
  it('accepts the main frame of the host window on the page it loaded', () => {
    expect(isInterfaceFrame(frame(), contents, PAGE_URL)).toBe(true);
  });

  it('accepts another address on the same origin', () => {
    expect(isInterfaceFrame(frame({ url: 'wissel-host://app/index.html#home' }), contents, PAGE_URL)).toBe(true);
  });

  it('accepts the page of the dev server', () => {
    const devFrame = frame({ url: 'http://localhost:5173/' });
    const devContents = { mainFrame: devFrame } as unknown as WebContents;

    expect(isInterfaceFrame(devFrame, devContents, 'http://localhost:5173')).toBe(true);
  });

  it.each([
    ['a frame inside the page', frame({ routingId: 2 })],
    ['a frame of another process', frame({ processId: 5 })],
    ['the main frame on another site', frame({ url: 'https://example.com/' })],
    ['the main frame on a plugin origin', frame({ url: 'wissel-plugin://example.archive/' })],
    ['the main frame on another host of the scheme', frame({ url: 'wissel-host://other/index.html' })],
    ['the main frame without an address', frame({ url: '' })],
    ['no frame', null],
  ])('refuses %s', (_case, sender) => {
    expect(isInterfaceFrame(sender, contents, PAGE_URL)).toBe(false);
  });

  it('refuses every frame while no host window is open', () => {
    expect(isInterfaceFrame(frame(), undefined, PAGE_URL)).toBe(false);
  });

  it('refuses a dev server on another port', () => {
    const devFrame = frame({ url: 'http://localhost:5174/' });
    const devContents = { mainFrame: devFrame } as unknown as WebContents;

    expect(isInterfaceFrame(devFrame, devContents, 'http://localhost:5173')).toBe(false);
  });
});
