import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '../i18n';

import { client } from '../ipc/client';
import { connectMirror } from '../state/mirror';
import { HostStoreContext } from '../state/store';

import { App } from './app';

import './styles.css';

const rootNode = document.getElementById('root');

if (!rootNode) {
  throw new Error('Failed to find the root element');
}

const store = await connectMirror(client);

createRoot(rootNode).render(
  <StrictMode>
    <HostStoreContext value={store}>
      <App />
    </HostStoreContext>
  </StrictMode>
);
