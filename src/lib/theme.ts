import type { ResolvedTheme, ThemeMode, ThemePreset } from '../types';

export const THEME_STORAGE_KEY_PRESET = 'edgenote.themePreset';
export const THEME_STORAGE_KEY_MODE = 'edgenote.themeMode';

export interface ThemeState {
  preset: ThemePreset;
  mode: ThemeMode;
}

export function normalizeThemePreset(value: unknown): ThemePreset {
  return value === 'celadon' ? 'celadon' : 'paper';
}

export function normalizeThemeMode(value: unknown): ThemeMode {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function getSystemTheme(): ResolvedTheme {
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

export function resolveTheme(
  mode: ThemeMode,
  systemTheme: ResolvedTheme = getSystemTheme()
): ResolvedTheme {
  return mode === 'system' ? systemTheme : mode;
}

export function readStoredTheme(): ThemeState {
  if (typeof window === 'undefined') {
    return { preset: 'paper', mode: 'system' };
  }
  try {
    return {
      preset: normalizeThemePreset(window.localStorage.getItem(THEME_STORAGE_KEY_PRESET)),
      mode: normalizeThemeMode(window.localStorage.getItem(THEME_STORAGE_KEY_MODE)),
    };
  } catch {
    return { preset: 'paper', mode: 'system' };
  }
}

export function persistTheme(preset: ThemePreset, mode: ThemeMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY_PRESET, normalizeThemePreset(preset));
    if (mode === 'system') {
      window.localStorage.removeItem(THEME_STORAGE_KEY_MODE);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY_MODE, normalizeThemeMode(mode));
    }
  } catch {
    /* Storage can be disabled in private contexts; visual state still applies */
  }
}

export function applyTheme(
  preset: ThemePreset,
  mode: ThemeMode,
  systemTheme: ResolvedTheme = getSystemTheme()
): ResolvedTheme {
  const validPreset = normalizeThemePreset(preset);
  const validMode = normalizeThemeMode(mode);
  const resolved = resolveTheme(validMode, systemTheme);

  if (typeof document === 'undefined') {
    return resolved;
  }

  const root = document.documentElement;
  root.setAttribute('data-preset', validPreset);
  root.setAttribute('data-theme-mode', validMode);
  root.setAttribute('data-theme', resolved);
  root.style.colorScheme = validMode === 'system' ? 'light dark' : resolved;

  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.setAttribute('content', validMode === 'system' ? 'light dark' : validMode);
  }

  return resolved;
}

export function watchSystemTheme(
  onChange: (resolved: ResolvedTheme) => void
): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const listener = (event: MediaQueryListEvent) => {
    onChange(event.matches ? 'dark' : 'light');
  };
  if (typeof mql.addEventListener === 'function') {
    mql.addEventListener('change', listener);
    return () => mql.removeEventListener('change', listener);
  }
  return () => {};
}

export function watchStorageTheme(
  onChange: (state: ThemeState) => void
): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const listener = (event: StorageEvent) => {
    if (
      event.key === THEME_STORAGE_KEY_PRESET ||
      event.key === THEME_STORAGE_KEY_MODE ||
      event.key === null
    ) {
      onChange(readStoredTheme());
    }
  };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

function readCurrentTheme(): ThemeState {
  const stored = readStoredTheme();
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    const presetAttr = root.getAttribute('data-preset');
    const modeAttr = root.getAttribute('data-theme-mode');
    if (presetAttr !== null || modeAttr !== null) {
      return {
        preset: normalizeThemePreset(presetAttr ?? stored.preset),
        mode: normalizeThemeMode(modeAttr ?? stored.mode),
      };
    }
  }
  return stored;
}

export function initTheme(
  initialPreset?: ThemePreset,
  initialMode?: ThemeMode
): { preset: ThemePreset; mode: ThemeMode; resolved: ResolvedTheme; dispose: () => void } {
  const stored = readStoredTheme();
  let currentPreset = initialPreset ? normalizeThemePreset(initialPreset) : stored.preset;
  let currentMode = initialMode ? normalizeThemeMode(initialMode) : stored.mode;

  const resolved = applyTheme(currentPreset, currentMode);
  if (initialPreset || initialMode) {
    persistTheme(currentPreset, currentMode);
  }

  const unwatchSystem = watchSystemTheme((systemTheme) => {
    const latest = readCurrentTheme();
    currentPreset = latest.preset;
    currentMode = latest.mode;
    if (latest.mode === 'system') {
      applyTheme(latest.preset, latest.mode, systemTheme);
    }
  });

  const unwatchStorage = watchStorageTheme((next) => {
    currentPreset = next.preset;
    currentMode = next.mode;
    applyTheme(currentPreset, currentMode);
  });

  return {
    preset: currentPreset,
    mode: currentMode,
    resolved,
    dispose: () => {
      unwatchSystem();
      unwatchStorage();
    },
  };
}
