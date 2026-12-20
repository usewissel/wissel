import type { Migration } from '../migrate';

import { plugins } from './0001-plugins';

/**
 * The migrations of the host's database, oldest first: the n-th one brings the database to version n. A migration
 * that has shipped is never changed; a change to the schema is a new migration at the end.
 */
export const migrations: readonly Migration[] = [plugins];
