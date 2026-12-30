import { useState } from 'react';
import { Button, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import type { CallResult } from '../../../../../shared/ipc/contract';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';

import classes from './panel-bar.module.css';

interface PanelBarProps {
  /** Whether the panel is open. */
  open: boolean;
  /** The id of what the panel shows below the bar while it is open. */
  contentId: string;
  /** Opens the panel while it is closed, and closes it while it is open. */
  onToggle: () => void;
}

/**
 * The bar of the downloads panel, shown whether the panel is open or not: how many items the queue holds, how many of
 * them are downloading and how many of the history may be retried all at once, which opens and closes the panel; and,
 * while there are such items, the button that retries every one of them, with what it queued until the queue is empty
 * again.
 */
export function PanelBar({ open, contentId, onToggle }: PanelBarProps) {
  const { t } = useTranslation();
  const queued = useHostStore((state) => state.queue.count);
  const downloading = useHostStore((state) => state.transfers.length);
  const retryable = useHostStore((state) => state.history.retryable);
  const [retried, setRetried] = useState<CallResult<'downloads:retry-all'> | null>(null);
  const [queueEmpty, setQueueEmpty] = useState(queued === 0);
  const [failure, setFailure] = useState<string | null>(null);
  const counts = [
    queued > 0 ? t('downloads.panel.queued', { count: queued }) : t('downloads.panel.idle'),
    ...(downloading > 0 ? [t('downloads.panel.downloading', { count: downloading })] : []),
    ...(retryable > 0 ? [t('downloads.panel.retryable', { count: retryable })] : []),
  ];

  if (queueEmpty !== (queued === 0)) {
    setQueueEmpty(queued === 0);

    if (queued === 0) {
      setRetried(null);
    }
  }

  async function retryAll() {
    setRetried(null);
    setFailure(null);

    try {
      setRetried(await client.invoke('downloads:retry-all', undefined));
    } catch (cause) {
      setFailure(failureMessage(cause));
    }
  }

  return (
    <div className={classes.bar}>
      <button
        type="button"
        className={classes.toggle}
        aria-expanded={open}
        aria-controls={contentId}
        data-open={open}
        onClick={onToggle}>
        <span className={classes.title}>{t('downloads.panel.title')}</span>
        <span className={classes.counts}>{counts.join(' · ')}</span>
      </button>
      {retried !== null && (
        <Text size="s" color={retried.left > 0 ? 'warning' : 'secondary'}>
          {retried.left > 0 ? t('downloads.panel.retriedLeft', retried) : t('downloads.panel.retried', retried)}
        </Text>
      )}
      {failure !== null && (
        <Text size="s" color="danger">
          {t('downloads.failed', { message: failure })}
        </Text>
      )}
      {retryable > 0 && (
        <Button
          size="s"
          variant="outlined"
          color="secondary"
          aria-label={t('downloads.panel.retryAllLabel', { count: retryable })}
          onClick={() => void retryAll()}>
          {t('downloads.panel.retryAll', { count: retryable })}
        </Button>
      )}
    </div>
  );
}
