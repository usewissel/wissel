import { useId, useState } from 'react';
import { Button, Heading, Text } from '@urapps/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import type { CallResult } from '../../../../../shared/ipc/contract';
import { DOWNLOADS_PAGE } from '../../../../../shared/ipc/downloads';
import type { HistoryItem } from '../../../../../shared/ipc/downloads';
import { downloadThumbnailUrl } from '../../../../../shared/ipc/media';
import { formatSize } from '../../../../components';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';
import { itemTitle, pluginName, pluginRunnable } from '../../items';
import { useListPages } from '../../use-list-pages';
import { DownloadRow } from '../download-row';

import classes from './download-history.module.css';

type Failure = Extract<HistoryItem['ending'], { kind: 'failed' }>['failure'];

/** The words of each reason the playlist of an HLS stream is not one Wissel downloads. */
const PLAYLIST_PROBLEMS = {
  master: 'downloads.history.failed.playlist.master',
  live: 'downloads.history.failed.playlist.live',
  encrypted: 'downloads.history.failed.playlist.encrypted',
  invalid: 'downloads.history.failed.playlist.invalid',
  'too-large': 'downloads.history.failed.playlist.tooLarge',
} as const satisfies Record<Extract<Failure, { kind: 'playlist' }>['reason'], string>;

/** Asks the main process for the page `page` of the history. */
const askHistoryPage = (page: number) => client.invoke('downloads:history', { page });

/** The system's codes for a file that may not be written, and for a disk with no space left. */
const NO_ACCESS = new Set(['EPERM', 'EACCES']);
const NO_SPACE = 'ENOSPC';

/**
 * The history of downloads, the last to end first, a page at a time: how each item ended, with the saved file of one
 * that finished to show in Finder, and the others to retry while their plugin may run. Tells that nothing has been
 * downloaded while the history and the queue are both empty, and why the history could not be had, above what is
 * shown of it.
 */
export function DownloadHistory() {
  const { t } = useTranslation();
  const headingId = useId();
  const { count, retryable, changes } = useHostStore((state) => state.history);
  const plugins = useHostStore((state) => state.plugins);
  const queued = useHostStore((state) => state.queue.count);
  const [pages, setPages] = useState(1);
  const [retried, setRetried] = useState<CallResult<'downloads:retry-all'> | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const shown = Math.min(count, pages * DOWNLOADS_PAGE);
  const { rows, error } = useListPages(askHistoryPage, changes, 0, shown);

  async function retryAll() {
    setRetried(null);
    setFailure(null);

    try {
      setRetried(await client.invoke('downloads:retry-all', undefined));
    } catch (cause) {
      setFailure(failureMessage(cause));
    }
  }

  if (count === 0) {
    return queued === 0 ? <Text color="secondary">{t('downloads.empty')}</Text> : null;
  }

  return (
    <section className={classes.history} aria-labelledby={headingId}>
      <header className={classes.header}>
        <Heading id={headingId} tag="h2" size="xs">
          {t('downloads.history.label')}
        </Heading>
        {retryable > 0 && (
          <Button
            size="s"
            variant="outlined"
            color="secondary"
            aria-label={t('downloads.history.retryAllLabel', { count: retryable })}
            onClick={() => void retryAll()}>
            {t('downloads.history.retryAll', { count: retryable })}
          </Button>
        )}
      </header>
      {retried !== null && (
        <Text size="s" color={retried.left > 0 ? 'warning' : 'secondary'}>
          {retried.left > 0 ? t('downloads.history.retriedLeft', retried) : t('downloads.history.retried', retried)}
        </Text>
      )}
      {error !== null && (
        <Text size="s" color="danger">
          {t('downloads.failed', { message: error })}
        </Text>
      )}
      {failure !== null && (
        <Text size="s" color="danger">
          {t('downloads.failed', { message: failure })}
        </Text>
      )}
      <ul className={classes.items}>
        {rows.map(
          (item) =>
            item && (
              <HistoryRow
                key={item.id}
                item={item}
                plugin={pluginName(plugins, item.plugin)}
                runnable={pluginRunnable(plugins, item.plugin)}
              />
            )
        )}
      </ul>
      {shown < count && (
        <Button
          size="s"
          variant="ghost"
          color="secondary"
          className={classes.more}
          onClick={() => setPages((previous) => previous + 1)}>
          {t('downloads.history.more')}
        </Button>
      )}
    </section>
  );
}

interface HistoryRowProps {
  item: HistoryItem;
  /** The name of the item's plugin. */
  plugin: string;
  /** Whether the item's plugin may run now, which a retry needs. */
  runnable: boolean;
}

