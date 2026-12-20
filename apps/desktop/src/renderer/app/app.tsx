import { ThemeProvider } from '@urapps/ui';

import { HomeScreen } from '../screens/home';

import classes from './app.module.css';

export function App() {
  return (
    <ThemeProvider className={classes.app}>
      <HomeScreen />
    </ThemeProvider>
  );
}
