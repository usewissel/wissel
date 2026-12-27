import { useEffect, useEffectEvent, useState } from 'react';

import type { SettingsField } from '../../../shared/ipc/settings';
import { client, failureMessage } from '../../ipc/client';

/** The settings form of a plugin as the interface shows it. */
export interface SettingsForm {
  /** The fields as last read, with the values saved since; `null` until the first answer comes. */
  fields: SettingsField[] | null;
  /** Why the last reading failed, if it did. */
  error: string | null;
  /** Reads the form again. */
  reload: () => void;
  /** Shows `value` as the value of the field `key`, as it was saved. */
  show: (key: string, value: SettingsField['value']) => void;
}

/**
 * The settings form of the plugin `id`, read again whenever its files are read again, as `revision` tells, and at each
 * `reload`. The fields shown stay until the answer of a new reading comes; an answer that a later reading has overtaken
 * is dropped. `onGone` is called once the main process answers that the plugin has no form to draw: it is removed, its
 * files no longer pass the check, or they no longer declare settings.
 */
export function useSettingsForm(id: string, revision: number | undefined, onGone: () => void): SettingsForm {
  const [fields, setFields] = useState<SettingsField[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const gone = useEffectEvent(onGone);

  useEffect(() => {
    let current = true;

    client.invoke('settings:form', { id }).then(
      (read) => {
        if (!current) {
          return;
        }

        if (read === null) {
          gone();
        } else {
          setFields(read);
          setError(null);
        }
      },
      (cause: unknown) => {
        if (current) {
          setError(failureMessage(cause));
        }
      }
    );

    return () => {
      current = false;
    };
  }, [id, revision, reads]);

  return {
    fields,
    error,
    reload: () => setReads((count) => count + 1),
    show: (key, value) =>
      setFields(
        (shown) => shown && shown.map((field) => (field.key === key ? ({ ...field, value } as SettingsField) : field))
      ),
  };
}
