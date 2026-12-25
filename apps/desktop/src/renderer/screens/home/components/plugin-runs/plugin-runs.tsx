import { useState } from 'react';
import { Button, Heading, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import type { Run } from '../../../../../shared/ipc/runs';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';

import classes from './plugin-runs.module.css';

const STOPPED = {
  changed: 'home.runs.stopped.changed',
  gone: 'home.runs.stopped.gone',
  'timed-out': 'home.runs.stopped.timedOut',
} as const;

/**
 * The last run of each plugin that has one, in the order they started: the plugin, the link it was handed, and where
 * its handling stands; a run that is going on can be cancelled, and one that is over closed.
 */
export function PluginRuns() {
  const { t } = useTranslation();
  const runs = useHostStore((state) => state.runs);
  const plugins = useHostStore((state) => state.plugins);

  if (runs.length === 0) {
    return null;
  }

  const names = new Map(plugins.map((plugin) => [plugin.id, plugin.details?.name ?? plugin.id]));

  return (
    <section className={classes.runs} aria-label={t('home.runs.label')}>
      {runs.map((run) => (
        <PluginRun key={run.plugin} run={run} name={names.get(run.plugin) ?? run.plugin} />
      ))}
    </section>
  );
}

interface PluginRunProps {
  run: Run;
  /** The name of the run's plugin, or its id while its files do not pass the check or once it is removed. */
  name: string;
}

function PluginRun({ run, name }: PluginRunProps) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const { status } = run;

  async function command(channel: 'runs:cancel' | 'runs:dismiss') {
    setError(null);

    try {
      await client.invoke(channel, { id: run.plugin });
    } catch (cause) {
      setError(failureMessage(cause));
    }
  }

  return (
    <article className={classes.run} aria-label={name}>
      <div className={classes.body}>
        <Heading tag="h3" size="2xs">
          {name}
        </Heading>
        <Text size="xs" color="secondary" className={classes.url} title={run.url}>
          {run.url}
        </Text>
        {status.kind === 'running' && (
          <progress
            className={classes.progress}
            max={1}
            value={status.progress ?? undefined}
            aria-label={t('home.runs.running', { name })}
          />
        )}
        {status.kind === 'finished' && (
          <Text size="s" color="success">
            {t('home.runs.finished')}
          </Text>
        )}
        {status.kind === 'cancelled' && (
          <Text size="s" color="secondary">
            {t('home.runs.cancelled')}
          </Text>
        )}
        {status.kind === 'failed' && (
          <Text size="s" color="danger" className={classes.error}>
            {t('home.runs.failed', { error: `${status.error.name}: ${status.error.message}` })}
          </Text>
        )}
        {status.kind === 'stopped' && (
          <Text size="s" color="warning">
            {t(STOPPED[status.reason])}
          </Text>
        )}
        {error !== null && (
          <Text size="s" color="danger">
            {t('home.plugins.failed', { message: error })}
          </Text>
        )}
      </div>
      {status.kind === 'running' ? (
        <Button
          size="s"
          variant="outlined"
          color="secondary"
          disabled={status.cancelling}
          aria-label={t('home.runs.cancelLabel', { name })}
          onClick={() => void command('runs:cancel')}>
          {status.cancelling ? t('home.runs.cancelling') : t('home.runs.cancel')}
        </Button>
      ) : (
        <Button
          size="s"
          variant="ghost"
          color="secondary"
          aria-label={t('home.runs.closeLabel', { name })}
          onClick={() => void command('runs:dismiss')}>
          {t('home.runs.close')}
        </Button>
      )}
    </article>
  );
}
