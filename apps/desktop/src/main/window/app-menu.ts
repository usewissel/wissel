import type { MenuItemConstructorOptions } from 'electron';

/** What the app's menu depends on: the system the app runs on, and whether it runs packaged or from source. */
export interface AppMenuOptions {
  platform: NodeJS.Platform;
  packaged: boolean;
}

/**
 * The app's menu, made of Electron's roles: the app's own menu on macOS, and a File menu elsewhere; Edit, which gives
 * the fields of every window the shortcuts for undoing, cutting, copying, pasting and selecting; Window; and, only while
 * the app runs from source, View, with reloading the page and its DevTools. The packaged app's menu opens no DevTools.
 */
export function appMenuTemplate({ platform, packaged }: AppMenuOptions): MenuItemConstructorOptions[] {
  const macOS = platform === 'darwin';
  const menus: MenuItemConstructorOptions[] = [
    macOS ? { role: 'appMenu' } : { role: 'fileMenu' },
    {
      role: 'editMenu',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      role: 'windowMenu',
      submenu: macOS
        ? [{ role: 'minimize' }, { role: 'zoom' }, { role: 'close' }, { type: 'separator' }, { role: 'front' }]
        : [{ role: 'minimize' }, { role: 'close' }],
    },
  ];

  if (!packaged) {
    menus.push({ role: 'viewMenu', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }] });
  }

  return menus;
}
