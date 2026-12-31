import { useId, useState } from 'react';
import { Button, Heading, Switch, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import type { CallArgs } from '../../../../../shared/ipc/contract';
import { pickerThumbnailUrl } from '../../../../../shared/ipc/media';
import type { OpenPicker } from '../../../../../shared/ipc/pickers';
import { client, failureMessage } from '../../../../ipc/client';

import { ManyChoice } from './many-choice';
import { OptionContent } from './option-content';
import classes from './run-picker.module.css';

interface RunPickerProps {
  picker: OpenPicker;
  /** The name of the plugin that asks. */
  name: string;
}

/**
 * A picker a plugin opened in its run: its title, a button that closes it without choosing, and its options, each
 * with its thumbnail, details and size. In a picker of one option, a switch has the host remember the answer when the
 * plugin names a question, and choosing an option answers at once; a picker of several answers with the options
 * checked, as `ManyChoice` lets the user check them. The title the plugin wrote is shown with its own direction, so
 * that it cannot turn the text around it.
 */
export function RunPicker({ picker, name }: RunPickerProps) {
  const { t } = useTranslation();
  const headingId = useId();
  const rememberId = useId();
  const [remember, setRemember] = useState(picker.kind === 'one' && picker.remembered);
  const [answering, setAnswering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thumbnails = picker.options.some((option) => option.thumbnail);

  async function answer(value: CallArgs<'pickers:answer'>['answer']) {
    setAnswering(true);
    setError(null);

    try {
      await client.invoke('pickers:answer', { token: picker.token, answer: value });
    } catch (cause) {
      setError(failureMessage(cause));
      setAnswering(false);
    }
  }

  return (
    <section className={classes.picker} aria-labelledby={headingId}>
      <header className={classes.header}>
        <Heading id={headingId} tag="h4" size="2xs" className={classes.title} dir="auto">
          {picker.title ?? t(picker.kind === 'one' ? 'home.runs.picker.title' : 'home.runs.picker.many.title')}
        </Heading>
        <Button
          size="s"
          variant="ghost"
          color="secondary"
          disabled={answering}
          aria-label={t('home.runs.picker.closeLabel', { name })}
          onClick={() => void answer(null)}>
          {t('home.runs.picker.close')}
        </Button>
      </header>
      {picker.kind === 'one' && picker.canRemember && (
        <div className={classes.remember}>
          <Switch
            id={rememberId}
            size="s"
            checked={remember}
            disabled={answering}
            onChange={(event) => setRemember(event.target.checked)}
          />
          <Text tag="label" size="s" htmlFor={rememberId}>
            {t('home.runs.picker.remember', { name })}
          </Text>
        </div>
      )}
      {picker.kind === 'one' ? (
        <ul className={classes.options}>
          {picker.options.map((option, index) => (
            <li key={option.id}>
              <button
                type="button"
                className={classes.option}
                disabled={answering}
                onClick={() => void answer({ id: option.id, remember })}>
                <OptionContent
                  option={option}
                  thumbnailUrl={pickerThumbnailUrl(picker.token, index)}
                  thumbnails={thumbnails}
                />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <ManyChoice picker={picker} answering={answering} onAnswer={(ids) => void answer({ ids })} />
      )}
      {error !== null && (
        <Text size="s" color="danger">
          {t('home.plugins.failed', { message: error })}
        </Text>
      )}
    </section>
  );
}
