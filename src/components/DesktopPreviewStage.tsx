import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import {
  Calendar,
  Monitor,
  Moon,
  PanelLeft,
  PanelRight,
  RotateCcw,
  Sun,
} from 'lucide-react';
import { appIconUrl } from '../assets/manifest';
import {
  getWorkspaceSnapshot,
  onWorkspaceUpdated,
  resetMockWorkspace,
  toggleTaskDone,
  toggleTearOffSticky,
  updateEarPosition,
  updateLocalDeviceState,
  updatePreferences,
  updateTask,
} from '../lib/api';
import type { SceneKey } from '../lib/colors';
import { applyTheme, persistTheme } from '../lib/theme';
import type {
  DockEdge,
  StickyKind,
  StickyNote,
  Task,
  ThemeMode,
  WorkspaceSnapshot,
} from '../types';
import { ReportSparkleIcon } from './ColorIcons';
import { EarTab } from './EarTab';
import DrawerApp from '../views/DrawerApp';
import { StickyCard } from '../views/StickyApp';

interface StickyPos {
  x: number;
  y: number;
}

interface DraggableStickyWrapperProps {
  id: string;
  kind: StickyKind;
  task?: Task | null;
  note?: StickyNote | null;
  initialPos: StickyPos;
  onMove: (key: string, pos: StickyPos) => void;
  onCompleteTask: (id: string) => void | Promise<void>;
  onToggleSubtask: (task: Task, subId: string) => void | Promise<void>;
  onSaveFocusedSec: (taskId: string, sec: number) => void | Promise<void>;
  onUnpin: () => void | Promise<void>;
}

const STICKY_WIDTH = 248;

function clampStickyPos(x: number, y: number): StickyPos {
  const maxX = Math.max(12, window.innerWidth - STICKY_WIDTH - 12);
  const maxY = Math.max(64, window.innerHeight - 160);
  return {
    x: Math.max(12, Math.min(x, maxX)),
    y: Math.max(58, Math.min(y, maxY)),
  };
}

function DraggableSticky({
  id,
  kind,
  task,
  note,
  initialPos,
  onMove,
  onCompleteTask,
  onToggleSubtask,
  onSaveFocusedSec,
  onUnpin,
}: DraggableStickyWrapperProps) {
  const key = `${kind}:${id}`;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    setDragging(true);
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* Ignore */ }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    onMove(key, clampStickyPos(e.clientX - state.offsetX, e.clientY - state.offsetY));
  };

  const finishDrag = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (!dragRef.current || dragRef.current.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch { /* Ignore */ }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const step = 16;
    if (e.key === 'ArrowLeft') { e.preventDefault(); onMove(key, clampStickyPos(initialPos.x - step, initialPos.y)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); onMove(key, clampStickyPos(initialPos.x + step, initialPos.y)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); onMove(key, clampStickyPos(initialPos.x, initialPos.y - step)); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); onMove(key, clampStickyPos(initialPos.x, initialPos.y + step)); }
  };

  return (
    <div
      ref={containerRef}
      className="fixed z-30"
      style={{ left: `${initialPos.x}px`, top: `${initialPos.y}px`, width: `${STICKY_WIDTH}px` }}
    >
      <StickyCard
        kind={kind}
        task={task}
        note={note}
        onCompleteTask={onCompleteTask}
        onToggleSubtask={onToggleSubtask}
        onSaveFocusedSec={onSaveFocusedSec}
        onUnpin={onUnpin}
        dragHandleProps={{
          onPointerDown: handlePointerDown,
          onPointerMove: handlePointerMove,
          onPointerUp: finishDrag,
          onPointerCancel: finishDrag,
          onKeyDown: handleKeyDown,
          dragging,
        }}
      />
    </div>
  );
}

