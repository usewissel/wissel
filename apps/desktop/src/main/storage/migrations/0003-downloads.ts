import type { Migration } from '../migrate';

/**
 * The download items the plugins queued, one row per item: those not over yet make the queue, the rest the history.
 * A plugin's rows stay when it is removed, and so do the files they name.
 */
export const downloads: Migration = {
  name: 'downloads',
  sql: `
    CREATE TABLE downloads (
      -- names the item in the interface, in the address of its thumbnail and in the name of its partial file;
      -- never given twice
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      -- the plugin that queued the item; its history outlives it, so the id refers to no row of plugins
      plugin_id TEXT NOT NULL,
      -- the plugin's own key for what the item downloads
      item_key TEXT,
      title TEXT,
      -- the streams of the request, their addresses and headers, as JSON: what a retry downloads again
      streams TEXT NOT NULL CHECK (json_valid(streams)),
      -- the path the plugin asked for, relative to its download folder
      path TEXT NOT NULL,
      -- the absolute path of the plugin's download folder when the item was queued
      folder TEXT NOT NULL,
      -- the path the file was saved at once the item finished, relative to folder: path, or a free name beside it
      saved_path TEXT,
      -- the bytes of the saved file
      size INTEGER,
      -- queued for an item not over yet, downloading or waiting for its turn
      state TEXT NOT NULL CHECK (state IN ('queued', 'finished', 'failed', 'cancelled', 'stopped')),
      -- why the item failed or stopped, as JSON
      outcome TEXT CHECK (json_valid(outcome)),
      -- the type of the item's thumbnail, kept in a file of its own, if it has one
      thumbnail TEXT CHECK (thumbnail IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp')),
      -- when the item was last queued, at first or for a retry, in milliseconds since the epoch: the queue's order
      queued_at INTEGER NOT NULL,
      -- when the item was over, in milliseconds since the epoch: the history's order
      ended_at INTEGER,
      CHECK ((state = 'queued') = (ended_at IS NULL)),
      CHECK ((state = 'finished') = (saved_path IS NOT NULL AND size IS NOT NULL)),
      CHECK ((state IN ('failed', 'stopped')) = (outcome IS NOT NULL))
    ) STRICT;

    CREATE INDEX downloads_by_key ON downloads (plugin_id, item_key);

    CREATE INDEX downloads_by_end ON downloads (ended_at, id);
  `,
};
