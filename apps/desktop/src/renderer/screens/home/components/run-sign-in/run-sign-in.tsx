import { useState } from 'react';
import { Button, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import type { SignInRequest } from '../../../../../shared/ipc/signin';
import { client, failureMessage } from '../../../../ipc/client';

import classes from './run-sign-in.module.css';

interface RunSignInProps {
  request: SignInRequest;
  /** The name of the plugin that asks. */
  name: string;
}

/**
 * A plugin's request, in its run, that the user sign in: the site of the sign-in page it asks for, a button that opens
 * the plugin's sign-in window at that page, or brings the window to the front, and one that declines the request. The
 * request goes once the window is closed or the user declines it.
 */
export function RunSignIn({ request, name }: RunSignInProps) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const site = new URL(request.page).host;

  async function command(work: () => Promise<void>) {
    setError(null);

    try {
      await work();
    } catch (cause) {
      setError(failureMessage(cause));
    }
  }

  return (
    <section className={classes.request} aria-label={t('home.runs.signIn.label', { name })}>
      <Text size="s">{t('home.runs.signIn.text', { name, site })}</Text>
      <div className={classes.actions}>
        <Button
          size="s"
          onClick={() => void command(() => client.invoke('sign-in:open', { id: request.plugin, page: request.page }))}>
          {t('home.runs.signIn.open')}
        </Button>
        <Button
          size="s"
          variant="ghost"
          color="secondary"
          aria-label={t('home.runs.signIn.skipLabel', { name })}
          onClick={() => void command(() => client.invoke('sign-in:skip', { token: request.token }))}>
          {t('home.runs.signIn.skip')}
        </Button>
      </div>
      {error !== null && (
        <Text size="s" color="danger">
          {t('home.plugins.failed', { message: error })}
        </Text>
      )}
    </section>
  );
}
