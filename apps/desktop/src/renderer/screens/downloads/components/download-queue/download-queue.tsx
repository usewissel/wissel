import { useId, useState } from 'react';
import { Button, Heading, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import type { QueuedItem, Transfer } from '../../../../../shared/ipc/downloads';
import { downloadThumbnailUrl } from '../../../../../shared/ipc/media';
import { formatSize } from '../../../../components';
import { client, failureMessage } from '../../../../ipc/client';
import { useHostStore } from '../../../../state/store';
import { itemTitle, pluginName } from '../../items';
import { DownloadRow } from '../download-row';

import classes from './download-queue.module.css';

/**
 * The items of the download queue, in the order they were queued: those downloading with how far they have got, the
 * others waiting for their turn, each of which can be cancelled. Nothing while the queue is empty.
 */
export function DownloadQueue() {
  const { t } = useTranslation();
  const headingId = useId();
  const queue = useHostStore((state) => state.downloads);
  const transfers = useHostStore((state) => state.transfers);
  const plugins = useHostStore((state) => state.plugins);

  if (queue.length === 0) {
    return null;
  }

  return (
    <section className={classes.queue} aria-labelledby={headingId}>
      <Heading id={headingId} tag="h2" size="xs">
        {t('downloads.queue.label')}
      </Heading>
      <ul className={classes.items}>
        {queue.map((item) => (
          <QueuedRow
            key={item.id}
            item={item}
            plugin={pluginName(plugins, item.plugin)}
            transfer={transfers.find((transfer) => transfer.id === item.id)}
          />
        ))}
      </ul>
    </section>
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
 * How far a download has got, as a bar and in words: the bytes its stream received, of those its response told, and
 * which of its streams it is, if it has several; then the share of the result written while its streams are put
 * together, if it is known.
 */
function TransferProgress({ title, transfer }: TransferProgressProps) {
  const { t, i18n } = useTranslation();

  if (transfer?.assembly) {
    const { fraction } = transfer.assembly;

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

  const bytes =
    transfer === undefined
      ? undefined
      : transfer.total === null
        ? formatSize(transfer.received, i18n.language)
        : t('downloads.queue.progress', {
            received: formatSize(transfer.received, i18n.language),
            total: formatSize(transfer.total, i18n.language),
          });

  return (
    <>
      <progress
        className={classes.progress}
        max={transfer?.total ?? undefined}
        value={transfer?.total === null ? undefined : transfer?.received}
        aria-label={t('downloads.queue.downloading', { title })}
      />
      {bytes !== undefined && (
        <Text size="xs" color="secondary">
          {transfer?.streams
            ? t('downloads.queue.stream', {
                number: transfer.streams.done + 1,
                count: transfer.streams.count,
                progress: bytes,
              })
            : bytes}
        </Text>
      )}
    </>
  );
}

/** `fraction`, from 0 to 1, as a whole percentage: 40 %. */
function formatShare(fraction: number, language: string): string {
  return new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 }).format(fraction);
}
