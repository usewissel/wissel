import { useRef, useState } from 'react';
import { Button, Text, Tooltip } from '@urapps/ui';
import type { TextColor } from '@urapps/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import type { HistoryItem } from '../../../../../shared/ipc/downloads';
import { downloadThumbnailUrl } from '../../../../../shared/ipc/media';
import { formatSize } from '../../../../components';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';
import { itemTitle, pluginName, pluginRunnable, withNotice } from '../../items';
import { useListPages } from '../../use-list-pages';
import { useVisibleRange } from '../../use-visible-range';
import { DOWNLOAD_ROW_HEIGHT, DownloadRow } from '../download-row';
import { VirtualList } from '../virtual-list';

import classes from './download-history.module.css';

type Failure = Extract<HistoryItem['ending'], { kind: 'failed' }>['failure'];

/** Why the cover of an item could not be had: one that finished without it, or one the history holds as failed. */
type CoverFailure = Pick<Extract<Failure, { kind: 'cover' }>, 'reason' | 'status' | 'message'>;

/** The words of each reason the playlist of an HLS stream is not one Wissel downloads. */
const PLAYLIST_PROBLEMS = {
  master: 'downloads.history.failed.playlist.master',
  live: 'downloads.history.failed.playlist.live',
  encrypted: 'downloads.history.failed.playlist.encrypted',
  invalid: 'downloads.history.failed.playlist.invalid',
  'too-large': 'downloads.history.failed.playlist.tooLarge',
} as const satisfies Record<Extract<Failure, { kind: 'playlist' }>['reason'], string>;

/** The words of each reason the cover of a download could not be had. */
const COVER_PROBLEMS = {
  forbidden: 'downloads.history.cover.forbidden',
  network: 'downloads.history.cover.network',
  status: 'downloads.history.cover.status',
  'too-large': 'downloads.history.cover.tooLarge',
  type: 'downloads.history.cover.type',
} as const satisfies Record<CoverFailure['reason'], string>;

/** Asks the main process for the page `page` of the history. */
const askHistoryPage = (page: number) => client.invoke('downloads:history', { page });

/** The system's codes for a file that may not be written, and for a disk with no space left. */
const NO_ACCESS = new Set(['EPERM', 'EACCES']);
const NO_SPACE = 'ENOSPC';

/**
 * The history of downloads, the last to end first, in a list that draws the rows in view alone and asks for their
 * pages: how each item ended, with the saved file of one that finished to show in Finder, and the others to retry
 * while their plugin may run. Tells that nothing has been downloaded while the history is empty, and why the history
 * could not be had, above what is shown of it.
 */
export function DownloadHistory() {
  const { t } = useTranslation();
  const { count, changes } = useHostStore((state) => state.history);
  const plugins = useHostStore((state) => state.plugins);
  const { scrollerRef, start, end } = useVisibleRange(count, DOWNLOAD_ROW_HEIGHT);
  const { rows, error } = useListPages(askHistoryPage, changes, start, end);
  const [notices, setNotices] = useState<ReadonlyMap<number, Notice>>(() => new Map());

  if (count === 0) {
    return <Text color="secondary">{t('downloads.empty')}</Text>;
  }

  return (
    <section className={classes.history} aria-label={t('downloads.history.label')}>
      {error !== null && (
        <Text size="s" color="danger">
          {t('downloads.failed', { message: error })}
        </Text>
      )}
      <VirtualList
        label={t('downloads.history.label')}
        count={count}
        rowHeight={DOWNLOAD_ROW_HEIGHT}
        start={start}
        rows={rows}
        scrollerRef={scrollerRef}>
        {(item) => (
          <HistoryRow
            item={item}
            plugin={pluginName(plugins, item.plugin)}
            runnable={pluginRunnable(plugins, item.plugin)}
            notice={notices.get(item.id)}
            onNotice={(notice) => setNotices((current) => withNotice(current, item.id, notice))}
          />
        )}
      </VirtualList>
    </section>
  );
}

/** A word about a command the user gave on an item, as it turned out. */
interface Notice {
  text: string;
  color: 'warning' | 'danger';
}

interface HistoryRowProps {
  item: HistoryItem;
  /** The name of the item's plugin. */
  plugin: string;
  /** Whether the item's plugin may run now, which a retry needs. */
  runnable: boolean;
  /** The word about the last command the user gave on the item, if there is one. */
  notice?: Notice;
  /** Keeps a word about a command on the item, or forgets it with `null`. */
  onNotice: (notice: Notice | null) => void;
}

/**
 * An item of the history: how it ended, and below it the word about the last command the user gave on it, or else what
 * the main process told of its failure, whole in a tooltip, or that it was saved without its cover, and why, with what
 * the main process told of it in a tooltip.
 */
