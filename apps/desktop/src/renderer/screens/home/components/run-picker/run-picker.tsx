import { useId, useState } from 'react';
import { Button, Heading, Switch, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { pickerThumbnailUrl } from '../../../../../shared/ipc/media';
import type { OpenPicker } from '../../../../../shared/ipc/pickers';
import { client, failureMessage } from '../../../../ipc/client';

import classes from './run-picker.module.css';

/** The decimal units of a size, smallest first. */
const SIZE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;

interface RunPickerProps {
  picker: OpenPicker;
  /** The name of the plugin that asks. */
  name: string;
}

/**
 * A picker a plugin opened in its run: its title and options, each with its thumbnail, details and size, a switch to
 * have the host remember the answer when the plugin names a question, and a button that closes it without choosing.
 * Choosing an option answers at once. What the plugin wrote is shown with its own direction, so that it cannot turn
 * the text around it.
 */
export function RunPicker({ picker, name }: RunPickerProps) {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const rememberId = useId();
  const [remember, setRemember] = useState(picker.remembered);
  const [answering, setAnswering] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const thumbnails = picker.options.some((option) => option.thumbnail);

  async function answer(id: string | null) {
    setAnswering(true);
    setError(null);

    try {
      await client.invoke('pickers:answer', { token: picker.token, answer: id === null ? null : { id, remember } });
    } catch (cause) {
      setError(failureMessage(cause));
      setAnswering(false);
    }
  }

  return (
    <section className={classes.picker} aria-labelledby={headingId}>
      <header className={classes.header}>
        <Heading id={headingId} tag="h4" size="2xs" className={classes.title} dir="auto">
          {picker.title ?? t('home.runs.picker.title')}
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
      {picker.canRemember && (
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
      <ul className={classes.options}>
        {picker.options.map((option, index) => (
          <li key={option.id}>
            <button
              type="button"
              className={classes.option}
              disabled={answering}
              onClick={() => void answer(option.id)}>
              {thumbnails && (
                <span className={classes.thumbnail}>
                  {option.thumbnail && <Thumbnail url={pickerThumbnailUrl(picker.token, index)} />}
                </span>
              )}
              <span className={classes.text}>
                <Text tag="span" dir="auto">
                  {option.label}
                </Text>
                {option.details !== undefined && (
                  <Text tag="span" size="xs" color="secondary" dir="auto">
                    {option.details}
                  </Text>
                )}
              </span>
              {option.size !== undefined && (
                <Text tag="span" size="xs" color="secondary" className={classes.size}>
                  {formatSize(option.size, i18n.language)}
                </Text>
              )}
            </button>
          </li>
        ))}
      </ul>
      {error !== null && (
        <Text size="s" color="danger">
          {t('home.plugins.failed', { message: error })}
        </Text>
      )}
    </section>
  );
}

/** The thumbnail of an option, from the media host, left out if the host has none to give. */
function Thumbnail({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);

  return failed ? null : <img src={url} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

/** `bytes` in the largest decimal unit that keeps the number at 1 or above, as the system shows sizes: 1.5 GB. */
function formatSize(bytes: number, language: string): string {
  const power = Math.min(Math.floor(Math.log10(Math.max(bytes, 1)) / 3), SIZE_UNITS.length - 1);

  return new Intl.NumberFormat(language, {
    style: 'unit',
    unit: SIZE_UNITS[power],
    maximumFractionDigits: power === 0 ? 0 : 1,
  }).format(bytes / 1000 ** power);
}
