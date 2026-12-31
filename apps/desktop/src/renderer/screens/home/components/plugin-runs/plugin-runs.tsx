import { useState } from 'react';
import { Button, Heading, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import type { OpenPicker } from '../../../../../shared/ipc/pickers';
import type { Run } from '../../../../../shared/ipc/runs';
import type { SignInRequest } from '../../../../../shared/ipc/signin';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';
import { RunPicker } from '../run-picker';
import { RunSignIn } from '../run-sign-in';

import classes from './plugin-runs.module.css';

const STOPPED = {
  changed: 'home.runs.stopped.changed',
  gone: 'home.runs.stopped.gone',
  'timed-out': 'home.runs.stopped.timedOut',
} as const;

/**
 * The last run of each plugin that has one, in the order they started: the plugin, the link it was handed, and where
 * its handling stands, with the plugin's first request that the user sign in, or else the first picker it keeps open,
 * while it runs, and the summary the plugin gave once it finished; a run that is going on can be cancelled, and one
 * that is over closed.
 */
export function PluginRuns() {
  const { t } = useTranslation();
  const runs = useHostStore((state) => state.runs);
  const plugins = useHostStore((state) => state.plugins);
  const pickers = useHostStore((state) => state.pickers);
  const signIns = useHostStore((state) => state.signIns);

  if (runs.length === 0) {
    return null;
  }

  const names = new Map(plugins.map((plugin) => [plugin.id, plugin.details?.name ?? plugin.id]));

  return (
    <section className={classes.runs} aria-label={t('home.runs.label')}>
      {runs.map((run) => (
        <PluginRun
          key={run.plugin}
          run={run}
          name={names.get(run.plugin) ?? run.plugin}
          picker={pickers.find((picker) => picker.plugin === run.plugin)}
          signIn={signIns.find((request) => request.plugin === run.plugin)}
        />
      ))}
    </section>
  );
}

interface PluginRunProps {
  run: Run;
  /** The name of the run's plugin, or its id while its files do not pass the check or once it is removed. */
  name: string;
  /** The first picker the run's plugin keeps open, if any. */
  picker?: OpenPicker;
  /** The first request of the run's plugin that the user sign in, if any. */
  signIn?: SignInRequest;
}

function PluginRun({ run, name, picker, signIn }: PluginRunProps) {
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
        {status.kind === 'running' && <RunRequest picker={picker} signIn={signIn} name={name} />}
        {status.kind === 'running' && !picker && !signIn && (
          <progress
            className={classes.progress}
            max={1}
            value={status.progress ?? undefined}
            aria-label={t('home.runs.running', { name })}
          />
        )}
        {status.kind === 'finished' &&
          (status.summary === undefined ? (
            <Text size="s" color="success">
              {t('home.runs.finished')}
            </Text>
          ) : (
            <Text size="s" color="success" className={classes.message} dir="auto">
              {status.summary}
            </Text>
          ))}
        {status.kind === 'cancelled' && (
          <Text size="s" color="secondary">
            {t('home.runs.cancelled')}
          </Text>
        )}
        {status.kind === 'failed' && <Failure error={status.error} />}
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

interface RunRequestProps {
  picker?: OpenPicker;
  signIn?: SignInRequest;
  name: string;
}

/** What a running plugin asks of the user first: to sign in, or else to choose in a picker. */
function RunRequest({ picker, signIn, name }: RunRequestProps) {
  if (signIn) {
    return <RunSignIn key={signIn.token} request={signIn} name={name} />;
  }

  return picker?.kind === 'one' ? <RunPicker key={picker.token} picker={picker} name={name} /> : null;
}

/** What the plugin of a failed run threw, its name and its message. */
type Thrown = Extract<Run['status'], { kind: 'failed' }>['error'];

/**
 * What the plugin of a run threw: a plain `Error` with a message as the plugin's own words to the user, the way a
 * plugin tells that a link offers nothing it can save; anything else, such as a `TypeError` or a `HostError`, as the
 * plugin failing, with the name of what it threw.
 */
function Failure({ error }: { error: Thrown }) {
  const { t } = useTranslation();

  if (error.name === 'Error' && error.message !== '') {
    return (
      <Text size="s" className={classes.message} dir="auto">
        {error.message}
      </Text>
    );
  }

  return (
    <Text size="s" color="danger" className={classes.message}>
      {t('home.runs.failed', { error: `${error.name}: ${error.message}` })}
    </Text>
  );
}
