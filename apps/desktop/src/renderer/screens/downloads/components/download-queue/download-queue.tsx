import { useId, useState } from 'react';
import { Button, Heading, Modal, Text } from '@urapps/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { DOWNLOADS_PAGE } from '../../../../../shared/ipc/downloads';
import type { QueuedItem, Transfer } from '../../../../../shared/ipc/downloads';
import { downloadThumbnailUrl } from '../../../../../shared/ipc/media';
import { formatSize } from '../../../../components';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';
import { itemTitle, pluginName } from '../../items';
import { useListPages } from '../../use-list-pages';
import { DownloadRow } from '../download-row';

import classes from './download-queue.module.css';

/** Asks the main process for the page `page` of the queue. */
const askQueuePage = (page: number) => client.invoke('downloads:queue', { page });

/**
 * The items of the download queue, in the order they were queued, a page at a time: those downloading with how far
 * they have got, the others waiting for their turn, each of which can be cancelled, and all of which can be cancelled
 * at once once the user confirms it. Nothing while the queue is empty.
 */
export function DownloadQueue() {
  const { t } = useTranslation();
  const headingId = useId();
  const { count, changes } = useHostStore((state) => state.queue);
  const transfers = useHostStore((state) => state.transfers);
  const plugins = useHostStore((state) => state.plugins);
  const [pages, setPages] = useState(1);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const shown = Math.min(count, pages * DOWNLOADS_PAGE);
  const { rows, error } = useListPages(askQueuePage, changes, 0, shown);

  async function cancelAll() {
    setFailure(null);

    try {
      await client.invoke('downloads:cancel-all', undefined);
    } catch (cause) {
      setFailure(failureMessage(cause));
    }
  }

  if (count === 0) {
    return null;
  }

  return (
    <section className={classes.queue} aria-labelledby={headingId}>
      <header className={classes.header}>
        <Heading id={headingId} tag="h2" size="xs">
          {t('downloads.queue.label')}
        </Heading>
        <Button size="s" variant="ghost" color="secondary" onClick={() => setConfirming(true)}>
          {t('downloads.queue.cancelAll')}
        </Button>
      </header>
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
              <QueuedRow
                key={item.id}
                item={item}
                plugin={pluginName(plugins, item.plugin)}
                transfer={transfers.find((transfer) => transfer.id === item.id)}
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
          {t('downloads.queue.more')}
        </Button>
      )}
      {confirming && (
        <CancelAll
          count={count}
          onClose={() => setConfirming(false)}
          onCancelAll={() => {
            setConfirming(false);
            void cancelAll();
          }}
        />
      )}
    </section>
  );
}

interface CancelAllProps {
  /** How many items the queue holds. */
  count: number;
  onClose: () => void;
  onCancelAll: () => void;
}

/** A dialog that asks the user to confirm cancelling every item of the queue, telling what becomes of them. */
function CancelAll({ count, onClose, onCancelAll }: CancelAllProps) {
  const { t } = useTranslation();
  const headingId = useId();

  return (
    <Modal className={classes.dialog} size="s" aria-labelledby={headingId} onClose={onClose}>
      <Heading id={headingId} tag="h2" size="s">
        {t('downloads.queue.cancelling.title')}
      </Heading>
      <Text size="s">{t('downloads.queue.cancelling.text', { count })}</Text>
      <footer className={classes.footer}>
        <Button variant="ghost" color="secondary" onClick={onClose}>
          {t('downloads.queue.cancelling.keep')}
        </Button>
        <Button color="danger" onClick={onCancelAll}>
          {t('downloads.queue.cancelling.confirm')}
        </Button>
      </footer>
    </Modal>
  );
}

interface QueuedRowProps {
  item: QueuedItem;
  /** The name of the item's plugin. */
  plugin: string;
  /** How far the item has got, while it is downloading. */
  transfer?: Transfer;
}

