import { Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import classes from './downloads-screen.module.css';

export function DownloadsScreen() {
  const { t } = useTranslation();

  return (
    <main className={classes.screen}>
      <Text color="secondary">{t('downloads.empty')}</Text>
    </main>
  );
}
