export { appMenuTemplate } from './app-menu';
export type { HostImage, HostMedia } from './host-media';
export { hostScheme } from './host-protocol';
export { setUpHostSession } from './host-session';
export {
  createHostWindow,
  hostWebContents,
  hostWindowFocused,
  isHostFrame,
  requestAttention,
  showHostWindow,
} from './host-window';
export { showNotification } from './notifications';
export { guardQuit } from './quit';
export type { UnfinishedDownloads } from './quit';
export { askToQuit } from './quit-dialog';
export { guardWebContents } from './web-contents';
export type { WebContentsGuard } from './web-contents';
