import { DownloadHistory, DownloadQueue } from './components';
import classes from './downloads-screen.module.css';

/** The download queue, and the history of what was downloaded below it. */
export function DownloadsScreen() {
  return (
    <main className={classes.screen}>
      <DownloadQueue />
      <DownloadHistory />
    </main>
  );
}
