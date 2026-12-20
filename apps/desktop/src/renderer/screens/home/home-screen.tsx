import { useState } from 'react';
import { Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { useHostStore } from '../../state/store';

import { InstallReview, LinkField, PluginCards, PluginInstall } from './components';
import type { ShownOutcome } from './components';
import classes from './home-screen.module.css';

export function HomeScreen() {
  const { t } = useTranslation();
  const app = useHostStore((state) => state.app);
  const [outcome, setOutcome] = useState<ShownOutcome | null>(null);

  return (
    <main className={classes.screen}>
      <LinkField />
      <PluginInstall onOutcome={setOutcome} />
      <PluginCards onReview={setOutcome} />
      <Text size="xs" color="secondary">
        {t('app.version', { name: app.name, version: app.version })}
      </Text>
      {outcome && <InstallReview outcome={outcome} onClose={() => setOutcome(null)} />}
    </main>
  );
}
