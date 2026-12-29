import { useCallback, useMemo, useRef } from 'react';
import type { CompositionEventHandler, KeyboardEvent as ReactKeyboardEvent } from 'react';

export const IME_GUARD_WINDOW_MS = 40;

export interface ImeGuardState {
  isComposing: boolean;
  lastCompositionEndAt: number;
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function isImeKeyEvent(
  event: KeyboardEvent | ReactKeyboardEvent,
  state?: Partial<ImeGuardState>,
  now: number = nowMs()
): boolean {
  const native =
    'nativeEvent' in event ? event.nativeEvent : event;
  if (state?.isComposing) return true;
  if (native.isComposing || native.key === 'Process') return true;
  const legacyCode =
    (native as KeyboardEvent & { keyCode?: number; which?: number }).keyCode ??
    (native as KeyboardEvent & { which?: number }).which;
  if (legacyCode === 229) return true;
  if (
    typeof state?.lastCompositionEndAt === 'number' &&
    state.lastCompositionEndAt > 0 &&
    now - state.lastCompositionEndAt < IME_GUARD_WINDOW_MS
  ) {
    return true;
  }
  return false;
}

export interface ImeGuard {
  isComposingRef: { current: boolean };
  lastCompositionEndAtRef: { current: number };
  onCompositionStart: CompositionEventHandler<HTMLElement>;
  onCompositionEnd: CompositionEventHandler<HTMLElement>;
  guardHandlers: {
    onCompositionStart: CompositionEventHandler<HTMLElement>;
    onCompositionEnd: CompositionEventHandler<HTMLElement>;
  };
  shouldIgnoreKeyEvent: (event: KeyboardEvent | ReactKeyboardEvent) => boolean;
}

/**
 * Mandatory CJK IME guard for every Enter / Escape handler.
 * Blocks premature submit/close while composing, on key === 'Process' / keyCode 229,
 * and during a 40ms post-composition window (macOS WKWebView / Windows WebView2 timing quirk).
 */
export function useImeGuard(): ImeGuard {
  const isComposingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);

  const onCompositionStart = useCallback<CompositionEventHandler<HTMLElement>>(() => {
    isComposingRef.current = true;
  }, []);

  const onCompositionEnd = useCallback<CompositionEventHandler<HTMLElement>>(() => {
    isComposingRef.current = false;
    lastCompositionEndAtRef.current = nowMs();
  }, []);

  const shouldIgnoreKeyEvent = useCallback(
    (event: KeyboardEvent | ReactKeyboardEvent) =>
      isImeKeyEvent(
        event,
        {
          isComposing: isComposingRef.current,
          lastCompositionEndAt: lastCompositionEndAtRef.current,
        },
        nowMs()
      ),
    []
  );

  const guardHandlers = useMemo(
    () => ({ onCompositionStart, onCompositionEnd }),
    [onCompositionStart, onCompositionEnd]
  );

  return {
    isComposingRef,
    lastCompositionEndAtRef,
    onCompositionStart,
    onCompositionEnd,
    guardHandlers,
    shouldIgnoreKeyEvent,
  };
}
