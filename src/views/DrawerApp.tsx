import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  ChevronLeft,
  ChevronRight,
  Pin,
  Search,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import {
  appIconUrl,
  sceneInboxUrl,
  sceneNotesUrl,
  sceneTodayUrl,
} from '../assets/manifest';
import {
  convertNoteLineToTask,
  createTask,
  deleteNote,
  deleteTask,
  getWorkspaceSnapshot,
  onDrawerFocusCapture,
  onSyncStatusChanged,
  onWorkspaceUpdated,
  pasteNoteImage,
  reorderTasks,
  searchWorkspace,
  setDrawerState,
  toggleTaskDone,
  toggleTearOffSticky,
  triageTask,
  updateLocalDeviceState,
  updateTask,
  upsertNote,
} from '../lib/api';
import { SCENE_META } from '../lib/colors';
import type { SceneKey } from '../lib/colors';
import { isImeKeyEvent } from '../lib/ime';
import { applyTheme } from '../lib/theme';
import type {
  CreateTaskInput,
  DockEdge,
  StickyNote,
  SyncStatus,
  Task,
  TaskBucket,
  TriageAction,
  UpsertNoteInput,
  WorkspaceSnapshot,
} from '../types';
import { CalendarModal } from '../components/CalendarModal';
import { CaptureBar } from '../components/CaptureBar';
import type { CaptureBarHandle, CaptureTab } from '../components/CaptureBar';
import {
  InboxTrayIcon,
  NotesPadIcon,
  ReportSparkleIcon,
  TodaySunCheckIcon,
} from '../components/ColorIcons';
import { NoteList } from '../components/NoteList';
import { ReportModal } from '../components/ReportModal';
import { SettingsPanel } from '../components/SettingsPanel';
import { TaskList } from '../components/TaskList';
import { TriageCard } from '../components/TriageCard';

export interface DrawerAppProps {
  embedded?: boolean;
  dockEdgeOverride?: DockEdge;
  isPinned?: boolean;
  onTogglePin?: () => void;
  onCollapse?: () => void;
  externalCalendarSignal?: number;
  externalReportSignal?: number;
  onSnapshotChange?: (snapshot: WorkspaceSnapshot) => void;
  onSceneChange?: (scene: SceneKey) => void;
}

const SCENE_ILLUSTRATIONS: Record<SceneKey, { src: string; alt: string }> = {
  today: { src: sceneTodayUrl, alt: '晨光太阳与蓝色对勾徽章插画' },
  inbox: { src: sceneInboxUrl, alt: '纸飞机飞入薄荷绿收纳盒插画' },
  notes: { src: sceneNotesUrl, alt: '叠放彩纸便签与紫色钢笔插画' },
};

