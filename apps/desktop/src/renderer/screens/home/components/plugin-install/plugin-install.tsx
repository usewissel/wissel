import { useState } from 'react';
import { Button, Heading, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { client, failureMessage } from '../../../../ipc/client';
import type { ShownOutcome } from '../install-review';

import classes from './plugin-install.module.css';

interface PluginInstallProps {
  /** Shows what came of a plugin the user chose: the plugin held for review, or why it is refused. */
  onOutcome: (outcome: ShownOutcome) => void;
}

/** The heading of the plugins and the actions that install one: from a `.wissel` file, or from a folder for developers. */
export function PluginInstall({ onOutcome }: PluginInstallProps) {
  const { t } = useTranslation();
  const [choosing, setChoosing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(channel: 'plugins:choose-archive' | 'plugins:choose-folder') {
    setChoosing(true);
    setError(null);

    try {
      const outcome = await client.invoke(channel, undefined);

      if (outcome.kind !== 'cancelled') {
        onOutcome(outcome);
      }
    } catch (cause) {
      setError(failureMessage(cause));
    } finally {
      setChoosing(false);
    }
  }

  return (
    <div className={classes.install}>
      <div className={classes.bar}>
        <Heading tag="h2" size="xs">
          {t('home.plugins.label')}
        </Heading>
        <div className={classes.actions}>
          <Button
            variant="ghost"
            color="secondary"
            disabled={choosing}
            onClick={() => void choose('plugins:choose-folder')}>
            {t('home.plugins.loadFromFolder')}
          </Button>
          <Button disabled={choosing} onClick={() => void choose('plugins:choose-archive')}>
            {t('home.plugins.installFromFile')}
          </Button>
        </div>
      </div>
      {error !== null && (
        <Text size="s" color="danger">
          {t('home.plugins.failed', { message: error })}
        </Text>
      )}
    </div>
  );
}
