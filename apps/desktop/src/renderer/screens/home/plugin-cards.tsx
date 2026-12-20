import { Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import classes from './plugin-cards.module.css';

export function PluginCards() {
  const { t } = useTranslation();

  return (
    <section className={classes.cards} aria-label={t('home.plugins.label')}>
      <Text color="secondary">{t('home.plugins.empty')}</Text>
    </section>
  );
}
