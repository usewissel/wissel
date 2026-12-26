import { useState } from 'react';
import { ThemeProvider } from '@urapps/ui';

import { DownloadsScreen } from '../screens/downloads';
import { HomeScreen } from '../screens/home';

import { Navigation } from './navigation';
import type { Screen } from './navigation';
import classes from './app.module.css';

/**
 * The host interface: the navigation over its screens. Every screen stays mounted while another is shown, so that
 * what the user left on it, such as the link in the field, is there when they come back.
 */
export function App() {
  const [screen, setScreen] = useState<Screen>('home');

  return (
    <ThemeProvider className={classes.app}>
      <Navigation screen={screen} onChange={setScreen} />
      <div className={classes.screen} hidden={screen !== 'home'}>
        <HomeScreen onLinkDropped={() => setScreen('home')} />
      </div>
      <div className={classes.screen} hidden={screen !== 'downloads'}>
        <DownloadsScreen />
      </div>
    </ThemeProvider>
  );
}
