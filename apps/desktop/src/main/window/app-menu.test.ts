import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it } from 'vitest';

import { appMenuTemplate } from './app-menu';

/** The roles of `items` and of their submenus, depth first. */
function roles(items: readonly MenuItemConstructorOptions[]): string[] {
  return items.flatMap((item) => [
    ...(item.role === undefined ? [] : [item.role]),
    ...(Array.isArray(item.submenu) ? roles(item.submenu) : []),
  ]);
}

/** The roles of the submenu of the menu whose role is `role` in `menus`. */
function submenuRoles(menus: readonly MenuItemConstructorOptions[], role: string): string[] {
  const menu = menus.find((item) => item.role === role);

  return Array.isArray(menu?.submenu) ? roles(menu.submenu) : [];
}

describe('appMenuTemplate', () => {
  it("starts with the app's own menu on macOS, and with a File menu elsewhere", () => {
    expect(appMenuTemplate({ platform: 'darwin', packaged: true })[0]).toEqual({ role: 'appMenu' });
    expect(appMenuTemplate({ platform: 'linux', packaged: true })[0]).toEqual({ role: 'fileMenu' });
  });

  it.each(['darwin', 'linux', 'win32'] as const)('gives the fields on %s the shortcuts of editing', (platform) => {
    expect(submenuRoles(appMenuTemplate({ platform, packaged: true }), 'editMenu')).toEqual([
      'undo',
      'redo',
      'cut',
      'copy',
      'paste',
      'selectAll',
    ]);
  });

  it('closes and minimizes windows, and on macOS zooms them and brings them all to the front', () => {
    expect(submenuRoles(appMenuTemplate({ platform: 'darwin', packaged: true }), 'windowMenu')).toEqual([
      'minimize',
      'zoom',
      'close',
      'front',
    ]);
    expect(submenuRoles(appMenuTemplate({ platform: 'win32', packaged: true }), 'windowMenu')).toEqual([
      'minimize',
      'close',
    ]);
  });

  it('offers reloading and DevTools while the app runs from source', () => {
    expect(submenuRoles(appMenuTemplate({ platform: 'darwin', packaged: false }), 'viewMenu')).toEqual([
      'reload',
      'toggleDevTools',
    ]);
  });

  it.each(['darwin', 'linux', 'win32'] as const)('offers neither on %s once the app is packaged', (platform) => {
    const menus = appMenuTemplate({ platform, packaged: true });

    expect(roles(menus)).not.toContain('toggleDevTools');
    expect(roles(menus)).not.toContain('reload');
    expect(menus.map((menu) => menu.role)).not.toContain('viewMenu');
  });
});