function HistoryRow({ item, plugin, runnable, notice, onNotice }: HistoryRowProps) {
  const { t, i18n } = useTranslation();
  const title = itemTitle(item);
  const { ending } = item;
  const words = endingWords(ending, plugin, t, i18n.language);
  const detail = endingDetail(ending, plugin, t);

  async function reveal() {
    onNotice(null);

    try {
      if ((await client.invoke('downloads:reveal', { id: item.id })) === 'missing') {
        onNotice({ text: t('downloads.history.missing'), color: 'warning' });
      }
    } catch (cause) {
      onNotice({ text: t('downloads.failed', { message: failureMessage(cause) }), color: 'danger' });
    }
  }

  async function retry() {
    onNotice(null);

    try {
      const outcome = await client.invoke('downloads:retry', { id: item.id });

      if (outcome === 'unavailable') {
        onNotice({ text: t('downloads.history.unavailable', { name: plugin }), color: 'warning' });
      }

      if (outcome === 'full') {
        onNotice({ text: t('downloads.history.full', { name: plugin }), color: 'warning' });
      }
    } catch (cause) {
      onNotice({ text: t('downloads.failed', { message: failureMessage(cause) }), color: 'danger' });
    }
  }

  return (
    <DownloadRow
      title={title}
      plugin={plugin}
      thumbnail={item.thumbnail ? downloadThumbnailUrl(item.id) : undefined}
      status={
        <Text tag="span" size="xs" color={words.color}>
          {words.text}
        </Text>
      }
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
      {notice ? (
        <Text tag="span" size="xs" color={notice.color}>
          {notice.text}
        </Text>
      ) : detail !== undefined ? (
        <WholeInTooltip {...detail} />
      ) : undefined}
    </DownloadRow>
  );
}

/** A line below how an item ended: its text, in its color, and what the tooltip on it tells. */
interface Detail {
  text: string;
  color: TextColor;
  tooltip: string;
}

/** A text that may not fit its line, with a tooltip, the text whole or more of it, while the pointer rests on it. */
function WholeInTooltip({ text, color, tooltip }: Detail) {
  const anchorRef = useRef<HTMLSpanElement>(null);

  return (
    <>
      <span ref={anchorRef}>
        <Text tag="span" size="xs" color={color}>
          {text}
        </Text>
      </span>
      <Tooltip anchor={anchorRef} size="s" placement="top">
        {tooltip}
      </Tooltip>
    </>
  );
}

/** How an item ended, in words, and in which color. */
function endingWords(
  ending: HistoryItem['ending'],
  plugin: string,
  t: TFunction,
  language: string
): { text: string; color: TextColor } {
  if (ending.kind === 'finished') {
    return {
      text: t('downloads.history.finished', { path: ending.savedPath, size: formatSize(ending.size, language) }),
      color: 'success',
    };
  }

  if (ending.kind === 'cancelled') {
    return { text: t('downloads.history.cancelled'), color: 'secondary' };
  }

  if (ending.kind === 'stopped') {
    return {
      text:
        ending.reason === 'plugin'
          ? t('downloads.history.stopped.plugin', { name: plugin })
          : t('downloads.history.stopped.quit'),
      color: 'warning',
    };
  }

  return { text: failureText(ending.failure, plugin, t), color: 'danger' };
}

/**
 * The line below how an item ended, if it has one: that an item that finished was saved without its cover, and why,
 * with what the main process told of it in the tooltip; or what the main process told of the failure of an item that
 * failed, where it says more than the words of the failure.
 */
function endingDetail(ending: HistoryItem['ending'], plugin: string, t: TFunction): Detail | undefined {
  if (ending.kind === 'finished' && ending.coverFailure) {
    return {
      text: t('downloads.history.noCover', { reason: coverWords(ending.coverFailure, plugin, t) }),
      color: 'warning',
      tooltip: ending.coverFailure.message,
    };
  }

  if (ending.kind !== 'failed') {
    return undefined;
  }

  const { failure } = ending;

  return failure.kind === 'status' ||
    (failure.kind === 'cover' && failure.reason === 'status') ||
    (failure.kind === 'file' && failure.code === NO_SPACE)
    ? undefined
    : { text: failure.message, color: 'secondary', tooltip: failure.message };
}

/** Why the cover of a download could not be had, in words. */
function coverWords(failure: CoverFailure, plugin: string, t: TFunction): string {
  return t(COVER_PROBLEMS[failure.reason], { status: failure.status, name: plugin });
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

  if (failure.kind === 'cover') {
    return coverWords(failure, plugin, t);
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
