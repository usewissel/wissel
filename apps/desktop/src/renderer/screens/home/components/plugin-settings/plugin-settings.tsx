import { useId, useState } from 'react';
import { Button, Heading, Modal, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { pluginIconUrl } from '../../../../../shared/ipc/media';
import type { SettingsField } from '../../../../../shared/ipc/settings';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';
import { useSettingsForm } from '../../use-settings-form';

import { SettingField } from './setting-field';
import classes from './plugin-settings.module.css';

interface PluginSettingsProps {
  /** The id of the plugin whose settings the form shows. */
  id: string;
  onClose: () => void;
}

/**
 * A dialog with the settings form of a plugin, drawn from its manifest and its locale files, which saves each value as
 * the user gives it: a toggle or a choice as it changes, a text or a number as its field loses the focus, the user
 * presses Enter or closes the form. A value the setting does not take is told at its field and not saved. The form is
 * read again whenever the plugin's files are, and closes once the plugin has no form to draw.
 */
export function PluginSettings({ id, onClose }: PluginSettingsProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const plugin = useHostStore((state) => state.plugins.find((installed) => installed.id === id));
  const form = useSettingsForm(id, plugin?.revision, onClose);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const name = plugin?.details?.name ?? id;

  /** Saves `value` for the field `key`, and tells at the field when its setting does not take it. */
  async function save(key: string, value: SettingsField['value']) {
    setError(null);

    try {
      const outcome = await client.invoke('settings:set', { id, key, value });

      if (outcome === 'saved') {
        form.show(key, value);
        setDrafts((shown) => withoutDraft(shown, key));
        setInvalid((shown) => withoutKey(shown, key));
      } else {
        if (outcome === 'invalid') {
          setInvalid((shown) => new Set(shown).add(key));
        }

        form.reload();
      }
    } catch (cause) {
      setError(failureMessage(cause));
    }
  }

  /**
   * Saves the text being edited in the field `key`, unless it is the value saved; a number field whose text holds no
   * finite number is told invalid without asking the main process.
   */
  async function commit(key: string) {
    const field = form.fields?.find((candidate) => candidate.key === key);
    const draft = drafts.get(key);

    if (field === undefined || draft === undefined) {
      return;
    }

    const value = field.type === 'number' ? numberOf(draft) : draft;

    if (typeof value === 'number' && !Number.isFinite(value)) {
      setInvalid((shown) => new Set(shown).add(key));
    } else if (value === field.value) {
      setDrafts((shown) => withoutDraft(shown, key));
      setInvalid((shown) => withoutKey(shown, key));
    } else {
      await save(key, value);
    }
  }

  async function reset() {
    setError(null);

    try {
      await client.invoke('settings:reset', { id });
      setDrafts(new Map());
      setInvalid(new Set());
      form.reload();
    } catch (cause) {
      setError(failureMessage(cause));
    }
  }

  function close() {
    for (const key of drafts.keys()) {
      void commit(key);
    }

    onClose();
  }

  const shownError = error ?? form.error;

  return (
    <Modal className={classes.dialog} aria-labelledby={headingId} onClose={close}>
      <header className={classes.header}>
        {plugin?.details ? (
          <img className={classes.icon} src={pluginIconUrl(id, plugin.revision)} alt="" />
        ) : (
          <div className={classes.icon} />
        )}
        <Heading id={headingId} tag="h2" size="s">
          {t('home.plugins.settings.title', { name })}
        </Heading>
      </header>
      {form.fields?.map((field) => (
        <SettingField
          key={field.key}
          field={field}
          draft={drafts.get(field.key)}
          invalid={invalid.has(field.key)}
          onEdit={(text) => {
            setDrafts((shown) => new Map(shown).set(field.key, text));
            setInvalid((shown) => withoutKey(shown, field.key));
          }}
          onCommit={() => void commit(field.key)}
          onSave={(value) => {
            form.show(field.key, value);
            void save(field.key, value);
          }}
        />
      ))}
      {shownError !== null && (
        <Text size="s" color="danger">
          {t('home.plugins.failed', { message: shownError })}
        </Text>
      )}
      <footer className={classes.footer}>
        <Button variant="ghost" color="secondary" onClick={() => void reset()}>
          {t('home.plugins.settings.reset')}
        </Button>
        <Button onClick={close}>{t('home.plugins.settings.done')}</Button>
      </footer>
    </Modal>
  );
}

/** The number the text of a number field holds, or `NaN` if it holds none. */
function numberOf(text: string): number {
  return text.trim() === '' ? NaN : Number(text);
}

function withoutDraft(drafts: ReadonlyMap<string, string>, key: string): ReadonlyMap<string, string> {
  const copy = new Map(drafts);

  copy.delete(key);

  return copy;
}

function withoutKey(keys: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const copy = new Set(keys);

  copy.delete(key);

  return copy;
}
