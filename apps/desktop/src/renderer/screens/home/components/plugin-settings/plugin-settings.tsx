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
 * presses Enter or closes the form. A value the setting does not take is told at its field and not saved, and closing
 * the form waits for the texts being edited to be saved: one not saved keeps the form open, telling so, and closing it
 * again with the same texts leaves them unsaved. The form is read again whenever the plugin's files are, and closes
 * once the plugin has no form to draw.
 */
export function PluginSettings({ id, onClose }: PluginSettingsProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const plugin = useHostStore((state) => state.plugins.find((installed) => installed.id === id));
  const form = useSettingsForm(id, plugin?.revision, onClose);
  const [drafts, setDrafts] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  /** The texts being edited that the last closing of the form did not get saved, by field. */
  const [unsaved, setUnsaved] = useState<ReadonlyMap<string, string> | null>(null);
  const name = plugin?.details?.name ?? id;
  const stopped = unsaved !== null && sameDrafts(unsaved, drafts);

  /** Lets go of the text being edited in the field `key`, saved or with nothing left to save it for. */
  function settle(key: string) {
    setDrafts((shown) => withoutDraft(shown, key));
    setInvalid((shown) => withoutKey(shown, key));
  }

  /**
   * Saves `value` for the field `key`, and tells at the field when its setting does not take it. Resolves with whether
   * the value is saved, or has no setting left to save it for.
   */
  async function save(key: string, value: SettingsField['value']): Promise<boolean> {
    setError(null);

    try {
      const outcome = await client.invoke('settings:set', { id, key, value });

      if (outcome === 'saved') {
        form.show(key, value);
        settle(key);

        return true;
      }

      form.reload();

      if (outcome === 'invalid') {
        setInvalid((shown) => new Set(shown).add(key));

        return false;
      }

      settle(key);

      return true;
    } catch (cause) {
      setError(failureMessage(cause));

      return false;
    }
  }

  /**
   * Saves the text being edited in the field `key`, unless it is the value saved; a number field whose text holds no
   * finite number is told invalid without asking the main process. Resolves with whether the text is saved, is the
   * value saved already, or has no field left to save it for.
   */
  async function commit(key: string): Promise<boolean> {
    const field = form.fields?.find((candidate) => candidate.key === key);
    const draft = drafts.get(key);

    if (draft === undefined) {
      return true;
    }

    if (field === undefined) {
      settle(key);

      return true;
    }

    const value = field.type === 'number' ? numberOf(draft) : draft;

    if (typeof value === 'number' && !Number.isFinite(value)) {
      setInvalid((shown) => new Set(shown).add(key));

      return false;
    }

    if (value === field.value) {
      settle(key);

      return true;
    }

    return await save(key, value);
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

  /**
   * Closes the form once every text being edited is saved. A text not saved keeps it open, unless the last closing
   * stopped on the same texts, which closing again leaves unsaved.
   */
  async function close() {
    if (stopped) {
      onClose();

      return;
    }

    const keys = [...drafts.keys()];
    const saved = await Promise.all(keys.map((key) => commit(key)));

    if (saved.every(Boolean)) {
      onClose();
    } else {
      setUnsaved(new Map(keys.flatMap((key, index) => (saved[index] ? [] : [[key, drafts.get(key) ?? '']]))));
    }
  }

  const shownError = error ?? form.error;

  return (
    <Modal className={classes.dialog} aria-labelledby={headingId} onClose={() => void close()}>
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
      {stopped && (
        <Text size="s" color="warning">
          {t('home.plugins.settings.notSaved')}
        </Text>
      )}
      {shownError !== null && (
        <Text size="s" color="danger">
          {t('home.plugins.failed', { message: shownError })}
        </Text>
      )}
      <footer className={classes.footer}>
        <Button variant="ghost" color="secondary" onClick={() => void reset()}>
          {t('home.plugins.settings.reset')}
        </Button>
        <Button onClick={() => void close()}>{t('home.plugins.settings.done')}</Button>
      </footer>
    </Modal>
  );
}

/** The number the text of a number field holds, or `NaN` if it holds none. */
function numberOf(text: string): number {
  return text.trim() === '' ? NaN : Number(text);
}

/** Whether `a` and `b` hold the same texts for the same fields. */
function sameDrafts(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): boolean {
  return a.size === b.size && [...a].every(([key, text]) => b.get(key) === text);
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
