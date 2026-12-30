import { memo, useId, useState } from 'react';
import { SegmentedControl, Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import type { CallArgs } from '../../../shared/ipc/contract';
import { client, failureMessage } from '../../ipc/client';
import { useHostStore } from '../../state/store';

import { DownloadHistory, DownloadQueue, PanelBar, PanelHandle } from './components';
import { panelHeight } from './panel-height';
import { useWindowHeight } from './use-window-height';
import classes from './downloads-panel.module.css';

/** What the open panel shows: the queue or the history. */
type View = 'queue' | 'history';

/**
 * The downloads panel at the bottom of the window: its bar, whether it is open or not, and while it is open the queue
 * or the history, as the user switches, at the height they give it by dragging its edge. It shows the queue once the
 * queue comes to hold items after it was empty, and keeps to what the user switched to otherwise. Whether it is open and its
 * height are kept by the main process for the app's run; while the user drags the edge, the panel follows it, and the
 * main process learns the height once they let go.
 */
export function DownloadsPanel() {
  const { t } = useTranslation();
  const contentId = useId();
  const { open, height } = useHostStore((state) => state.downloadsPanel);
  const queued = useHostStore((state) => state.queue.count);
  const windowHeight = useWindowHeight();
  const [dragged, setDragged] = useState<number | null>(null);
  const [view, setView] = useState<View>(() => (queued > 0 ? 'queue' : 'history'));
  const [queueEmpty, setQueueEmpty] = useState(queued === 0);
  const [failure, setFailure] = useState<string | null>(null);
  const shown = dragged ?? panelHeight(height, windowHeight);

  if (queueEmpty !== (queued === 0)) {
    setQueueEmpty(queued === 0);

    if (queued > 0) {
      setView('queue');
    }
  }

  async function change(changed: CallArgs<'downloads:panel'>) {
    setFailure(null);

    try {
      await client.invoke('downloads:panel', changed);
    } catch (cause) {
      setFailure(failureMessage(cause));
    }
  }

  async function resize(to: number) {
    setDragged(to);
    await change({ height: to });
    setDragged(null);
  }

  return (
    <section
      className={classes.panel}
      style={open ? { height: shown } : undefined}
      aria-label={t('downloads.panel.label')}>
      {open && (
        <PanelHandle
          height={shown}
          windowHeight={windowHeight}
          onDrag={setDragged}
          onResize={(to) => void resize(to)}
        />
      )}
      <PanelBar open={open} contentId={contentId} onToggle={() => void change({ open: !open })} />
      {failure !== null && (
        <Text size="s" color="danger" className={classes.failure}>
          {t('downloads.failed', { message: failure })}
        </Text>
      )}
      {open && <PanelContent id={contentId} view={view} onView={setView} />}
    </section>
  );
}

interface PanelContentProps {
  id: string;
  view: View;
  onView: (view: View) => void;
}

/**
 * What the open panel shows below its bar: the switch between the queue and the history, and the one it is on.
 * Rendered again only as its own props or state change, not at every move of the panel's edge being dragged.
 */
const PanelContent = memo(function PanelContent({ id, view, onView }: PanelContentProps) {
  const { t } = useTranslation();
  const queued = useHostStore((state) => state.queue.count);

  return (
    <div id={id} className={classes.content}>
      <SegmentedControl
        name="downloads-view"
        size="s"
        value={view}
        options={[
          {
            value: 'queue',
            label: queued > 0 ? t('downloads.panel.queueCount', { count: queued }) : t('downloads.panel.queue'),
          },
          { value: 'history', label: t('downloads.panel.history') },
        ]}
        onChange={(_event, value) => onView(value === 'history' ? 'history' : 'queue')}
      />
      {view === 'queue' ? <DownloadQueue /> : <DownloadHistory />}
    </div>
  );
});
