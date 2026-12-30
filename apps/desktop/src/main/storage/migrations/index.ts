import type { Migration } from '../migrate';

import { plugins } from './0001-plugins';
import { rememberedChoices } from './0002-remembered-choices';
import { downloads } from './0003-downloads';
import { pluginSettingsAndStorage } from './0004-plugin-settings-and-storage';
import { downloadsToRetry } from './0005-downloads-to-retry';
import { downloadTagsAndCover } from './0006-download-tags-and-cover';
import { downloadCoverFailure } from './0007-download-cover-failure';

/**
 * The migrations of the host's database, oldest first: the n-th one brings the database to version n. A migration
 * that has shipped is never changed; a change to the schema is a new migration at the end.
 */
export const migrations: readonly Migration[] = [
  plugins,
  rememberedChoices,
  downloads,
  pluginSettingsAndStorage,
  downloadsToRetry,
  downloadTagsAndCover,
  downloadCoverFailure,
];
