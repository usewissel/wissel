import { useId, useState } from 'react';
import { Button, Heading, Modal, Switch, Tag, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { pluginIconUrl } from '../../../../../shared/ipc/media';
import type { InstalledPlugin } from '../../../../../shared/ipc/plugins';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';
import { Incompatibility } from '../incompatibility';
import type { ShownOutcome } from '../install-review';
import { ProblemList } from '../problem-list';

import classes from './plugin-card.module.css';

interface PluginCardProps {
  plugin: InstalledPlugin;
  /** The link in the field, which the card offers to open with its plugin, or `null` with none. */
  url: string | null;
  /** Shows the plugin held for review again when it asks for access the user has not granted. */
  onReview: (outcome: ShownOutcome) => void;
  /** Opens the settings form of the plugin `id`. */
  onSettings: (id: string) => void;
}

/**
 * An installed plugin: its icon, name, description and version while its files pass the check, its id otherwise; its
 * state, running included; the answers the user asked its picker to remember, each of which can be forgotten; and the
 * actions on it: opening the link in the field with it while it is switched on and ready, switching it on or off,
 * opening its settings while its files pass the check and declare some, opening its DevTools while it is loaded from a
 * folder, switched on and ready, reviewing the access it asks for, removing it.
 */
export function PluginCard({ plugin, url, onReview, onSettings }: PluginCardProps) {
  const { t } = useTranslation();
  const appVersion = useHostStore((state) => state.app.version);
  const running = useHostStore((state) =>
    state.runs.some((run) => run.plugin === plugin.id && run.status.kind === 'running')
  );
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { id, source, details, status } = plugin;
  const name = details?.name ?? id;

  async function run(command: () => Promise<unknown>) {
    setError(null);

    try {
      await command();
    } catch (cause) {
      setError(failureMessage(cause));
    }
  }

  async function reviewAccess() {
    const outcome = await client.invoke('plugins:review', { id });

    if (outcome.kind !== 'cancelled') {
      onReview(outcome);
    }
  }

  return (
    <article className={classes.card} aria-label={name}>
      {details ? (
        <img className={classes.icon} src={pluginIconUrl(id, plugin.revision)} alt="" />
      ) : (
        <div className={classes.icon} />
      )}
      <div className={classes.body}>
        <div className={classes.title}>
          <Heading tag="h3" size="2xs">
            {name}
          </Heading>
          {details && (
            <Text size="xs" color="secondary">
              {details.version}
            </Text>
          )}
          {source.kind === 'folder' && (
            <Tag variant="outlined" color="secondary" label={t('home.plugins.card.fromFolder')} />
          )}
          {running && <Tag variant="outlined" color="accent" label={t('home.plugins.card.running')} />}
        </div>
        {details && (
          <Text size="s" color="secondary">
            {details.description}
          </Text>
        )}
        {source.kind === 'folder' && (
          <Text size="xs" color="secondary" className={classes.path}>
            {source.path}
          </Text>
        )}
        <RememberedChoices
          id={id}
          name={name}
          onForget={(rememberAs) => void run(() => client.invoke('pickers:forget', { id, rememberAs }))}
        />
        {status.kind === 'needs-consent' && (
          <div className={classes.consent}>
            <Text size="s" color="warning">
              {t('home.plugins.card.needsConsent')}
            </Text>
            <Button size="s" variant="outlined" onClick={() => void run(reviewAccess)}>
              {t('home.plugins.card.reviewAccess')}
            </Button>
          </div>
        )}
        {status.kind === 'incompatible' && <Incompatibility apiVersion={status.apiVersion} appVersion={appVersion} />}
        {status.kind === 'invalid' && (
          <details className={classes.problems}>
            <summary>
              <Text tag="span" size="s" color="danger">
                {t('home.plugins.card.invalid')}
              </Text>
            </summary>
            <ProblemList problems={status.problems} />
          </details>
        )}
        {error !== null && (
          <Text size="s" color="danger">
            {t('home.plugins.failed', { message: error })}
          </Text>
        )}
      </div>
      <div className={classes.actions}>
        {url !== null && plugin.enabled && status.kind === 'ready' && (
          <Button
            size="s"
            disabled={running}
            aria-label={t('home.plugins.card.openLabel', { name })}
            onClick={() => void run(() => client.invoke('runs:start', { id, url }))}>
            {t('home.plugins.card.open')}
          </Button>
        )}
        <Switch
          checked={plugin.enabled}
          aria-label={t('home.plugins.card.enabled', { name })}
          onChange={(event) => {
            const enabled = event.target.checked;

            void run(() => client.invoke('plugins:set-enabled', { id, enabled }));
          }}
        />
        {plugin.hasSettings && (
          <Button
            size="s"
            variant="ghost"
            color="secondary"
            aria-label={t('home.plugins.card.settingsLabel', { name })}
            onClick={() => onSettings(id)}>
            {t('home.plugins.card.settings')}
          </Button>
        )}
        <DevToolsButton
          plugin={plugin}
          name={name}
          onOpen={() => void run(() => client.invoke('runs:devtools', { id }))}
        />
        <Button size="s" variant="ghost" color="danger" onClick={() => setRemoving(true)}>
          {t('home.plugins.card.remove')}
        </Button>
      </div>
      {removing && (
        <Removal
          plugin={plugin}
          name={name}
          onClose={() => setRemoving(false)}
          onRemove={() => run(() => client.invoke('plugins:remove', { id }))}
        />
      )}
    </article>
  );
}

interface DevToolsButtonProps {
  plugin: InstalledPlugin;
  name: string;
  onOpen: () => void;
}

/** The button that opens the DevTools of a plugin loaded from a folder, while the plugin is switched on and ready. */
function DevToolsButton({ plugin, name, onOpen }: DevToolsButtonProps) {
  const { t } = useTranslation();

  if (plugin.source.kind !== 'folder' || !plugin.enabled || plugin.status.kind !== 'ready') {
    return null;
  }

  return (
    <Button
      size="s"
      variant="ghost"
      color="secondary"
      aria-label={t('home.plugins.card.devToolsLabel', { name })}
      onClick={onOpen}>
      {t('home.plugins.card.devTools')}
    </Button>
  );
}

interface RememberedChoicesProps {
  id: string;
  name: string;
  /** Forgets the answer remembered under the question `rememberAs`. */
  onForget: (rememberAs: string) => void;
}

/** The answers the user asked the picker to remember for the plugin `id`, each of which can be forgotten. */
function RememberedChoices({ id, name, onForget }: RememberedChoicesProps) {
  const { t } = useTranslation();
  const remembered = useHostStore((state) => state.remembered);
  const choices = remembered.filter((choice) => choice.plugin === id);

  if (choices.length === 0) {
    return null;
  }

  return (
    <ul className={classes.remembered} aria-label={t('home.plugins.card.remembered', { name })}>
      {choices.map(({ rememberAs, label }) => (
        <li key={rememberAs} className={classes.choice}>
          <Text tag="span" size="s" color="secondary" dir="auto">
            {t('home.plugins.card.rememberedChoice', { label })}
          </Text>
          <Button
            size="s"
            variant="ghost"
            color="secondary"
            aria-label={t('home.plugins.card.forgetLabel', { label })}
            onClick={() => onForget(rememberAs)}>
            {t('home.plugins.card.forget')}
          </Button>
        </li>
      ))}
    </ul>
  );
}

interface RemovalProps {
  plugin: InstalledPlugin;
  name: string;
  onClose: () => void;
  onRemove: () => Promise<void>;
}

/** A dialog that asks the user to confirm removing a plugin, telling what happens to its files. */
function Removal({ plugin, name, onClose, onRemove }: RemovalProps) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <Modal className={classes.dialog} size="s" aria-labelledby={headingId} onClose={onClose}>
      <Heading id={headingId} tag="h2" size="s">
        {t('home.plugins.removal.title', { name })}
      </Heading>
      <Text size="s">
        {plugin.source.kind === 'archive' ? t('home.plugins.removal.archive') : t('home.plugins.removal.folder')}
      </Text>
      <footer className={classes.footer}>
        <Button variant="ghost" color="secondary" onClick={onClose}>
          {t('home.plugins.removal.cancel')}
        </Button>
        <Button
          color="danger"
          onClick={() => {
            onClose();
            void onRemove();
          }}>
          {t('home.plugins.removal.confirm')}
        </Button>
      </footer>
    </Modal>
  );
}
