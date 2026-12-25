/** The channel on which the main process hands a sandbox's preload the sandbox's port, with a `SandboxStart`. */
export const SANDBOX_PORT_CHANNEL = 'wissel:sandbox-port';

/** The type of the message in which a sandbox's preload hands the loader's page the sandbox's port. */
export const PAGE_PORT_MESSAGE = 'wissel:port';

/** What the main process tells a sandbox along with its port. */
export interface SandboxStart {
  /** The path of the plugin's code among its files. */
  entry: string;
}

/** The message in which a sandbox's preload hands the loader's page the sandbox's port, which travels in its ports. */
export interface PagePortMessage extends SandboxStart {
  type: typeof PAGE_PORT_MESSAGE;
}
