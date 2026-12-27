import { useEffect, useRef, useState } from 'react';
import { Text } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { parseLink } from '../../../shared/ipc/links';
import { useHostStore } from '../../state/store';

import { InstallReview, LinkField, PluginCards, PluginInstall, PluginRuns, PluginSettings } from './components';
import type { ShownOutcome } from './components';
import { useLinkDrop } from './use-link-drop';
import { usePluginMatches } from './use-plugin-matches';
import classes from './home-screen.module.css';

export interface HomeScreenProps {
  /** Called when a link is dropped on the window, which the home screen takes into its field, to show the screen. */
  onLinkDropped: () => void;
}

export function HomeScreen({ onLinkDropped }: HomeScreenProps) {
  const { t } = useTranslation();
  const app = useHostStore((state) => state.app);
  const [outcome, setOutcome] = useState<ShownOutcome | null>(null);
  const [settingsOf, setSettingsOf] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [drops, setDrops] = useState(0);
  const fieldRef = useRef<HTMLInputElement>(null);
  const link = parseLink(text);
  const url = link.kind === 'link' ? link.url : null;
  const matches = usePluginMatches(url);

  /** Puts text pasted or dropped in place of the field's text, with every run of whitespace as one space. */
  function enter(entered: string): void {
    setText(entered.trim().replace(/\s+/g, ' '));
  }

  useLinkDrop((dropped) => {
    enter(dropped);
    onLinkDropped();
    setDrops((count) => count + 1);
  });

  // The field takes the focus once the drop is rendered: the screen may have been hidden when the link was dropped.
  useEffect(() => {
    if (drops > 0) {
      fieldRef.current?.focus();
    }
  }, [drops]);

  return (
    <main className={classes.screen}>
      <LinkField ref={fieldRef} text={text} link={link} onChange={setText} onPaste={enter} />
      {matches?.kind === 'failed' && (
        <Text size="s" color="danger">
          {t('home.plugins.failed', { message: matches.message })}
        </Text>
      )}
      <PluginRuns />
      <PluginInstall onOutcome={setOutcome} />
      <PluginCards
        fitting={matches?.kind === 'plugins' ? matches.ids : null}
        url={matches?.kind === 'plugins' ? url : null}
        onReview={setOutcome}
        onSettings={setSettingsOf}
      />
      <Text size="xs" color="secondary">
        {t('app.version', { name: app.name, version: app.version })}
      </Text>
      {outcome && <InstallReview outcome={outcome} onClose={() => setOutcome(null)} />}
      {settingsOf !== null && <PluginSettings key={settingsOf} id={settingsOf} onClose={() => setSettingsOf(null)} />}
    </main>
  );
}
