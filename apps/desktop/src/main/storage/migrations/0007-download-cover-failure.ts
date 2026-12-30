import type { Migration } from '../migrate';

/** Why the cover of a download item that finished could not be had: such an item is saved without it. */
export const downloadCoverFailure: Migration = {
  name: 'download-cover-failure',
  sql: `
    -- why the cover the request named could not be had, as JSON, for an item that finished without it
    ALTER TABLE downloads ADD COLUMN cover_failure TEXT
      CHECK (json_valid(cover_failure))
      CHECK (cover_failure IS NULL OR state = 'finished');
  `,
};
