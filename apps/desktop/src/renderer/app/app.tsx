import { ThemeProvider } from '@urapps/ui';

import { DownloadsPanel } from '../panels/downloads';
import { HomeScreen } from '../screens/home';

import classes from './app.module.css';

/** The host interface: the home screen, and the downloads panel at the bottom of the window. */
export function App() {
  return (
    <ThemeProvider className={classes.app}>
      <div className={classes.screen}>
        <HomeScreen />
      </div>
      <DownloadsPanel />
    </ThemeProvider>
  );
}