function QueuedRow({ item, plugin, transfer }: QueuedRowProps) {
  const { t } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const title = itemTitle(item);

  async function cancel() {
    setError(null);

    try {
      await client.invoke('downloads:cancel', { id: item.id });
    } catch (cause) {
      setError(failureMessage(cause));
    }
  }

  return (
    <DownloadRow
      title={title}
      plugin={plugin}
      thumbnail={item.thumbnail ? downloadThumbnailUrl(item.id) : undefined}
      actions={
        <Button
          size="s"
          variant="outlined"
          color="secondary"
          aria-label={t('downloads.queue.cancelLabel', { title })}
          onClick={() => void cancel()}>
          {t('downloads.queue.cancel')}
        </Button>
      }>
      {item.downloading ? (
        <TransferProgress title={title} transfer={transfer} />
      ) : (
        <Text size="s" color="secondary">
          {t('downloads.queue.waiting')}
        </Text>
      )}
      {error !== null && (
        <Text size="s" color="danger">
          {t('downloads.failed', { message: error })}
        </Text>
      )}
    </DownloadRow>
  );
}

interface TransferProgressProps {
  /** What the item is called. */
  title: string;
  /** How far the item has got, once the main process has told it. */
  transfer?: Transfer;
}

/**
 * How far a download has got, as a bar and in words: the bytes its stream received, of those its response told, which
 * of its streams it is, if it has several, and which segment, for an HLS stream, which the bar counts; then the share
 * of the result written while its streams are put together, if it is known.
 */
function TransferProgress({ title, transfer }: TransferProgressProps) {
  const { t, i18n } = useTranslation();

  if (transfer?.assembly) {
    return <AssemblyProgress title={title} fraction={transfer.assembly.fraction} />;
  }

  const segments = transfer?.segments;

  return (
    <>
      <progress
        className={classes.progress}
        max={segments ? segments.count : (transfer?.total ?? undefined)}
        value={segments ? segments.done : transfer?.total === null ? undefined : transfer?.received}
        aria-label={t('downloads.queue.downloading', { title })}
      />
      {transfer !== undefined && (
        <Text size="xs" color="secondary">
          {transferWords(transfer, t, i18n.language)}
        </Text>
      )}
    </>
  );
}

interface AssemblyProgressProps {
  /** What the item is called. */
  title: string;
  /** The share of the result written, from 0 to 1, if it is known. */
  fraction: number | null;
}

/** How far putting the streams of a download together has got, as a bar and in words. */
function AssemblyProgress({ title, fraction }: AssemblyProgressProps) {
  const { t, i18n } = useTranslation();

  return (
    <>
      <progress
        className={classes.progress}
        max={1}
        value={fraction ?? undefined}
        aria-label={t('downloads.queue.assemblingLabel', { title })}
      />
      <Text size="xs" color="secondary">
        {fraction === null
          ? t('downloads.queue.assembling')
          : t('downloads.queue.assemblingShare', { share: formatShare(fraction, i18n.language) })}
      </Text>
    </>
  );
}

/**
 * How far a download whose streams are not being put together has got, in words: the bytes its stream received, of
 * those its response told, the segment it is at, for an HLS stream, and the stream it is at, if it has several.
 */
function transferWords(transfer: Transfer, t: TFunction, language: string): string {
  const { received, total, segments, streams } = transfer;
  const bytes =
    total === null
      ? formatSize(received, language)
      : t('downloads.queue.progress', { received: formatSize(received, language), total: formatSize(total, language) });
  const inStream = segments
    ? t('downloads.queue.segment', {
        number: Math.min(segments.done + 1, segments.count),
        count: segments.count,
        progress: bytes,
      })
    : bytes;

  return streams
    ? t('downloads.queue.stream', { number: streams.done + 1, count: streams.count, progress: inStream })
    : inStream;
}

/** `fraction`, from 0 to 1, as a whole percentage: 40 %. */
function formatShare(fraction: number, language: string): string {
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(fraction);
}
