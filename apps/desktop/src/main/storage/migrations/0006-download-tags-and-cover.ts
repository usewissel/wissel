import type { Migration } from '../migrate';

/** The tags and the address of the cover a download request gave its item, which a retry writes into its file again. */
export const downloadTagsAndCover: Migration = {
  name: 'download-tags-and-cover',
  sql: `
    -- the tags of the request, as JSON
    ALTER TABLE downloads ADD COLUMN tags TEXT CHECK (json_valid(tags));

    -- the address of the cover of the request
    ALTER TABLE downloads ADD COLUMN cover TEXT;
  `,
};
