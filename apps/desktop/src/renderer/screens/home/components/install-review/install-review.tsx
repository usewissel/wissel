import { useId, useState } from 'react';
import { Button, Heading, Modal, Switch, Tag, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { reviewIconUrl } from '../../../../../shared/ipc/media';
import type { Refusal, Review, ReviewOutcome } from '../../../../../shared/ipc/plugins';
import { client, failureMessage } from '../../../../ipc/client';
import { Incompatibility } from '../incompatibility';
import { ProblemList } from '../problem-list';

import classes from './install-review.module.css';

/** What came of a plugin the user chose, unless they cancelled the choice: the plugin held for review, or a refusal. */
export type ShownOutcome = Exclude<ReviewOutcome, { kind: 'cancelled' }>;

interface InstallReviewProps {
  outcome: ShownOutcome;
  onClose: () => void;
}

/** A dialog with a plugin the user chose: what it is and may reach, to agree to install it, or why it is refused. */
export function InstallReview({ outcome, onClose }: InstallReviewProps) {
  return outcome.kind === 'review' ? (
    <PluginReview review={outcome.review} onClose={onClose} />
  ) : (
    <PluginRefusal refusal={outcome.refusal} onClose={onClose} />
  );
}

function PluginReview({ review, onClose }: { review: Review; onClose: () => void }) {
  const { t } = useTranslation();
  const headingId = useId();
  const [installing, setInstalling] = useState(false);
  const [signOutFirst, setSignOutFirst] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { details, source, replaces, permissions } = review;
  const sites = permissions.sites.map((site) =>
    site.value === '*' ? { ...site, value: t('home.plugins.review.everySite') } : site
  );

  async function install() {
    setInstalling(true);
    setError(null);

    try {
      if (review.signedIn && signOutFirst) {
        await client.invoke('sign-in:sign-out', { id: review.id });
      }

      await client.invoke('plugins:install', { token: review.token });
      onClose();
    } catch (cause) {
      setError(failureMessage(cause));
      setInstalling(false);
    }
  }

  function cancel() {
    void client.invoke('plugins:dismiss', { token: review.token });
    onClose();
  }

  return (
    <Modal className={classes.dialog} aria-labelledby={headingId} onClose={installing ? undefined : cancel}>
      <header className={classes.header}>
        <img className={classes.icon} src={reviewIconUrl(review.token)} alt="" />
        <div>
          <Heading id={headingId} tag="h2" size="s">
            {t('home.plugins.review.title', { name: details.name })}
          </Heading>
          <Text size="s" color="secondary">
            {t('home.plugins.review.identity', { id: review.id, version: details.version })}
          </Text>
        </div>
      </header>
      <Text>{details.description}</Text>
      <Text size="s" color="secondary">
        {source.kind === 'archive'
          ? t('home.plugins.review.fromArchive', { file: source.file })
          : t('home.plugins.review.fromFolder', { path: source.path })}
      </Text>
      {replaces && (
        <Text size="s">
          {t(replaces.source === 'archive' ? 'home.plugins.review.replaces' : 'home.plugins.review.replacesFolder', {
            version: replaces.version,
          })}
        </Text>
      )}
      {replaces?.older && (
        <Text size="s" color="warning">
          {t('home.plugins.review.older')}
        </Text>
      )}
      {review.signedIn && <SignInWarning checked={signOutFirst} disabled={installing} onChange={setSignOutFirst} />}
      {(sites.length > 0 || permissions.localSites.length === 0) && (
        <Permissions
          title={t('home.plugins.review.sites')}
          permissions={sites}
          empty={t('home.plugins.review.noSites')}
        />
      )}
      {permissions.localSites.length > 0 && (
        <Permissions
          title={t('home.plugins.review.localSites')}
          warning={t('home.plugins.review.localWarning')}
          permissions={permissions.localSites}
        />
      )}
      {permissions.signIn.length > 0 && (
        <Permissions title={t('home.plugins.review.signIn')} permissions={permissions.signIn} />
      )}
      {permissions.tools.length > 0 && (
        <Permissions title={t('home.plugins.review.tools')} permissions={permissions.tools} />
      )}
      {error !== null && (
        <Text size="s" color="danger">
          {t('home.plugins.failed', { message: error })}
        </Text>
      )}
      <footer className={classes.footer}>
        <Button variant="ghost" color="secondary" disabled={installing} onClick={cancel}>
          {t('home.plugins.review.cancel')}
        </Button>
        <Button loading={installing} onClick={() => void install()}>
          {t('home.plugins.review.install')}
        </Button>
      </footer>
    </Modal>
  );
}

interface SignInWarningProps {
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}

/**
 * The warning of a review whose plugin takes over the sign-ins of the installed one, which may be signed in to sites,
 * with a switch, on at first, to sign the installed plugin out before installing.
 */
function SignInWarning({ checked, disabled, onChange }: SignInWarningProps) {
  const { t } = useTranslation();
  const switchId = useId();

  return (
    <div className={classes.signIn}>
      <Text size="s" color="warning">
        {t('home.plugins.review.signedIn')}
      </Text>
      <div className={classes.signOut}>
        <Switch
          id={switchId}
          size="s"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <Text tag="label" size="s" htmlFor={switchId}>
          {t('home.plugins.review.signOutFirst')}
        </Text>
      </div>
    </div>
  );
}

interface PermissionsProps {
  title: string;
  permissions: Review['permissions']['sites'];
  /** What to tell when the plugin asks for none. */
  empty?: string;
  /** What to warn the user of about these permissions. */
  warning?: string;
}

function Permissions({ title, permissions, empty, warning }: PermissionsProps) {
  const { t } = useTranslation();

  return (
    <section className={classes.permissions}>
      <Heading tag="h3" size="2xs">
        {title}
      </Heading>
      {warning !== undefined && (
        <Text size="s" color="warning">
          {warning}
        </Text>
      )}
      {permissions.length === 0 ? (
        <Text size="s" color="secondary">
          {empty}
        </Text>
      ) : (
        <ul className={classes.list}>
          {permissions.map(({ value, added }) => (
            <li key={value} className={classes.permission}>
              <Text tag="span" size="s">
                {value}
              </Text>
              {added && <Tag variant="outlined" color="warning" label={t('home.plugins.review.new')} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PluginRefusal({ refusal, onClose }: { refusal: Refusal; onClose: () => void }) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <Modal className={classes.dialog} aria-labelledby={headingId} onClose={onClose}>
      <Heading id={headingId} tag="h2" size="s">
        {t('home.plugins.review.refused')}
      </Heading>
      {refusal.kind === 'incompatible' ? (
        <Incompatibility apiVersion={refusal.apiVersion} appVersion={refusal.appVersion} />
      ) : (
        <>
          <Text size="s">{t('home.plugins.review.invalid')}</Text>
          <ProblemList problems={refusal.problems} />
        </>
      )}
      <footer className={classes.footer}>
        <Button onClick={onClose}>{t('home.plugins.review.close')}</Button>
      </footer>
    </Modal>
  );
}
