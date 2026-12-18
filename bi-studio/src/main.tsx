import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import { App } from './App';
import { startPersistence, useStore } from './store';
import { startAutoVersions } from './versioning';
import { startAppearance } from './appearance';

startAppearance();

void useStore
  .getState()
  .init()
  .then(() => {
    startPersistence();
    startAutoVersions();
  });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
