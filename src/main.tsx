import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { isTauriEnv } from './lib/api';
import { initTheme } from './lib/theme';
import './styles/index.css';

// Initialize theme preset/mode and system prefers-color-scheme listener before first paint
initTheme();

// Desktop WebView hardening (learned from FloatPlan):
// 1. Disable native WebView context menu ("Reload") outside editable text fields.
// 2. Block accidental browser reload shortcuts (F5 / Cmd+R / Ctrl+R) in packaged desktop builds.
if (isTauriEnv()) {
  window.addEventListener('contextmenu', (e) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    e.preventDefault();
  });

  window.addEventListener('keydown', (e) => {
    const key = e.key.toLowerCase();
    if (e.key === 'F5' || ((e.metaKey || e.ctrlKey) && key === 'r')) {
      e.preventDefault();
    }
  });
}

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);
