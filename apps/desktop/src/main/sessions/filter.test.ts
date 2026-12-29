import { describe, expect, it } from 'vitest';

import { filterAllows } from './filter';

describe('filterAllows', () => {
  it('lets through http and https on the sites, on any port', () => {
    const sites = ['archive.org', '*.archive.org', 'localhost'];

    expect(filterAllows(sites, 'https://archive.org/details/x')).toBe(true);
    expect(filterAllows(sites, 'http://ia800.us.archive.org:8080/x.mp4')).toBe(true);
    expect(filterAllows(sites, 'http://localhost:3000/')).toBe(true);
  });

  it('cancels a site the plugin does not declare, and every site while it has none', () => {
    expect(filterAllows(['archive.org'], 'https://example.com/')).toBe(false);
    expect(filterAllows([], 'https://archive.org/')).toBe(false);
  });

  it("cancels the local network and the user's own computer under every public site", () => {
    expect(filterAllows(['*'], 'https://example.com/')).toBe(true);
    expect(filterAllows(['*'], 'http://127.0.0.1/')).toBe(false);
    expect(filterAllows(['*'], 'http://[::1]/')).toBe(false);
    expect(filterAllows(['*'], 'http://localhost/')).toBe(false);
    expect(filterAllows(['*'], 'http://192.168.1.1/')).toBe(false);
  });

  it('lets a WebSocket through to the sites, as http and https, and cancels one to any other', () => {
    const sites = ['archive.org', '*.archive.org'];

    expect(filterAllows(sites, 'wss://archive.org/socket')).toBe(true);
    expect(filterAllows(sites, 'ws://ws.archive.org:8080/')).toBe(true);
    expect(filterAllows(sites, 'wss://example.com/')).toBe(false);
    expect(filterAllows(['*'], 'ws://127.0.0.1/')).toBe(false);
  });

  it.each(['ftp://archive.org/', 'file:///etc/passwd', 'data:,x', 'blob:https://archive.org/x', 'not a url'])(
    'cancels %j, which is no address of the web or of a WebSocket',
    (url) => {
      expect(filterAllows(['*', 'localhost', 'archive.org'], url)).toBe(false);
    }
  );
});