/** A word about a command the user gave on an item, as it turned out. */
interface Notice {
  text: string;
  color: 'warning' | 'danger';
}

function HistoryRow({ item, plugin, runnable }: HistoryRowProps) {
  const { t } = useTranslation();
  const [notice, setNotice] = useState<Notice | null>(null);
  const title = itemTitle(item);
  const { ending } = item;

  async function reveal() {
    setNotice(null);

    try {
      if ((await client.invoke('downloads:reveal', { id: item.id })) === 'missing') {
        setNotice({ text: t('downloads.history.missing'), color: 'warning' });
      }
    } catch (cause) {
      setNotice({ text: t('downloads.failed', { message: failureMessage(cause) }), color: 'danger' });
    }
  }

  async function retry() {
    setNotice(null);

    try {
      const outcome = await client.invoke('downloads:retry', { id: item.id });

      if (outcome === 'unavailable') {
        setNotice({ text: t('downloads.history.unavailable', { name: plugin }), color: 'warning' });
      }

      if (outcome === 'full') {
        setNotice({ text: t('downloads.history.full', { name: plugin }), color: 'warning' });
      }
    } catch (cause) {
      setNotice({ text: t('downloads.failed', { message: failureMessage(cause) }), color: 'danger' });
    }
  }

  return (
    <DownloadRow
      title={title}
      plugin={plugin}
      thumbnail={item.thumbnail ? downloadThumbnailUrl(item.id) : undefined}
      actions={
        ending.kind === 'finished' ? (
          <Button
            size="s"
            variant="outlined"
            color="secondary"
            aria-label={t('downloads.history.revealLabel', { title })}
            onClick={() => void reveal()}>
            {t('downloads.history.reveal')}
          </Button>
        ) : (
          <Button
            size="s"
            variant="outlined"
            color="secondary"
            disabled={!runnable}
            aria-label={t('downloads.history.retryLabel', { title })}
            onClick={() => void retry()}>
            {t('downloads.history.retry')}
          </Button>
        )
      }>
      <Ending ending={ending} plugin={plugin} />
      {notice !== null && (
        <Text size="s" color={notice.color}>
          {notice.text}
        </Text>
      )}
    </DownloadRow>
  );
}

/** How an item ended, in words, with what the main process told of a failure where it says more than the words. */
function Ending({ ending, plugin }: { ending: HistoryItem['ending']; plugin: string }) {
  const { t, i18n } = useTranslation();

  if (ending.kind === 'finished') {
    return (
      <Text size="s" color="success" className={classes.text}>
        {t('downloads.history.finished', { path: ending.savedPath, size: formatSize(ending.size, i18n.language) })}
      </Text>
    );
  }

  if (ending.kind === 'cancelled') {
    return (
      <Text size="s" color="secondary">
        {t('downloads.history.cancelled')}
      </Text>
    );
  }

  if (ending.kind === 'stopped') {
    return (
      <Text size="s" color="warning">
        {ending.reason === 'plugin'
          ? t('downloads.history.stopped.plugin', { name: plugin })
          : t('downloads.history.stopped.quit')}
      </Text>
    );
  }

  const { failure } = ending;

  return (
    <>
      <Text size="s" color="danger">
        {failureText(failure, plugin, t)}
      </Text>
      {failure.kind !== 'status' && !(failure.kind === 'file' && failure.code === NO_SPACE) && (
        <Text size="xs" color="secondary" className={classes.text}>
          {failure.message}
        </Text>
      )}
    </>
  );
}

/** What went wrong with a download that failed, in words. */
function failureText(failure: Failure, plugin: string, t: TFunction): string {
  if (failure.kind === 'status') {
    return t('downloads.history.failed.status', { status: failure.status });
  }

  if (failure.kind === 'file') {
    if (failure.code !== undefined && NO_ACCESS.has(failure.code)) {
      return t('downloads.history.failed.access');
    }

    if (failure.code === NO_SPACE) {
      return t('downloads.history.failed.space');
    }

    return t('downloads.history.failed.file');
  }

  if (failure.kind === 'playlist') {
    return t(PLAYLIST_PROBLEMS[failure.reason]);
  }

  if (failure.kind === 'ffmpeg') {
    return failure.reason === 'missing'
      ? t('downloads.history.failed.ffmpeg.missing')
      : t('downloads.history.failed.ffmpeg.failed');
  }

  return failure.kind === 'forbidden'
    ? t('downloads.history.failed.forbidden', { name: plugin })
    : t('downloads.history.failed.network');
}
