import { SegmentedControl, Tag } from '@urapps/ui';
import { useTranslation } from 'react-i18next';

import { useHostStore } from '../../state/store';

import classes from './navigation.module.css';

/** The screens of the host interface. */
export type Screen = 'home' | 'downloads';

export interface NavigationProps {
  screen: Screen;
  onChange: (screen: Screen) => void;
}

/**
 * Moves between the screens of the interface. The downloads' segment counts the items of the queue; while a plugin
 * waits for the user's answer in a picker, which the home screen shows, a tag says so on every other screen.
 */
export function Navigation({ screen, onChange }: NavigationProps) {
  const { t } = useTranslation();
  const queued = useHostStore((state) => state.downloads.length);
  const waiting = useHostStore((state) => state.pickers.length > 0);

  return (
    <nav className={classes.navigation} aria-label={t('navigation.label')}>
      <SegmentedControl
        name="screen"
        value={screen}
        options={[
          { value: 'home', label: t('navigation.home') },
          {
            value: 'downloads',
            label: queued > 0 ? t('navigation.downloadsCount', { count: queued }) : t('navigation.downloads'),
          },
        ]}
        onChange={(_event, value) => onChange(value === 'downloads' ? 'downloads' : 'home')}
      />
      {waiting && screen !== 'home' && <Tag variant="outlined" color="warning" label={t('navigation.waiting')} />}
    </nav>
  );
}
