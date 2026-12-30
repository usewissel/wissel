import type { Migration } from '../migrate';

/**
 * The download items that failed or stopped, by plugin and in the order they were first queued: those that retrying
 * every item queues again, and those it counts.
 */
export const downloadsToRetry: Migration = {
  name: 'downloads-to-retry',
  sql: `
    CREATE INDEX downloads_to_retry ON downloads (plugin_id, id) WHERE state IN ('failed', 'stopped')
  `,
};
