/** A plugin's `apiVersion`: a caret range on a minor version of Wissel, `^X.Y.0` (ADR-0009). */
export const API_VERSION_PATTERN = /^\^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.0$/;

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:[-+]|$)/;

/**
 * Whether a plugin that declares `apiVersion` runs on Wissel `version`. `^0.Y.0` allows Wissel 0.Y alone, and
 * `^X.Y.0` with X above 0 allows Wissel X.Y and every later X.Z, as caret ranges do; the patch, pre-release and build
 * of `version` do not count. `false` when `apiVersion` is not of that form or `version` is not a version.
 */
export function apiVersionAllows(apiVersion: string, version: string): boolean {
  const wissel = VERSION_PATTERN.exec(version);

  if (!API_VERSION_PATTERN.test(apiVersion) || !wissel) {
    return false;
  }

  const [major, minor] = apiVersion.slice(1).split('.').map(Number);
  const wisselMajor = Number(wissel[1]);
  const wisselMinor = Number(wissel[2]);

  if (wisselMajor !== major) {
    return false;
  }

  return major === 0 ? wisselMinor === minor : wisselMinor >= minor;
}