export default function DrawerApp({
  embedded = false,
  dockEdgeOverride,
  isPinned: pinnedProp,
  onTogglePin,
  onCollapse,
  externalCalendarSignal = 0,
  externalReportSignal = 0,
  onSnapshotChange,
  onSceneChange,
}: DrawerAppProps) {
  const captureRef = useRef<CaptureBarHandle | null>(null);
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [activeTab, setActiveTab] = useState<CaptureTab>('today');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchResult, setSearchResult] = useState<{ tasks: Task[]; notes: StickyNote[] } | null>(null);
  const [localPinned, setLocalPinned] = useState(false);
  const [hintDismissed, setHintDismissed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const isPinned = pinnedProp ?? localPinned;
  const onSnapshotChangeRef = useRef(onSnapshotChange);
  onSnapshotChangeRef.current = onSnapshotChange;
  const onSceneChangeRef = useRef(onSceneChange);
  onSceneChangeRef.current = onSceneChange;

  // Sync active scene to documentElement & parent stage
  useEffect(() => {
    document.documentElement.dataset.scene = activeTab;
    onSceneChangeRef.current?.(activeTab);
  }, [activeTab]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  const loadSnapshot = useCallback(async () => {
    const next = await getWorkspaceSnapshot();
    setSnapshot(next);
    setSyncStatus(next.syncStatus);
    applyTheme(next.preferences.themePreset, next.preferences.themeMode);
    setRefreshKey((k) => k + 1);
    onSnapshotChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    void loadSnapshot();
    let disposeWs: (() => void) | null = null;
    let disposeSync: (() => void) | null = null;
    let disposeFocus: (() => void) | null = null;

    void onWorkspaceUpdated(() => void loadSnapshot()).then((fn) => { disposeWs = fn; });
    void onSyncStatusChanged((status) => setSyncStatus(status)).then((fn) => { disposeSync = fn; });
    void onDrawerFocusCapture(() => {
      setSettingsOpen(false);
      window.setTimeout(() => captureRef.current?.focus(), 20);
    }).then((fn) => { disposeFocus = fn; });

    return () => {
      disposeWs?.();
      disposeSync?.();
      disposeFocus?.();
    };
  }, [loadSnapshot]);

  useEffect(() => {
    if (externalCalendarSignal > 0) setCalendarOpen(true);
  }, [externalCalendarSignal]);

  useEffect(() => {
    if (externalReportSignal > 0) setReportOpen(true);
  }, [externalReportSignal]);

  const isFiltered = Boolean(searchQuery.trim() || selectedTag);
  useEffect(() => {
    if (!isFiltered) {
      setSearchResult(null);
      return;
    }
    let active = true;
    void searchWorkspace({ query: searchQuery, tag: selectedTag }).then((res) => {
      if (active) setSearchResult({ tasks: res.tasks, notes: res.notes });
    });
    return () => { active = false; };
  }, [isFiltered, searchQuery, selectedTag, refreshKey]);

  const handleCollapse = useCallback(() => {
    if (onCollapse) onCollapse();
    else void setDrawerState('ear');
  }, [onCollapse]);

  const handleTogglePin = useCallback(() => {
    if (onTogglePin) onTogglePin();
    else {
      setLocalPinned((prev) => {
        const next = !prev;
        void setDrawerState(next ? 'pinned' : 'open');
        return next;
      });
    }
  }, [onTogglePin]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (isImeKeyEvent(event)) return;
      if (document.querySelector('dialog[open]')) return;
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      if (!isPinned) handleCollapse();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPinned, settingsOpen, handleCollapse]);

  const dockEdge: DockEdge = dockEdgeOverride ?? snapshot?.deviceState.dockEdge ?? 'right';

  const todayStats = useMemo(() => {
    const list = snapshot?.todayTasks ?? [];
    const total = list.length;
    const done = list.filter((t) => t.status === 'done').length;
    return { total, done, remaining: total - done, pct: total > 0 ? Math.round((done / total) * 100) : 0 };
  }, [snapshot?.todayTasks]);

  const tagEntries = useMemo(() => {
    return Object.entries(snapshot?.tagCounts ?? {})
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 14);
  }, [snapshot?.tagCounts]);

  const visibleTodayTasks = useMemo(() => {
    if (!snapshot) return [];
    if (!isFiltered) return snapshot.todayTasks;
    return (searchResult?.tasks ?? []).filter(
      (t) => t.bucket === 'scheduled' && t.scheduledDate === snapshot.logicalToday
    );
  }, [snapshot, isFiltered, searchResult]);

  const visibleInboxTasks = useMemo(() => {
    if (!snapshot) return [];
    if (!isFiltered) return snapshot.inboxTasks;
    return (searchResult?.tasks ?? []).filter((t) => t.bucket === 'inbox');
  }, [snapshot, isFiltered, searchResult]);

  const visibleNotes = useMemo(() => {
    if (!snapshot) return [];
    if (!isFiltered) return snapshot.notes;
    return searchResult?.notes ?? [];
  }, [snapshot, isFiltered, searchResult]);

  const handleToggleTaskDone = async (taskId: string) => {
    const res = await toggleTaskDone(taskId, snapshot?.logicalToday);
    if (res.nextOccurrence) {
      notify(`已完成！已生成下次任务（${res.nextOccurrence.scheduledDate?.slice(5) ?? ''}）`);
    }
    await loadSnapshot();
  };

  const handleToggleSubtask = async (task: Task, subId: string) => {
    const next = task.subtasks.map((s) =>
      s.id === subId ? { ...s, done: !s.done, updatedAt: new Date().toISOString() } : s
    );
    await updateTask({ id: task.id, subtasks: next });
    await loadSnapshot();
  };

  const handleAddSubtask = async (task: Task, title: string) => {
    const next = [
      ...task.subtasks,
      {
        id: `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title,
        done: false,
        sortOrder: task.subtasks.length,
        updatedAt: new Date().toISOString(),
      },
    ];
    await updateTask({ id: task.id, subtasks: next });
    await loadSnapshot();
  };

  const handleDeleteSubtask = async (task: Task, subId: string) => {
    await updateTask({ id: task.id, subtasks: task.subtasks.filter((s) => s.id !== subId) });
    await loadSnapshot();
  };

  const handleToggleSticky = async (kind: 'task' | 'note', id: string) => {
    const res = await toggleTearOffSticky(kind, id);
    if (res.limitReached) notify(res.message ?? '桌面贴纸最多同时钉住 3 张，先收回一张吧');
    else notify(res.pinnedSticky ? '已撕下贴到桌面' : '已收回贴纸');
    await loadSnapshot();
  };

  const handleCreateTask = async (input: CreateTaskInput) => {
    await createTask(input);
    await loadSnapshot();
  };

  const handleCreateNote = async (input: UpsertNoteInput) => {
    await upsertNote(input);
    await loadSnapshot();
  };

  const handleTriage = async (taskId: string, action: TriageAction) => {
    await triageTask(taskId, action);
    const labelMap: Record<TriageAction, string> = {
      today: '已移入今日',
      inbox: '已收入收集箱',
      reschedule: '已改期到明天',
      drop: '已放弃该事项',
    };
    notify(labelMap[action]);
    await loadSnapshot();
  };

  const handleReorder = async (bucket: TaskBucket, orderedIds: string[]) => {
    await reorderTasks(bucket, orderedIds);
    await loadSnapshot();
  };

  const handleConvertLine = async (note: StickyNote, lineText: string) => {
    await convertNoteLineToTask({
      noteId: note.id,
      lineText,
      targetBucket: 'scheduled',
      scheduledDate: snapshot?.logicalToday,
      tags: note.tags,
    });
    notify('已转为今日待办');
    await loadSnapshot();
  };

  if (!snapshot) {
    return (
      <div className="flex h-full w-full items-center justify-center rounded-drawer border border-en-border bg-en-surface text-xs font-semibold text-en-muted shadow-drawer">
        正在展开 EdgeNote…
      </div>
    );
  }

  const showAutostartHint =
    !hintDismissed &&
    (!snapshot.deviceState.onboardingDone || !snapshot.deviceState.autostartEnabled);
  const effectiveSyncStatus = syncStatus ?? snapshot.syncStatus;
  const sceneMeta = SCENE_META[activeTab];
  const sceneArt = SCENE_ILLUSTRATIONS[activeTab];

  const tabs: Array<{
    key: CaptureTab;
    label: string;
    count: number;
    icon: typeof TodaySunCheckIcon;
  }> = [
    { key: 'today', label: '今日', count: todayStats.remaining, icon: TodaySunCheckIcon },
    { key: 'inbox', label: '收集箱', count: snapshot.inboxTasks.filter((t) => t.status === 'todo').length, icon: InboxTrayIcon },
    { key: 'notes', label: '便签', count: snapshot.notes.length, icon: NotesPadIcon },
  ];

  const shortToday = `${Number(snapshot.logicalToday.slice(5, 7))}月${Number(
    snapshot.logicalToday.slice(8, 10)
  )}日`;

  return (
    <div
      data-scene={activeTab}
      className="relative flex h-full w-full flex-col overflow-hidden rounded-drawer border border-en-border bg-en-bg text-en-text shadow-drawer"
    >
      {/* Ultra-clean slim header */}
      <header className="shrink-0 border-b border-en-border bg-en-surface px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <img
              src={appIconUrl}
              alt="EdgeNote 应用图标"
              className="h-7 w-7 shrink-0 rounded-lg border border-en-border"
            />
            <h1 className="truncate text-sm font-extrabold tracking-tight text-en-text">
              EdgeNote
            </h1>
            <span className="shrink-0 rounded-full border border-en-border bg-en-surface-subtle px-2 py-0.5 text-[10px] font-semibold leading-none text-en-text-secondary tabular-nums">
              {shortToday}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => setCalendarOpen(true)}
              aria-label="打开日程日历"
              title="日程日历"
              className="en-press flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-en-text-secondary hover:bg-en-surface-subtle hover:text-en-text"
            >
              <Calendar size={15} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={() => setReportOpen(true)}
              aria-label="生成日报与周报"
              title="日报 / 周报"
              className="en-press flex h-7 w-7 items-center justify-center rounded-lg border border-transparent hover:bg-en-surface-subtle"
            >
              <ReportSparkleIcon size={17} />
            </button>

            <button
              type="button"
              aria-pressed={isPinned}
              onClick={handleTogglePin}
              aria-label={isPinned ? '取消固定抽屉' : '固定展开抽屉'}
              title={isPinned ? '取消固定' : '固定展开'}
              className="en-press flex h-7 w-7 items-center justify-center rounded-lg border"
              style={
                isPinned
                  ? {
                      backgroundColor: 'var(--en-scene-soft)',
                      color: 'var(--en-scene-text)',
                      borderColor: 'var(--en-scene-border)',
                    }
                  : {
                      backgroundColor: 'transparent',
                      color: 'var(--en-text-secondary)',
                      borderColor: 'transparent',
                    }
              }
            >
              <Pin size={14} fill={isPinned ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>

            <button
              type="button"
              aria-pressed={settingsOpen}
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-label="打开偏好设置"
              title="偏好设置"
              className="en-press flex h-7 w-7 items-center justify-center rounded-lg border"
              style={
                settingsOpen
                  ? {
                      backgroundColor: 'var(--en-scene-soft)',
                      color: 'var(--en-scene-text)',
                      borderColor: 'var(--en-scene-border)',
                    }
                  : {
                      backgroundColor: 'transparent',
                      color: 'var(--en-text-secondary)',
                      borderColor: 'transparent',
                    }
              }
            >
              <Settings size={15} aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={handleCollapse}
              aria-label="收起到边缘耳签"
              title="收起到耳签 (Esc)"
              className="en-press flex h-7 w-7 items-center justify-center rounded-lg border border-transparent text-en-muted hover:bg-en-surface-subtle hover:text-en-text"
            >
              {dockEdge === 'right' ? <ChevronRight size={16} aria-hidden="true" /> : <ChevronLeft size={16} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>

      {/* Scene-Synced 60px Illustrated Banner + Tabs + Search/Tags */}
      {!settingsOpen ? (
        <div className="shrink-0 space-y-2.5 px-3 pt-2.5">
          {/* 60px Compact Illustrated Scene Banner (transparent floating art!) */}
          <div className="en-scene-banner relative flex min-h-[64px] items-center justify-between gap-2 overflow-hidden rounded-2xl px-3.5 py-2 transition-all duration-300">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2">
                <h2 className="text-[14px] font-extrabold tracking-tight" style={{ color: 'var(--en-scene-text)' }}>
                  {sceneMeta.label}
                </h2>
                {activeTab === 'today' ? (
                  <span className="rounded-full bg-en-surface/80 px-2 py-0.5 text-[10px] font-bold text-en-text-secondary tabular-nums">
                    已完成 {todayStats.done}/{todayStats.total}
                  </span>
                ) : activeTab === 'inbox' ? (
                  <span className="rounded-full bg-en-surface/80 px-2 py-0.5 text-[10px] font-bold text-en-text-secondary tabular-nums">
                    待整理 {tabs[1].count}
                  </span>
                ) : (
                  <span className="rounded-full bg-en-surface/80 px-2 py-0.5 text-[10px] font-bold text-en-text-secondary tabular-nums">
                    {tabs[2].count} 张便签
                  </span>
                )}
              </div>

              {activeTab === 'today' ? (
                <div
                  className="h-1.5 w-full max-w-[180px] overflow-hidden rounded-full bg-en-surface/80"
                  role="progressbar"
                  aria-label="今日任务完成进度"
                  aria-valuenow={todayStats.done}
                  aria-valuemin={0}
                  aria-valuemax={Math.max(todayStats.total, 1)}
                >
                  <div
                    className="h-full rounded-full en-progress-rainbow transition-all duration-300"
                    style={{ width: `${todayStats.total === 0 ? 0 : Math.max(todayStats.pct, 6)}%` }}
                  />
                </div>
              ) : (
                <p className="truncate text-[11px] font-medium text-en-text-secondary">
                  {sceneMeta.subtitle}
                </p>
              )}
            </div>

            <img
              src={sceneArt.src}
              alt={sceneArt.alt}
              className="pointer-events-none h-14 w-auto shrink-0 select-none object-contain"
            />
          </div>

          {/* Clean 3-tab segmented bar */}
          <div
            role="tablist"
            aria-label="工作区视图"
            className="grid grid-cols-3 gap-1 rounded-2xl border border-en-border bg-en-surface p-1 shadow-sm"
          >
            {tabs.map((tab) => {
              const active = activeTab === tab.key;
              const Icon = tab.icon;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.key)}
                  className="en-tab-pill flex min-h-[34px] items-center justify-center gap-1 rounded-xl border px-1.5 py-1 text-xs font-bold"
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--en-scene-soft)',
                          color: 'var(--en-scene-text)',
                          borderColor: 'var(--en-scene-border)',
                        }
                      : {
                          backgroundColor: 'transparent',
                          color: 'var(--en-text-secondary)',
                          borderColor: 'transparent',
                        }
                  }
                >
                  <Icon size={16} />
                  <span>{tab.label}</span>
                  <span
                    className="inline-flex min-w-[18px] items-center justify-center rounded-full px-1 py-0.5 text-[10px] font-bold leading-none tabular-nums"
                    style={
                      active
                        ? { backgroundColor: 'var(--en-surface)', color: 'var(--en-scene-text)' }
                        : { backgroundColor: 'var(--en-surface-subtle)', color: 'var(--en-muted)' }
                    }
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Search + calm neutral monochrome #tag chips */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 rounded-xl border border-en-border bg-en-surface px-2.5 py-1.5 focus-within:border-[color:var(--en-scene-vivid)]">
              <Search size={13} className="shrink-0 text-en-muted" aria-hidden="true" />
              <label htmlFor="edgenote-search" className="sr-only">
                搜索待办或便签
              </label>
              <input
                id="edgenote-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索待办、便签或 #标签…"
                className="min-w-0 flex-1 bg-transparent text-xs text-en-text placeholder:text-en-muted focus:outline-none"
              />
              {searchQuery || selectedTag ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedTag(null);
                  }}
                  aria-label="清除搜索和标签筛选"
                  className="flex h-5 w-5 items-center justify-center rounded-full text-en-muted hover:bg-en-surface-subtle hover:text-en-text"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {tagEntries.length > 0 ? (
              <div
                className="en-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5"
                role="group"
                aria-label="按标签筛选"
              >
                {tagEntries.map(([tag, count]) => {
                  const active = selectedTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedTag((curr) => (curr === tag ? null : tag))}
                      className="en-press shrink-0 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium leading-tight"
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--en-scene-soft)',
                              color: 'var(--en-scene-text)',
                              borderColor: 'var(--en-scene-border)',
                            }
                          : {
                              backgroundColor: 'var(--en-surface-subtle)',
                              color: 'var(--en-text-secondary)',
                              borderColor: 'var(--en-border)',
                            }
                      }
                    >
                      <span>#{tag}</span>
                      <span className="opacity-70 tabular-nums">{count}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>

          {showAutostartHint ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-en-border bg-en-surface px-2.5 py-2 text-[11px] text-en-text-secondary">
              <div className="flex min-w-0 items-center gap-1.5">
                <Sparkles size={13} className="shrink-0" style={{ color: 'var(--en-scene-text)' }} aria-hidden="true" />
                <span className="truncate font-medium">开启开机驻留，桌边耳签随时待命</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={async () => {
                    await updateLocalDeviceState({ autostartEnabled: true, onboardingDone: true });
                    notify('已开启开机自动驻留');
                    await loadSnapshot();
                  }}
                  className="en-press en-btn-primary rounded-lg px-2 py-0.5 text-[10.5px] font-bold"
                >
                  开启
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setHintDismissed(true);
                    await updateLocalDeviceState({ onboardingDone: true });
                  }}
                  aria-label="忽略提示"
                  className="flex h-5 w-5 items-center justify-center rounded-full text-en-muted hover:bg-en-surface-subtle hover:text-en-text"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Main scrollable content */}
      <main className="en-scroll flex-1 px-3 py-2.5">
        {settingsOpen ? (
          <SettingsPanel
            preferences={snapshot.preferences}
            deviceState={snapshot.deviceState}
            syncStatus={effectiveSyncStatus}
            onBack={() => setSettingsOpen(false)}
            onNotify={notify}
            onReload={loadSnapshot}
          />
        ) : activeTab === 'today' ? (
          <>
            {!isFiltered ? <TriageCard tasks={snapshot.triageTasks} onTriage={handleTriage} /> : null}
            <TaskList
              mode="today"
              tasks={visibleTodayTasks}
              isFiltered={isFiltered}
              onToggleDone={handleToggleTaskDone}
              onToggleSubtask={handleToggleSubtask}
              onAddSubtask={handleAddSubtask}
              onDeleteSubtask={handleDeleteSubtask}
              onToggleSticky={(id) => handleToggleSticky('task', id)}
              onDeleteTask={async (id) => {
                await deleteTask(id);
                await loadSnapshot();
              }}
              onReorder={handleReorder}
            />
          </>
        ) : activeTab === 'inbox' ? (
          <TaskList
            mode="inbox"
            tasks={visibleInboxTasks}
            isFiltered={isFiltered}
            onToggleDone={handleToggleTaskDone}
            onToggleSubtask={handleToggleSubtask}
            onAddSubtask={handleAddSubtask}
            onDeleteSubtask={handleDeleteSubtask}
            onToggleSticky={(id) => handleToggleSticky('task', id)}
            onDeleteTask={async (id) => {
              await deleteTask(id);
              await loadSnapshot();
            }}
            onReorder={handleReorder}
          />
        ) : (
          <NoteList
            notes={visibleNotes}
            isFiltered={isFiltered}
            onUpsertNote={handleCreateNote}
            onDeleteNote={async (id) => {
              await deleteNote(id);
              await loadSnapshot();
            }}
            onToggleSticky={(id) => handleToggleSticky('note', id)}
            onPasteImage={async (noteId, dataUrl) => {
              await pasteNoteImage(noteId, dataUrl);
              notify('已插入图片附件');
              await loadSnapshot();
            }}
            onConvertLine={handleConvertLine}
          />
        )}
      </main>

      {!settingsOpen ? (
        <CaptureBar
          ref={captureRef}
          activeTab={activeTab}
          logicalToday={snapshot.logicalToday}
          onCreateTask={handleCreateTask}
          onCreateNote={handleCreateNote}
        />
      ) : null}

      {toast ? (
        <div
          role="status"
          aria-live="polite"
          className="en-animate-pop-in pointer-events-none fixed bottom-24 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full border border-en-border-strong bg-en-surface px-3 py-1.5 text-xs font-bold text-en-text shadow-soft-pop"
          style={embedded ? { position: 'absolute', bottom: settingsOpen ? '16px' : '92px' } : undefined}
        >
          {toast}
        </div>
      ) : null}

      <CalendarModal
        open={calendarOpen}
        logicalToday={snapshot.logicalToday}
        refreshKey={refreshKey}
        onClose={() => setCalendarOpen(false)}
        onToggleDone={handleToggleTaskDone}
        onCreateTask={handleCreateTask}
      />

      <ReportModal
        open={reportOpen}
        logicalToday={snapshot.logicalToday}
        defaultFormat={snapshot.preferences.reportFormat}
        onClose={() => setReportOpen(false)}
      />
    </div>
  );
}
