import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AboutPage } from './AboutPage';
import '../styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AboutPage />
  </StrictMode>,
);

// Offline support: production only, same-origin service worker.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).catch(() => {
      // Offline support is optional; the app works without it.
    });
  });
}
