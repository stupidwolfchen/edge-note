import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Check } from 'lucide-react';
import type { DockEdge } from '../types';
import { EarBookmarkIcon } from './ColorIcons';

export interface EarTabProps {
  dockEdge: DockEdge;
  yRatio: number;
  remainingCount: number;
  triageCount?: number;
  hoverToOpen?: boolean;
  isDrawerOpen?: boolean;
  standalone?: boolean;
  onOpen: () => void;
  onMoveY?: (yRatio: number) => void;
  onCommitY?: (yRatio: number) => void;
}

const MIN_Y = 0.12;
const MAX_Y = 0.88;
const DRAG_THRESHOLD_PX = 4;
const HOVER_OPEN_DELAY_MS = 220;
const KEY_STEP_RATIO = 0.04;

function clampRatio(value: number): number {
  return Math.min(MAX_Y, Math.max(MIN_Y, value));
}

export function EarTab({
  dockEdge,
  yRatio,
  remainingCount,
  triageCount = 0,
  hoverToOpen = false,
  isDrawerOpen = false,
  standalone = false,
  onOpen,
  onMoveY,
  onCommitY,
}: EarTabProps) {
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startClientY: number;
    startRatio: number;
    moved: boolean;
    latestRatio: number;
  } | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');

  const clearHoverTimer = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearHoverTimer(), [clearHoverTimer]);

  const announce = useCallback((msg: string) => {
    setLiveMessage(msg);
    window.setTimeout(() => setLiveMessage(''), 1200);
  }, []);

  const handlePointerEnter = () => {
    if (!hoverToOpen || isDrawerOpen || isDragging) return;
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      onOpen();
    }, HOVER_OPEN_DELAY_MS);
  };

  const handlePointerLeave = () => {
    clearHoverTimer();
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    clearHoverTimer();
    dragRef.current = {
      pointerId: event.pointerId,
      startClientY: event.clientY,
      startRatio: yRatio,
      moved: false,
      latestRatio: yRatio,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      /* Ignore synthetic pointer events without active capture */
    }
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;

    const deltaY = event.clientY - state.startClientY;
    if (!state.moved && Math.abs(deltaY) < DRAG_THRESHOLD_PX) return;

    if (!state.moved) {
      state.moved = true;
      setIsDragging(true);
    }

    const viewportH = Math.max(window.innerHeight, 320);
    const nextRatio = clampRatio(state.startRatio + deltaY / viewportH);
    state.latestRatio = nextRatio;
    onMoveY?.(nextRatio);
  };

  const finishDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    dragRef.current = null;
    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
    } catch {
      /* Safe cleanup */
    }

    if (state.moved) {
      setIsDragging(false);
      onCommitY?.(state.latestRatio);
      announce(state.latestRatio < state.startRatio ? '耳签已上移' : '耳签已下移');
    } else if (event.type === 'pointerup') {
      onOpen();
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const delta = event.key === 'ArrowUp' ? -KEY_STEP_RATIO : KEY_STEP_RATIO;
      const next = clampRatio(yRatio + delta);
      onMoveY?.(next);
      onCommitY?.(next);
      announce(event.key === 'ArrowUp' ? '耳签已上移' : '耳签已下移');
    }
  };

  const isRight = dockEdge === 'right';
  const clampedY = clampRatio(yRatio);
  const roundedClass = isRight
    ? 'rounded-l-2xl rounded-r-none border-r-0'
    : 'rounded-r-2xl rounded-l-none border-l-0';
  const peekTranslate = isRight
    ? 'translate-x-[6px] hover:translate-x-0 focus-visible:translate-x-0'
    : '-translate-x-[6px] hover:translate-x-0 focus-visible:translate-x-0';

  const containerClass = standalone
    ? 'fixed inset-0 flex items-center justify-center'
    : `fixed z-40 ${isRight ? 'right-0' : 'left-0'}`;

  return (
    <>
      <div
        className={containerClass}
        style={
          standalone
            ? undefined
            : {
                top: `${clampedY * 100}%`,
                transform: 'translateY(-50%)',
              }
        }
      >
        <button
          ref={buttonRef}
          type="button"
          onPointerEnter={handlePointerEnter}
          onPointerLeave={handlePointerLeave}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onKeyDown={handleKeyDown}
          onClick={(e) => {
            // Keyboard activation (Enter / Space) produces detail === 0
            if (e.detail === 0) onOpen();
          }}
          aria-label={`展开 EdgeNote 贴边抽屉，今日剩余 ${remainingCount} 项待办${
            triageCount > 0 ? `，另有 ${triageCount} 项待回顾` : ''
          }。按上下方向键或拖动可调整耳签位置。`}
          aria-expanded={isDrawerOpen}
          className={[
            'group relative flex flex-col items-center gap-2 overflow-hidden',
            'border border-en-border-strong/70 bg-en-surface py-3 px-2.5',
            'shadow-ear en-press select-none',
            roundedClass,
            standalone ? '' : peekTranslate,
            isDragging ? 'cursor-grabbing scale-[1.03]' : 'cursor-grab',
            isRight ? 'pl-3 pr-2' : 'pr-3 pl-2',
          ].join(' ')}
          style={{
            touchAction: 'none',
            WebkitUserSelect: 'none',
            transition: isDragging
              ? 'none'
              : 'transform 180ms var(--en-ease-tactile), box-shadow 180ms ease, background-color 160ms ease',
          }}
        >
          {/* Vibrant multi-color vertical book-tab strip */}
          <span
            aria-hidden="true"
            className={`absolute top-0 bottom-0 w-1.5 ${isRight ? 'right-0' : 'left-0'}`}
            style={{
              backgroundImage:
                'linear-gradient(180deg, var(--en-primary-vivid) 0%, var(--en-amber-vivid) 25%, var(--en-emerald-vivid) 52%, var(--en-sky-vivid) 76%, var(--en-violet-vivid) 100%)',
            }}
          />

          {/* Decorative mini layered bookmark icon */}
          <span className="transition-transform duration-150 group-hover:scale-110">
            <EarBookmarkIcon size={20} />
          </span>

          {/* Remaining count badge (or emerald check when clear) */}
          {remainingCount > 0 ? (
            <span
              className="flex min-w-[24px] min-h-[24px] items-center justify-center rounded-full px-1.5 text-xs font-bold leading-none border"
              style={{
                backgroundColor: 'var(--en-primary)',
                color: 'var(--en-primary-ink)',
                borderColor: 'var(--en-primary-border)',
                boxShadow: '0 0 12px color-mix(in oklab, var(--en-primary-vivid) 42%, transparent)',
              }}
            >
              {remainingCount > 99 ? '99+' : remainingCount}
            </span>
          ) : (
            <span
              className="flex h-6 w-6 items-center justify-center rounded-full border"
              style={{
                backgroundColor: 'var(--en-emerald-soft)',
                color: 'var(--en-emerald)',
                borderColor: 'var(--en-emerald-border)',
              }}
              aria-hidden="true"
            >
              <Check size={14} strokeWidth={2.8} />
            </span>
          )}

          {/* Optional warm amber triage dot */}
          {triageCount > 0 ? (
            <span
              className="flex items-center gap-0.5 rounded-full border px-1 py-0.5 text-[10px] font-semibold leading-none"
              style={{
                backgroundColor: 'var(--en-amber-soft)',
                color: 'var(--en-amber)',
                borderColor: 'var(--en-amber-border)',
              }}
            >
              <span>晨</span>
              <span>{triageCount}</span>
            </span>
          ) : null}

          {/* Vertical tactile brand label */}
          <span
            className="text-[10px] font-semibold tracking-widest text-en-muted group-hover:text-en-ink"
            style={{ writingMode: 'vertical-rl' }}
          >
            贴边
          </span>
        </button>
      </div>

      {/* Screen reader polite live region for position updates */}
      <div className="sr-only" aria-live="polite">
        {liveMessage}
      </div>
    </>
  );
}
