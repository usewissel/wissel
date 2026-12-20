/** Something that keeps a plugin from passing the host's check, told for the plugin's author. */
export interface Problem {
  /** The path inside the plugin of the file or archive entry it is in, or `null` for the plugin as a whole. */
  file: string | null;
  /** Where in that file, such as `permissions.sites.0` in the manifest, or `null` for the file as a whole. */
  path: string | null;
  message: string;
}
