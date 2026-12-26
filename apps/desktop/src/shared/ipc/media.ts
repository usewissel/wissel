/** The host of the host protocol that serves the interface the images the host holds. */
export const MEDIA_HOST = 'media';

/** The origin of the images the host holds, which the interface's Content Security Policy allows in `img-src`. */
export const MEDIA_ORIGIN = `wissel-host://${MEDIA_HOST}`;

/** The address of the icon of the installed plugin `id`, which changes with `revision` whenever its files are read again. */
export function pluginIconUrl(id: string, revision: number): string {
  return `${MEDIA_ORIGIN}/plugins/${id}/icon?v=${revision}`;
}

/** The address of the icon of the plugin held for review under `token`. */
export function reviewIconUrl(token: string): string {
  return `${MEDIA_ORIGIN}/reviews/${token}/icon`;
}

/** The address of the thumbnail of the option at `index` of the open picker `token`. */
export function pickerThumbnailUrl(token: string, index: number): string {
  return `${MEDIA_ORIGIN}/pickers/${token}/${index}`;
}

/** The address of the thumbnail of the download item `id`. */
export function downloadThumbnailUrl(id: number): string {
  return `${MEDIA_ORIGIN}/downloads/${id}/thumbnail`;
}
