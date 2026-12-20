import { Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { useHostStore } from '../../state/store';

import { LinkField } from './link-field';
import { PluginCards } from './plugin-cards';
import classes from './home-screen.module.css';

export function HomeScreen() {
  const { t } = useTranslation();
  const app = useHostStore((state) => state.app);

  return (
    <main className={classes.screen}>
      <LinkField />
      <PluginCards />
      <Text size="xs" color="secondary">
        {t('app.version', { name: app.name, version: app.version })}
      </Text>
    </main>
  );
}
