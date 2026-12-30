import { useId, useState } from 'react';
import { Button, Heading, Modal, Text } from '@urapps/ui';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import type { QueuedItem, Transfer } from '../../../../../shared/ipc/downloads';
import { downloadThumbnailUrl } from '../../../../../shared/ipc/media';
import { formatSize } from '../../../../components';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';
import { itemTitle, pluginName, withNotice } from '../../items';
import { useListPages } from '../../use-list-pages';
import { useVisibleRange } from '../../use-visible-range';
import { DOWNLOAD_ROW_HEIGHT, DownloadRow } from '../download-row';
import { VirtualList } from '../virtual-list';

import classes from './download-queue.module.css';

/** Asks the main process for the page `page` of the queue. */
const askQueuePage = (page: number) => client.invoke('downloads:queue', { page });

/**
 * The items of the download queue, in the order they were queued, in a list that draws the rows in view alone and asks
 * for their pages: those downloading with how far they have got, the others waiting for their turn, each of which can
 * be cancelled, and all of which can be cancelled at once once the user confirms it. Tells that the queue is empty
 * while it is.
 */
export function DownloadQueue() {
  const { t } = useTranslation();
  const { count, changes } = useHostStore((state) => state.queue);
  const plugins = useHostStore((state) => state.plugins);
  const { scrollerRef, start, end } = useVisibleRange(count, DOWNLOAD_ROW_HEIGHT);
  const { rows, error } = useListPages(askQueuePage, changes, start, end);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [cancelFailures, setCancelFailures] = useState<ReadonlyMap<number, string>>(() => new Map());

  async function cancelAll() {
    setFailure(null);

    try {
      await client.invoke('downloads:cancel-all', undefined);
    } catch (cause) {
      setFailure(failureMessage(cause));
    }
  }

  if (count === 0) {
    return <Text color="secondary">{t('downloads.queue.empty')}</Text>;
  }

  return (
    <section className={classes.queue} aria-label={t('downloads.queue.label')}>
      <header className={classes.header}>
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
      <VirtualList
        label={t('downloads.queue.label')}
        count={count}
        rowHeight={DOWNLOAD_ROW_HEIGHT}
        start={start}
        rows={rows}
        scrollerRef={scrollerRef}>
        {(item) => (
          <QueuedRow
            item={item}
            plugin={pluginName(plugins, item.plugin)}
            failure={cancelFailures.get(item.id)}
            onFailure={(cancelFailure) => setCancelFailures((current) => withNotice(current, item.id, cancelFailure))}
          />
        )}
      </VirtualList>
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
  /** Why cancelling the item failed, the last time the user tried, if it did. */
  failure?: string;
  /** Keeps why cancelling the item failed, or forgets it with `null`. */
  onFailure: (failure: string | null) => void;
}

/**
 * An item of the queue: whether it waits for its turn, or how far it has got, which it alone is rendered again for as
 * its progress comes.
 */
function QueuedRow({ item, plugin, failure, onFailure }: QueuedRowProps) {
  const { t, i18n } = useTranslation();
  const transfer = useHostStore((state) => state.transfers.find((candidate) => candidate.id === item.id));
  const title = itemTitle(item);

  async function cancel() {
    onFailure(null);

    try {
      await client.invoke('downloads:cancel', { id: item.id });
    } catch (cause) {
      onFailure(failureMessage(cause));
    }
  }

  return (
    <DownloadRow
      title={title}
      plugin={plugin}
      thumbnail={item.thumbnail ? downloadThumbnailUrl(item.id) : undefined}
      status={
        <Text tag="span" size="xs" color="secondary">
          {item.downloading ? transferWords(transfer, t, i18n.language) : t('downloads.queue.waiting')}
        </Text>
      }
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
      {failure !== undefined ? (
        <Text tag="span" size="xs" color="danger">
          {t('downloads.failed', { message: failure })}
        </Text>
      ) : item.downloading ? (
        <TransferBar title={title} transfer={transfer} />
      ) : undefined}
    </DownloadRow>
  );
}

interface TransferBarProps {
  /** What the item is called. */
  title: string;
  /** How far the item has got, once the main process has told it. */
  transfer?: Transfer;
}

/**
 * How far a download has got, as a bar: the bytes its stream received, of those its response told, or the segments of
 * an HLS stream done; then the share of the result written while its streams are put together, if it is known.
 */
function TransferBar({ title, transfer }: TransferBarProps) {
  const { t } = useTranslation();

  if (transfer?.assembly) {
    return (
      <progress
        className={classes.progress}
        max={1}
        value={transfer.assembly.fraction ?? undefined}
        aria-label={t('downloads.queue.assemblingLabel', { title })}
      />
    );
  }

  const segments = transfer?.segments;

  return (
    <progress
      className={classes.progress}
      max={segments ? segments.count : (transfer?.total ?? undefined)}
      value={segments ? segments.done : transfer?.total === null ? undefined : transfer?.received}
      aria-label={t('downloads.queue.downloading', { title })}
    />
  );
}

/**
 * How far a download has got, in words: the bytes its stream received, of those its response told, the segment it is
 * at, for an HLS stream, and the stream it is at, if it has several; or, while its streams are put together, the share
 * of the result written, if it is known; or that it is starting, until the main process has told.
 */
function transferWords(transfer: Transfer | undefined, t: TFunction, language: string): string {
  if (!transfer) {
    return t('downloads.queue.starting');
  }

  if (transfer.assembly) {
    return transfer.assembly.fraction === null
      ? t('downloads.queue.assembling')
      : t('downloads.queue.assemblingShare', { share: formatShare(transfer.assembly.fraction, language) });
  }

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
