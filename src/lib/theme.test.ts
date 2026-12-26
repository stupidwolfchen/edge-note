import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, initTheme, persistTheme } from './theme';

type ChangeListener = (event: MediaQueryListEvent) => void;

describe('initTheme OS color-scheme listener', () => {
  let listeners: ChangeListener[] = [];
  let matchesDark = false;
  const originalMatchMedia = window.matchMedia;

  const emitOsTheme = (dark: boolean) => {
    matchesDark = dark;
    const event = { matches: dark, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent;
    for (const listener of [...listeners]) {
      listener(event);
    }
  };

  beforeEach(() => {
    window.localStorage.clear();
    listeners = [];
    matchesDark = false;
    document.head.innerHTML = '<meta name="color-scheme" content="light dark">';
    document.documentElement.removeAttribute('data-preset');
    document.documentElement.removeAttribute('data-theme-mode');
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.colorScheme = '';

    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      get matches() {
        return matchesDark;
      },
      media: query,
      onchange: null,
      addEventListener: (_type: string, cb: ChangeListener) => {
        listeners.push(cb);
      },
      removeEventListener: (_type: string, cb: ChangeListener) => {
        listeners = listeners.filter((item) => item !== cb);
      },
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }));
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('does not revert in-tab celadon + dark override when OS scheme toggles', () => {
    const handle = initTheme();
    expect(document.documentElement.getAttribute('data-preset')).toBe('paper');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('system');

    persistTheme('celadon', 'dark');
    applyTheme('celadon', 'dark');

    emitOsTheme(true);
    expect(document.documentElement.getAttribute('data-preset')).toBe('celadon');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');

    emitOsTheme(false);
    expect(document.documentElement.getAttribute('data-preset')).toBe('celadon');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    handle.dispose();
  });

  it('preserves in-tab preset change when staying in system mode across OS switches', () => {
    const handle = initTheme();

    persistTheme('celadon', 'system');
    applyTheme('celadon', 'system');

    emitOsTheme(true);
    expect(document.documentElement.getAttribute('data-preset')).toBe('celadon');
    expect(document.documentElement.getAttribute('data-theme-mode')).toBe('system');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('light dark');

    emitOsTheme(false);
    expect(document.documentElement.getAttribute('data-preset')).toBe('celadon');
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    handle.dispose();
  });
});
