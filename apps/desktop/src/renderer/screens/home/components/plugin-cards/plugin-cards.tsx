import { Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { useHostStore } from '../../../../state/store';
import type { ShownOutcome } from '../install-review';
import { PluginCard } from '../plugin-card';

import classes from './plugin-cards.module.css';

interface PluginCardsProps {
  /** The ids of the plugins that fit the link in the field, in the order to show them, or `null` with no link. */
  fitting: readonly string[] | null;
  /** The link in the field, which every card offers to open with its plugin, or `null` with none to open. */
  url: string | null;
  /** Shows a plugin held for review again, as one asking for access the user has not granted is. */
  onReview: (outcome: ShownOutcome) => void;
  /** Opens the settings form of the plugin `id`. */
  onSettings: (id: string) => void;
}

/**
 * The installed plugins: with a link in the field, those that fit it, in the order given; with none, every one, in the
 * order they were first installed.
 */
export function PluginCards({ fitting, url, onReview, onSettings }: PluginCardsProps) {
  const { t } = useTranslation();
  const installed = useHostStore((state) => state.plugins);
  const byId = new Map(installed.map((plugin) => [plugin.id, plugin]));
  const plugins = fitting === null ? installed : fitting.flatMap((id) => byId.get(id) ?? []);

  if (plugins.length === 0) {
    return (
      <section className={classes.empty} aria-label={t('home.plugins.label')}>
        <Text color="secondary">{fitting === null ? t('home.plugins.empty') : t('home.plugins.noMatch')}</Text>
      </section>
    );
  }

  return (
    <section className={classes.cards} aria-label={t('home.plugins.label')}>
      {plugins.map((plugin) => (
        <PluginCard key={plugin.id} plugin={plugin} url={url} onReview={onReview} onSettings={onSettings} />
      ))}
    </section>
  );
}