export function DesktopPreviewStage() {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerPinned, setDrawerPinned] = useState(false);
  const [activeScene, setActiveScene] = useState<SceneKey>('today');
  const [localEarY, setLocalEarY] = useState(0.38);
  const [stickyPositions, setStickyPositions] = useState<Record<string, StickyPos>>({});
  const [calendarSignal, setCalendarSignal] = useState(0);
  const [reportSignal, setReportSignal] = useState(0);

  const loadSnapshot = useCallback(async () => {
    const next = await getWorkspaceSnapshot();
    setSnapshot(next);
    setLocalEarY(next.deviceState.earTabYRatio);
    applyTheme(next.preferences.themePreset, next.preferences.themeMode);
  }, []);

  const handleSnapshotChange = useCallback((next: WorkspaceSnapshot) => {
    setSnapshot(next);
    setLocalEarY(next.deviceState.earTabYRatio);
  }, []);

  const handleSceneChange = useCallback((scene: SceneKey) => {
    setActiveScene(scene);
  }, []);

  useEffect(() => {
    void loadSnapshot();
    let dispose: (() => void) | null = null;
    void onWorkspaceUpdated(() => void loadSnapshot()).then((fn) => { dispose = fn; });
    return () => { dispose?.(); };
  }, [loadSnapshot]);

  const dockEdge: DockEdge = snapshot?.deviceState.dockEdge ?? 'right';
  const remainingToday = useMemo(
    () => (snapshot?.todayTasks ?? []).filter((t) => t.status === 'todo').length,
    [snapshot?.todayTasks]
  );

  const pinnedStickies = useMemo(() => {
    if (!snapshot) return [];
    const items: Array<{ kind: StickyKind; id: string; task?: Task; note?: StickyNote }> = [];
    for (const task of [...snapshot.todayTasks, ...snapshot.triageTasks, ...snapshot.inboxTasks]) {
      if (task.status === 'todo' && task.pinnedSticky) items.push({ kind: 'task', id: task.id, task });
    }
    for (const note of snapshot.notes) {
      if (note.pinnedSticky) items.push({ kind: 'note', id: note.id, note });
    }
    return items.slice(0, 3);
  }, [snapshot]);

  const handleMoveSticky = (key: string, pos: StickyPos) => {
    setStickyPositions((prev) => ({ ...prev, [key]: pos }));
  };

  const toggleDockEdge = async () => {
    const nextEdge: DockEdge = dockEdge === 'right' ? 'left' : 'right';
    await updateLocalDeviceState({ dockEdge: nextEdge });
    await loadSnapshot();
  };

  const cycleThemeMode = async () => {
    if (!snapshot) return;
    const order: ThemeMode[] = ['system', 'light', 'dark'];
    const nextMode = order[(order.indexOf(snapshot.preferences.themeMode) + 1) % order.length];
    persistTheme(snapshot.preferences.themePreset, nextMode);
    applyTheme(snapshot.preferences.themePreset, nextMode);
    await updatePreferences({ themeMode: nextMode });
    await loadSnapshot();
  };

  const handleResetDemo = () => {
    resetMockWorkspace();
    setStickyPositions({});
    setDrawerOpen(true);
    void loadSnapshot();
  };

  if (!snapshot) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-en-bg text-sm font-semibold text-en-muted">
        正在加载 EdgeNote 桌面预览…
      </div>
    );
  }

  const modeLabel: Record<ThemeMode, string> = {
    system: '跟随系统',
    light: '浅色',
    dark: '深色',
  };
  const ModeIcon =
    snapshot.preferences.themeMode === 'dark'
      ? Moon
      : snapshot.preferences.themeMode === 'light'
        ? Sun
        : Monitor;

  return (
    <div
      data-scene={activeScene}
      className="relative h-full w-full overflow-hidden en-dot-grid text-en-text"
    >
      {/* Clean modern slim glass toolbar (no dual theme preset toggle!) */}
      <nav
        aria-label="桌面预览控制栏"
        className="en-glass-bar fixed top-0 right-0 left-0 z-50 flex h-12 items-center justify-between gap-2 border-b border-en-border px-3"
      >
        <div className="flex min-w-0 items-center gap-2">
          <img
            src={appIconUrl}
            alt="EdgeNote"
            className="h-7 w-7 shrink-0 rounded-lg border border-en-border"
          />
          <span className="truncate text-xs font-extrabold tracking-tight text-en-text">
            EdgeNote
          </span>
          <span className="hidden sm:inline-flex items-center rounded-full border border-en-border bg-en-surface-subtle px-2 py-0.5 text-[10px] font-semibold text-en-text-secondary">
            桌面互动预览
          </span>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto">
          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => !prev)}
            className="en-press shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-bold"
            style={
              drawerOpen
                ? {
                    backgroundColor: 'var(--en-scene-soft)',
                    color: 'var(--en-scene-text)',
                    borderColor: 'var(--en-scene-border)',
                  }
                : {
                    backgroundColor: 'var(--en-surface)',
                    color: 'var(--en-text)',
                    borderColor: 'var(--en-border)',
                  }
            }
          >
            {drawerOpen ? '收起抽屉' : '展开抽屉'}
          </button>

          <button
            type="button"
            onClick={() => void toggleDockEdge()}
            className="en-press inline-flex shrink-0 items-center gap-1 rounded-lg border border-en-border bg-en-surface px-2 py-1 text-[11px] font-semibold text-en-text hover:bg-en-surface-subtle"
            title="切换左右停靠边"
          >
            {dockEdge === 'right' ? <PanelRight size={13} aria-hidden="true" /> : <PanelLeft size={13} aria-hidden="true" />}
            <span className="hidden md:inline">{dockEdge === 'right' ? '靠右' : '靠左'}</span>
          </button>

          <button
            type="button"
            onClick={() => void cycleThemeMode()}
            aria-label={`切换外观模式，当前${modeLabel[snapshot.preferences.themeMode]}`}
            className="en-press inline-flex shrink-0 items-center gap-1 rounded-lg border border-en-border bg-en-surface px-2.5 py-1 text-[11px] font-semibold text-en-text hover:bg-en-surface-subtle"
          >
            <ModeIcon size={12} aria-hidden="true" />
            <span>{modeLabel[snapshot.preferences.themeMode]}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDrawerOpen(true);
              setCalendarSignal((s) => s + 1);
            }}
            aria-label="打开日程日历"
            className="en-press hidden sm:inline-flex shrink-0 items-center gap-1 rounded-lg border border-en-border bg-en-surface px-2 py-1 text-[11px] font-semibold text-en-text-secondary hover:bg-en-surface-subtle hover:text-en-text"
          >
            <Calendar size={12} aria-hidden="true" />
            日历
          </button>

          <button
            type="button"
            onClick={() => {
              setDrawerOpen(true);
              setReportSignal((s) => s + 1);
            }}
            aria-label="打开日报"
            className="en-press hidden sm:inline-flex shrink-0 items-center gap-1 rounded-lg border border-en-border bg-en-surface px-2 py-1 text-[11px] font-semibold text-en-text-secondary hover:bg-en-surface-subtle hover:text-en-text"
          >
            <ReportSparkleIcon size={14} />
            日报
          </button>

          <button
            type="button"
            onClick={handleResetDemo}
            aria-label="重置示例数据"
            title="重置示例数据"
            className="en-press flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-en-border bg-en-surface text-en-muted hover:bg-en-surface-subtle hover:text-en-text"
          >
            <RotateCcw size={12} aria-hidden="true" />
          </button>
        </div>
      </nav>

      {/* Calm minimalist mock desktop document card (zero rainbow boxes inside!) */}
      <div
        className={[
          'flex h-full w-full items-center px-6 lg:px-8 pt-16 pb-8 transition-all duration-300',
          dockEdge === 'right'
            ? drawerOpen ? 'justify-start lg:pr-[430px]' : 'justify-center'
            : drawerOpen ? 'justify-end lg:pl-[430px]' : 'justify-center',
        ].join(' ')}
      >
        <section
          aria-label="示例工作桌面"
          className="hidden md:flex w-full max-w-[420px] flex-col gap-3 rounded-3xl border border-en-border bg-en-surface/85 p-6 shadow-card backdrop-blur-sm"
        >
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-en-border-strong" />
            <span className="h-2.5 w-2.5 rounded-full bg-en-border-strong" />
            <span className="h-2.5 w-2.5 rounded-full bg-en-border-strong" />
            <span className="ml-2 text-[11px] font-medium text-en-muted">
              Weekly_Review.md
            </span>
          </div>

          <h2 className="text-lg font-extrabold tracking-tight text-en-text">
            抬手就能记，用完就轻轻收起
          </h2>
          <p className="text-xs leading-relaxed text-en-text-secondary">
            让干净的桌面留给当下工作，把灵感、待办和彩色便利贴收纳在屏幕边缘。切换右侧「今日 / 收集箱 / 便签」，体验随场景流动的色彩与插画。
          </p>

          <ul className="divide-y divide-en-border border-t border-en-border pt-1 text-xs">
            {[
              { title: '拖动边缘耳签', desc: '收起抽屉后可上下拖动耳签，或用方向键微调' },
              { title: '智能解析短句', desc: '输入「明天 15:00 评审 #工作 !重要」自动拆解' },
              { title: '撕下彩色贴纸', desc: '最多 3 张便利贴常驻桌面，可随时拖拽和计时' },
              { title: '便签一行转待办', desc: '切到「便签」页，点每行右侧「待办」直接入今日' },
            ].map((tip) => (
              <li key={tip.title} className="flex items-baseline justify-between gap-3 py-2">
                <span className="shrink-0 font-semibold text-en-text">{tip.title}</span>
                <span className="text-right text-[11px] text-en-muted">{tip.desc}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>

      {/* Up to 3 draggable vivid Post-it desktop stickies */}
      {pinnedStickies.map((item, idx) => {
        const key = `${item.kind}:${item.id}`;
        const rawX =
          dockEdge === 'right'
            ? drawerOpen
              ? Math.max(24, Math.min(window.innerWidth - 428 - STICKY_WIDTH, 504 + idx * 20))
              : 40 + idx * 24
            : drawerOpen
              ? Math.min(
                  window.innerWidth - STICKY_WIDTH - 24,
                  Math.max(428, window.innerWidth - 452 - STICKY_WIDTH - 48 - idx * 20)
                )
              : Math.max(32, window.innerWidth - 300 - idx * 24);
        const pos = stickyPositions[key] ?? clampStickyPos(rawX, 96 + idx * 54);
        return (
          <DraggableSticky
            key={key}
            id={item.id}
            kind={item.kind}
            task={item.task}
            note={item.note}
            initialPos={pos}
            onMove={handleMoveSticky}
            onCompleteTask={async (taskId) => {
              await toggleTaskDone(taskId, snapshot.logicalToday);
              await loadSnapshot();
            }}
            onToggleSubtask={async (current, subId) => {
              const next = current.subtasks.map((s) =>
                s.id === subId ? { ...s, done: !s.done, updatedAt: new Date().toISOString() } : s
              );
              await updateTask({ id: current.id, subtasks: next });
              await loadSnapshot();
            }}
            onSaveFocusedSec={async (taskId, sec) => {
              await updateTask({ id: taskId, focusedSec: sec });
              await loadSnapshot();
            }}
            onUnpin={async () => {
              await toggleTearOffSticky(item.kind, item.id);
              await loadSnapshot();
            }}
          />
        );
      })}

      {/* Docked draggable EarTab synced with activeScene */}
      {!drawerOpen ? (
        <EarTab
          dockEdge={dockEdge}
          yRatio={localEarY}
          remainingCount={remainingToday}
          triageCount={snapshot.triageTasks.length}
          activeScene={activeScene}
          hoverToOpen={snapshot.deviceState.hoverToOpen}
          isDrawerOpen={drawerOpen}
          onOpen={() => setDrawerOpen(true)}
          onMoveY={setLocalEarY}
          onCommitY={async (ratio) => {
            await updateEarPosition(dockEdge, ratio);
          }}
        />
      ) : null}

      {/* Docked Drawer panel */}
      {drawerOpen ? (
        <div
          className={[
            'en-animate-pop-in fixed top-14 bottom-3 z-40 w-[min(392px,calc(100vw-20px))]',
            dockEdge === 'right' ? 'right-3' : 'left-3',
          ].join(' ')}
        >
          <DrawerApp
            embedded
            dockEdgeOverride={dockEdge}
            isPinned={drawerPinned}
            onTogglePin={() => setDrawerPinned((p) => !p)}
            onCollapse={() => setDrawerOpen(false)}
            externalCalendarSignal={calendarSignal}
            externalReportSignal={reportSignal}
            onSnapshotChange={handleSnapshotChange}
            onSceneChange={handleSceneChange}
          />
        </div>
      ) : null}
    </div>
  );
}
