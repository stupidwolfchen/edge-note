import { addDaysYmd, daysInMonth, formatYmd, getLocalTodayYmd, nextOccurrenceDate } from './nlp';
import { applyTheme, persistTheme } from './theme';
import type {
  CalendarDaySummary,
  CalendarMonthView,
  ConvertNoteLineInput,
  CreateTaskInput,
  DockEdge,
  DrawerState,
  IpcCommandName,
  LocalDeviceState,
  NoteColorTone,
  PasteNoteImageResult,
  ReportFormat,
  SearchResult,
  SearchWorkspaceInput,
  StickyKind,
  StickyNote,
  SyncConfigInput,
  SyncedPreferences,
  SyncReport,
  SyncStatus,
  Task,
  TaskBucket,
  TauriEventName,
  ToggleTaskDoneResult,
  ToggleTearOffResult,
  TriageAction,
  UpdateLocalDeviceStatePatch,
  UpdatePreferencesPatch,
  UpdateTaskPatch,
  UpsertNoteInput,
  WorkspaceSnapshot,
} from '../types';

export const MAX_STICKY_SOFT_CAP = 3;
export const MOCK_STORAGE_KEY = 'edgenote.mockWorkspace.v1';
export const MOCK_ASSET_STORAGE_KEY = 'edgenote.mockAssets.v1';
export const MOCK_ARCHIVE_STORAGE_KEY = 'edgenote.mockLastArchive.v1';

interface MockStoreData {
  tasks: Task[];
  notes: StickyNote[];
  preferences: SyncedPreferences;
  deviceState: LocalDeviceState;
  syncStatus: SyncStatus;
  drawerState: DrawerState;
}

const SAMPLE_PALETTE_SVG_DATA_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="168" viewBox="0 0 420 168">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#EFF6FF"/>
          <stop offset="50%" stop-color="#F5F3FF"/>
          <stop offset="100%" stop-color="#ECFDF5"/>
        </linearGradient>
        <linearGradient id="c1" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#60A5FA"/>
          <stop offset="100%" stop-color="#2563EB"/>
        </linearGradient>
        <linearGradient id="c2" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#5EEAD4"/>
          <stop offset="100%" stop-color="#0D9488"/>
        </linearGradient>
        <linearGradient id="c3" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#A78BFA"/>
          <stop offset="100%" stop-color="#7C3AED"/>
        </linearGradient>
        <linearGradient id="c4" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#FDE047"/>
          <stop offset="100%" stop-color="#F59E0B"/>
        </linearGradient>
        <linearGradient id="c5" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#FB923C"/>
          <stop offset="100%" stop-color="#F43F5E"/>
        </linearGradient>
      </defs>
      <rect width="420" height="168" rx="16" fill="url(#bg)"/>
      <rect x="24" y="40" width="66" height="96" rx="14" fill="url(#c1)"/>
      <rect x="100" y="28" width="66" height="108" rx="14" fill="url(#c2)"/>
      <rect x="176" y="48" width="66" height="88" rx="14" fill="url(#c3)"/>
      <rect x="252" y="34" width="66" height="102" rx="14" fill="url(#c4)"/>
      <rect x="328" y="44" width="66" height="92" rx="14" fill="url(#c5)"/>
      <circle cx="57" cy="64" r="9" fill="#FFFFFF" opacity="0.45"/>
      <circle cx="133" cy="52" r="9" fill="#FFFFFF" opacity="0.45"/>
      <circle cx="209" cy="72" r="9" fill="#FFFFFF" opacity="0.45"/>
      <circle cx="285" cy="58" r="9" fill="#FFFFFF" opacity="0.45"/>
      <circle cx="361" cy="68" r="9" fill="#FFFFFF" opacity="0.45"/>
    </svg>`
  );

const browserEmitter = new EventTarget();

export function isTauriEnv(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

async function tauriInvoke<T>(cmd: IpcCommandName, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

async function tauriListen<T>(
  event: TauriEventName,
  handler: (payload: T) => void
): Promise<() => void> {
  const { listen } = await import('@tauri-apps/api/event');
  return listen<T>(event, (evt) => handler(evt.payload));
}

function nowIso(): string {
  return new Date().toISOString();
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function computeLogicalToday(rolloverHour = 4, now: Date = new Date()): string {
  const adjusted = new Date(now.getTime());
  if (adjusted.getHours() < rolloverHour) {
    adjusted.setDate(adjusted.getDate() - 1);
  }
  return getLocalTodayYmd(adjusted);
}

function buildFieldMap(fields: string[], ts: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const field of fields) {
    out[field] = ts;
  }
  return out;
}

function createSeedData(): MockStoreData {
  const deviceId = 'browser-demo-device';
  const ts = nowIso();
  const today = computeLogicalToday(4);
  const yesterday = addDaysYmd(today, -1);

  const tasks: Task[] = [
    {
      id: 'task-seed-today-1',
      title: '准备周一产品评审彩排',
      notes: '重点演示边缘耳签拖拽、撕下小贴纸和深浅纸感主题切换',
      status: 'todo',
      bucket: 'scheduled',
      scheduledDate: today,
      dueTime: '14:30',
      priority: 'high',
      tags: ['工作', '评审'],
      recurrence: null,
      subtasks: [
        { id: 'sub-1', title: '确认 3 套示例数据卡片', done: true, sortOrder: 0, updatedAt: ts },
        { id: 'sub-2', title: '录一段 20 秒丝滑展开动图', done: false, sortOrder: 1, updatedAt: ts },
        { id: 'sub-3', title: '同步给设计同学核对色板', done: false, sortOrder: 2, updatedAt: ts },
      ],
      pinnedSticky: true,
      focusedSec: 900,
      sourceNoteId: null,
      sortOrder: 0,
      completedAt: null,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'scheduledDate', 'dueTime', 'priority', 'tags', 'pinnedSticky'], ts),
    },
    {
      id: 'task-seed-today-2',
      title: '买一束洋甘菊顺路取干洗',
      notes: null,
      status: 'todo',
      bucket: 'scheduled',
      scheduledDate: today,
      dueTime: '18:30',
      priority: 'normal',
      tags: ['生活', '顺路'],
      recurrence: null,
      subtasks: [],
      pinnedSticky: false,
      focusedSec: 0,
      sourceNoteId: null,
      sortOrder: 1,
      completedAt: null,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'scheduledDate', 'dueTime', 'tags'], ts),
    },
    {
      id: 'task-seed-today-3',
      title: '每日复盘并写下明日三件事',
      notes: '点开右上角彩虹图标即可一键复制日报',
      status: 'todo',
      bucket: 'scheduled',
      scheduledDate: today,
      dueTime: '21:00',
      priority: 'normal',
      tags: ['习惯', '复盘'],
      recurrence: { freq: 'daily' },
      subtasks: [],
      pinnedSticky: false,
      focusedSec: 0,
      sourceNoteId: null,
      sortOrder: 2,
      completedAt: null,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'scheduledDate', 'dueTime', 'recurrence', 'tags'], ts),
    },
    {
      id: 'task-seed-triage-1',
      title: '整理设计系统配色走查清单',
      notes: '核对浅色与深色模式下的标签对比度 >= 4.5:1',
      status: 'todo',
      bucket: 'scheduled',
      scheduledDate: yesterday,
      dueTime: '16:00',
      priority: 'high',
      tags: ['设计', '工作'],
      recurrence: null,
      subtasks: [],
      pinnedSticky: false,
      focusedSec: 0,
      sourceNoteId: null,
      sortOrder: 0,
      completedAt: null,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'scheduledDate', 'priority', 'tags'], ts),
    },
    {
      id: 'task-seed-triage-2',
      title: '回复小林周末露营装备消息',
      notes: null,
      status: 'todo',
      bucket: 'scheduled',
      scheduledDate: yesterday,
      dueTime: null,
      priority: 'normal',
      tags: ['社交'],
      recurrence: null,
      subtasks: [],
      pinnedSticky: false,
      focusedSec: 0,
      sourceNoteId: null,
      sortOrder: 1,
      completedAt: null,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'scheduledDate', 'tags'], ts),
    },
    {
      id: 'task-seed-inbox-1',
      title: '研究 WebDAV 坚果云增量同步频率限制',
      notes: '确认 PROPFIND 与 If-Match 的 412 重试间隔',
      status: 'todo',
      bucket: 'inbox',
      scheduledDate: null,
      dueTime: null,
      priority: 'normal',
      tags: ['灵感', '同步'],
      recurrence: null,
      subtasks: [],
      pinnedSticky: false,
      focusedSec: 0,
      sourceNoteId: null,
      sortOrder: 0,
      completedAt: null,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'bucket', 'tags'], ts),
    },
    {
      id: 'task-seed-inbox-2',
      title: '试做抹茶巴斯克蛋糕配方收藏',
      notes: null,
      status: 'todo',
      bucket: 'inbox',
      scheduledDate: null,
      dueTime: null,
      priority: 'normal',
      tags: ['生活', '下厨'],
      recurrence: null,
      subtasks: [],
      pinnedSticky: false,
      focusedSec: 0,
      sourceNoteId: null,
      sortOrder: 1,
      completedAt: null,
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'bucket', 'tags'], ts),
    },
  ];

  const notes: StickyNote[] = [
    {
      id: 'note-seed-1',
      title: '便签灵感 · 现代 vivid 色板',
      body: [
        '晴空蓝配清爽白底，作为今日视图的专注主色',
        '薄荷青绿给收集箱一种轻盈、随时落笔的呼吸感',
        '亮紫搭配柔雾渐变，让灵感便签自然跳脱出来',
        '记得把这组色卡截图贴到评审稿封面',
        '![](assets/seed-palette.svg)',
      ].join('\n'),
      tags: ['灵感', '设计'],
      colorTone: 'sand',
      pinnedInList: true,
      pinnedSticky: false,
      archived: false,
      attachments: ['seed-palette.svg'],
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'body', 'colorTone', 'tags'], ts),
    },
    {
      id: 'note-seed-2',
      title: '读书摘录与随手清单',
      body: [
        '“好工具应当像桌角的彩纸便利贴：抬手就能写，用完就轻轻收起。”',
        '- 整理本周阅读笔记并同步云盘',
        '- 给家里绿萝换到有晨光的窗台',
        '参考链接：https://tauri.app/v2/',
      ].join('\n'),
      tags: ['读书', '随笔'],
      colorTone: 'sage',
      pinnedInList: false,
      pinnedSticky: false,
      archived: false,
      attachments: [],
      createdAt: ts,
      updatedAt: ts,
      deletedAt: null,
      deviceId,
      fieldUpdatedAt: buildFieldMap(['title', 'body', 'colorTone', 'tags'], ts),
    },
  ];

  const preferences: SyncedPreferences = {
    themePreset: 'paper',
    themeMode: 'system',
    rolloverHour: 4,
    soundEnabled: true,
    reportFormat: 'markdown',
    updatedAt: ts,
    deviceId,
    fieldUpdatedAt: buildFieldMap(['themePreset', 'themeMode', 'rolloverHour', 'soundEnabled', 'reportFormat'], ts),
  };

  const deviceState: LocalDeviceState = {
    deviceId,
    syncBackend: 'local_only',
    syncFolderPath: null,
    webdavUrl: null,
    webdavUsername: null,
    dockEdge: 'right',
    earTabYRatio: 0.38,
    hoverToOpen: false,
    autostartEnabled: false,
    globalShortcut: 'Alt+N',
    onboardingDone: false,
    stickyWindowBounds: {},
  };

  const syncStatus: SyncStatus = {
    state: 'idle',
    lastSyncedAt: ts,
    message: '本地浏览器预览模式',
  };

  saveMockAssets({ 'seed-palette.svg': SAMPLE_PALETTE_SVG_DATA_URI });

  return {
    tasks,
    notes,
    preferences,
    deviceState,
    syncStatus,
    drawerState: 'open',
  };
}

function loadMockAssets(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(MOCK_ASSET_STORAGE_KEY);
    if (!raw) return { 'seed-palette.svg': SAMPLE_PALETTE_SVG_DATA_URI };
    return { 'seed-palette.svg': SAMPLE_PALETTE_SVG_DATA_URI, ...(JSON.parse(raw) as Record<string, string>) };
  } catch {
    return { 'seed-palette.svg': SAMPLE_PALETTE_SVG_DATA_URI };
  }
}

function saveMockAssets(map: Record<string, string>): void {
  try {
    window.localStorage.setItem(MOCK_ASSET_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* Ignore quota failures in restricted preview contexts */
  }
}

export function getMockAssetDataUrl(filename: string): string | null {
  const assets = loadMockAssets();
  return assets[filename] ?? null;
}

function loadMockStore(): MockStoreData {
  try {
    const raw = window.localStorage.getItem(MOCK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as MockStoreData;
      if (parsed && Array.isArray(parsed.tasks) && Array.isArray(parsed.notes)) {
        return parsed;
      }
    }
  } catch {
    /* Fall through to seed creation */
  }
  const seed = createSeedData();
  saveMockStore(seed);
  return seed;
}

function saveMockStore(store: MockStoreData): void {
  try {
    window.localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(store));
  } catch {
    /* Ignore storage errors */
  }
}

function emitBrowserEvent<T>(event: TauriEventName, payload: T): void {
  browserEmitter.dispatchEvent(new CustomEvent(event, { detail: payload }));
}

function computeTagCounts(tasks: Task[], notes: StickyNote[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const task of tasks) {
    if (task.deletedAt || task.status === 'dropped') continue;
    for (const tag of task.tags) {
      const clean = tag.replace(/^#+/, '').trim();
      if (!clean) continue;
      counts[clean] = (counts[clean] ?? 0) + 1;
    }
  }
  for (const note of notes) {
    if (note.deletedAt || note.archived) continue;
    for (const tag of note.tags) {
      const clean = tag.replace(/^#+/, '').trim();
      if (!clean) continue;
      counts[clean] = (counts[clean] ?? 0) + 1;
    }
  }
  return counts;
}

function sortTasksByOrder(a: Task, b: Task): number {
  if (a.status !== b.status) {
    if (a.status === 'todo') return -1;
    if (b.status === 'todo') return 1;
  }
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  return a.createdAt.localeCompare(b.createdAt);
}

function buildSnapshot(store: MockStoreData, logicalTodayOverride?: string): WorkspaceSnapshot {
  const logicalToday =
    logicalTodayOverride ?? computeLogicalToday(store.preferences.rolloverHour);
  const aliveTasks = store.tasks.filter((t) => !t.deletedAt && t.status !== 'dropped');

  const todayTasks = aliveTasks
    .filter((t) => t.bucket === 'scheduled' && t.scheduledDate === logicalToday)
    .sort(sortTasksByOrder);

  const triageTasks = aliveTasks
    .filter(
      (t) =>
        t.status === 'todo' &&
        t.bucket === 'scheduled' &&
        t.scheduledDate !== null &&
        t.scheduledDate < logicalToday
    )
    .sort((a, b) => (a.scheduledDate ?? '').localeCompare(b.scheduledDate ?? ''));

  const inboxTasks = aliveTasks
    .filter((t) => t.bucket === 'inbox')
    .sort(sortTasksByOrder);

  const notes = store.notes
    .filter((n) => !n.deletedAt && !n.archived)
    .sort((a, b) => {
      if (a.pinnedInList !== b.pinnedInList) return a.pinnedInList ? -1 : 1;
      return b.updatedAt.localeCompare(a.updatedAt);
    });

  return {
    logicalToday,
    todayTasks,
    triageTasks,
    inboxTasks,
    notes,
    tagCounts: computeTagCounts(store.tasks, store.notes),
    preferences: store.preferences,
    deviceState: store.deviceState,
    syncStatus: store.syncStatus,
  };
}

function countPinnedStickies(store: MockStoreData): number {
  const taskPins = store.tasks.filter((t) => !t.deletedAt && t.status === 'todo' && t.pinnedSticky).length;
  const notePins = store.notes.filter((n) => !n.deletedAt && !n.archived && n.pinnedSticky).length;
  return taskPins + notePins;
}

function formatReportText(
  tasks: Task[],
  startDate: string,
  endDate: string,
  format: ReportFormat
): string {
  const completed = tasks.filter(
    (t) =>
      !t.deletedAt &&
      t.status === 'done' &&
      ((t.completedAt && t.completedAt.slice(0, 10) >= startDate && t.completedAt.slice(0, 10) <= endDate) ||
        (t.scheduledDate && t.scheduledDate >= startDate && t.scheduledDate <= endDate))
  );
  const inProgress = tasks.filter(
    (t) =>
      !t.deletedAt &&
      t.status === 'todo' &&
      t.scheduledDate &&
      t.scheduledDate >= startDate &&
      t.scheduledDate <= endDate
  );

  const rangeLabel = startDate === endDate ? startDate : `${startDate} ~ ${endDate}`;
  if (format === 'plain') {
    const lines = [`【EdgeNote 日报】${rangeLabel}`, ''];
    lines.push(`已完成（${completed.length}）：`);
    if (completed.length === 0) {
      lines.push('  - 暂无已完成任务');
    } else {
      for (const t of completed) {
        const tagStr = t.tags.length ? ` [${t.tags.map((g) => `#${g}`).join(' ')}]` : '';
        lines.push(`  - [x] ${t.title}${tagStr}`);
      }
    }
    lines.push('');
    lines.push(`待推进（${inProgress.length}）：`);
    if (inProgress.length === 0) {
      lines.push('  - 全部清空啦');
    } else {
      for (const t of inProgress) {
        const timeStr = t.dueTime ? ` (${t.dueTime})` : '';
        lines.push(`  - [ ] ${t.title}${timeStr}`);
      }
    }
    return lines.join('\n');
  }

  const lines = [`## 工作小结（${rangeLabel}）`, ''];
  lines.push(`### 已完成（${completed.length}）`);
  if (completed.length === 0) {
    lines.push('- 暂无已完成任务');
  } else {
    for (const t of completed) {
      const tagStr = t.tags.length ? ` ${t.tags.map((g) => `\`#${g}\``).join(' ')}` : '';
      lines.push(`- [x] ${t.title}${tagStr}`);
    }
  }
  lines.push('');
  lines.push(`### 进行中 / 待办（${inProgress.length}）`);
  if (inProgress.length === 0) {
    lines.push('- 当期任务已全部收尾');
  } else {
    for (const t of inProgress) {
      const pri = t.priority === 'high' ? '**[重要]** ' : '';
      const timeStr = t.dueTime ? ` · ${t.dueTime}` : '';
      lines.push(`- [ ] ${pri}${t.title}${timeStr}`);
    }
  }
  return lines.join('\n');
}

export function resetMockWorkspace(): WorkspaceSnapshot {
  const seed = createSeedData();
  saveMockStore(seed);
  const snapshot = buildSnapshot(seed);
  emitBrowserEvent('workspace-updated', { reason: 'reset' });
  return snapshot;
}

/* ==========================================================================
   All 23 IPC Commands (Tauri invoke + persistent browser localStorage mock)
   ========================================================================== */

export async function getWorkspaceSnapshot(logicalToday?: string): Promise<WorkspaceSnapshot> {
  if (isTauriEnv()) {
    return tauriInvoke<WorkspaceSnapshot>('get_workspace_snapshot', {
      logicalToday: logicalToday ?? computeLogicalToday(),
    });
  }
  return buildSnapshot(loadMockStore(), logicalToday);
}

export async function searchWorkspace(input: SearchWorkspaceInput): Promise<SearchResult> {
  if (isTauriEnv()) {
    return tauriInvoke<SearchResult>('search_workspace', { ...input });
  }
  const store = loadMockStore();
  const q = input.query.trim().toLowerCase();
  const tag = input.tag ? input.tag.replace(/^#+/, '').trim().toLowerCase() : null;
  const includeArchive = Boolean(input.includeArchive);

  const tasks = store.tasks.filter((t) => {
    if (t.deletedAt) return false;
    if (!includeArchive && t.status === 'dropped') return false;
    if (tag && !t.tags.some((g) => g.toLowerCase() === tag)) return false;
    if (!q) return true;
    return (
      t.title.toLowerCase().includes(q) ||
      (t.notes ?? '').toLowerCase().includes(q) ||
      t.tags.some((g) => g.toLowerCase().includes(q)) ||
      t.subtasks.some((s) => s.title.toLowerCase().includes(q))
    );
  });

  const notes = store.notes.filter((n) => {
    if (n.deletedAt) return false;
    if (!includeArchive && n.archived) return false;
    if (tag && !n.tags.some((g) => g.toLowerCase() === tag)) return false;
    if (!q) return true;
    return (
      n.title.toLowerCase().includes(q) ||
      n.body.toLowerCase().includes(q) ||
      n.tags.some((g) => g.toLowerCase().includes(q))
    );
  });

  return { tasks, notes, totalCount: tasks.length + notes.length };
}

export async function getCalendarMonth(year: number, month: number): Promise<CalendarMonthView> {
  if (isTauriEnv()) {
    return tauriInvoke<CalendarMonthView>('get_calendar_month', { year, month });
  }
  const store = loadMockStore();
  const totalDays = daysInMonth(year, month);
  const days: Record<string, CalendarDaySummary> = {};

  for (let d = 1; d <= totalDays; d += 1) {
    const key = formatYmd(year, month, d);
    days[key] = {
      date: key,
      todoCount: 0,
      doneCount: 0,
      droppedCount: 0,
      highPriorityCount: 0,
      tasks: [],
    };
  }

  for (const task of store.tasks) {
    if (task.deletedAt || !task.scheduledDate) continue;
    const summary = days[task.scheduledDate];
    if (!summary) continue;
    summary.tasks.push(task);
    if (task.status === 'todo') summary.todoCount += 1;
    else if (task.status === 'done') summary.doneCount += 1;
    else summary.droppedCount += 1;
    if (task.priority === 'high' && task.status === 'todo') {
      summary.highPriorityCount += 1;
    }
  }

  return { year, month, days };
}

export async function createTask(input: CreateTaskInput): Promise<Task> {
  if (isTauriEnv()) {
    return tauriInvoke<Task>('create_task', { input });
  }
  const store = loadMockStore();
  const ts = nowIso();
  const bucket: TaskBucket = input.bucket ?? (input.scheduledDate ? 'scheduled' : 'inbox');
  const scheduledDate =
    bucket === 'scheduled'
      ? input.scheduledDate ?? computeLogicalToday(store.preferences.rolloverHour)
      : null;

  const siblings = store.tasks.filter((t) => !t.deletedAt && t.bucket === bucket);
  const maxOrder = siblings.reduce((m, t) => Math.max(m, t.sortOrder), -1);

  const task: Task = {
    id: generateId('task'),
    title: input.title.trim(),
    notes: input.notes ?? null,
    status: 'todo',
    bucket,
    scheduledDate,
    dueTime: input.dueTime ?? null,
    priority: input.priority ?? 'normal',
    tags: [...new Set((input.tags ?? []).map((t) => t.replace(/^#+/, '').trim()).filter(Boolean))],
    recurrence: input.recurrence ?? null,
    subtasks: (input.subtasks ?? []).map((sub, idx) => ({
      id: sub.id ?? generateId('sub'),
      title: sub.title,
      done: Boolean(sub.done),
      sortOrder: sub.sortOrder ?? idx,
      updatedAt: ts,
    })),
    pinnedSticky: Boolean(input.pinnedSticky),
    focusedSec: 0,
    sourceNoteId: input.sourceNoteId ?? null,
    sortOrder: maxOrder + 1,
    completedAt: null,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
    deviceId: store.deviceState.deviceId,
    fieldUpdatedAt: buildFieldMap(
      ['title', 'notes', 'status', 'bucket', 'scheduledDate', 'dueTime', 'priority', 'tags', 'recurrence', 'pinnedSticky'],
      ts
    ),
  };

  store.tasks.push(task);
  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'create_task', id: task.id });
  return task;
}

export async function updateTask(patch: UpdateTaskPatch): Promise<Task> {
  if (isTauriEnv()) {
    return tauriInvoke<Task>('update_task', { patch });
  }
  const store = loadMockStore();
  const idx = store.tasks.findIndex((t) => t.id === patch.id && !t.deletedAt);
  if (idx === -1) {
    throw new Error(`Task not found: ${patch.id}`);
  }
  const existing = store.tasks[idx];
  const ts = nowIso();
  const nextFieldUpdatedAt = { ...existing.fieldUpdatedAt };
  const next: Task = { ...existing, updatedAt: ts, deviceId: store.deviceState.deviceId };

  const applyField = <K extends keyof Task>(key: K, value: Task[K]) => {
    next[key] = value;
    nextFieldUpdatedAt[String(key)] = ts;
  };

  if (patch.title !== undefined) applyField('title', patch.title.trim());
  if (patch.notes !== undefined) applyField('notes', patch.notes);
  if (patch.status !== undefined) {
    applyField('status', patch.status);
    applyField('completedAt', patch.status === 'done' ? ts : null);
  }
  if (patch.bucket !== undefined) applyField('bucket', patch.bucket);
  if (patch.scheduledDate !== undefined) applyField('scheduledDate', patch.scheduledDate);
  if (patch.dueTime !== undefined) applyField('dueTime', patch.dueTime);
  if (patch.priority !== undefined) applyField('priority', patch.priority);
  if (patch.tags !== undefined) {
    applyField(
      'tags',
      [...new Set(patch.tags.map((t) => t.replace(/^#+/, '').trim()).filter(Boolean))]
    );
  }
  if (patch.recurrence !== undefined) applyField('recurrence', patch.recurrence);
  if (patch.subtasks !== undefined) applyField('subtasks', patch.subtasks);
  if (patch.pinnedSticky !== undefined) applyField('pinnedSticky', patch.pinnedSticky);
  if (patch.focusedSec !== undefined) applyField('focusedSec', patch.focusedSec);
  if (patch.sortOrder !== undefined) applyField('sortOrder', patch.sortOrder);

  next.fieldUpdatedAt = nextFieldUpdatedAt;
  store.tasks[idx] = next;
  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'update_task', id: next.id });
  return next;
}

export async function toggleTaskDone(
  id: string,
  logicalToday?: string
): Promise<ToggleTaskDoneResult> {
  if (isTauriEnv()) {
    return tauriInvoke<ToggleTaskDoneResult>('toggle_task_done', {
      id,
      logicalToday: logicalToday ?? computeLogicalToday(),
    });
  }
  const store = loadMockStore();
  const idx = store.tasks.findIndex((t) => t.id === id && !t.deletedAt);
  if (idx === -1) {
    throw new Error(`Task not found: ${id}`);
  }
  const existing = store.tasks[idx];
  const ts = nowIso();
  const today = logicalToday ?? computeLogicalToday(store.preferences.rolloverHour);
  const markingDone = existing.status !== 'done';

  const updated: Task = {
    ...existing,
    status: markingDone ? 'done' : 'todo',
    completedAt: markingDone ? ts : null,
    pinnedSticky: markingDone ? false : existing.pinnedSticky,
    updatedAt: ts,
    deviceId: store.deviceState.deviceId,
    fieldUpdatedAt: {
      ...existing.fieldUpdatedAt,
      status: ts,
      completedAt: ts,
      ...(markingDone ? { pinnedSticky: ts } : {}),
    },
  };
  store.tasks[idx] = updated;

  let nextOccurrence: Task | null = null;
  if (markingDone && existing.recurrence) {
    const baseDate = existing.scheduledDate ?? today;
    const nextDate = nextOccurrenceDate(baseDate, existing.recurrence, today);
    const alreadyExists = store.tasks.some(
      (t) =>
        !t.deletedAt &&
        t.status === 'todo' &&
        t.title === existing.title &&
        t.scheduledDate === nextDate &&
        t.recurrence?.freq === existing.recurrence?.freq
    );
    if (!alreadyExists) {
      nextOccurrence = {
        ...existing,
        id: generateId('task'),
        status: 'todo',
        bucket: 'scheduled',
        scheduledDate: nextDate,
        subtasks: existing.subtasks.map((s) => ({
          ...s,
          id: generateId('sub'),
          done: false,
          updatedAt: ts,
        })),
        pinnedSticky: false,
        focusedSec: 0,
        completedAt: null,
        createdAt: ts,
        updatedAt: ts,
        deviceId: store.deviceState.deviceId,
        fieldUpdatedAt: buildFieldMap(['title', 'status', 'scheduledDate', 'subtasks', 'recurrence'], ts),
      };
      store.tasks.push(nextOccurrence);
    }
  }

  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'toggle_task_done', id });
  return { task: updated, nextOccurrence };
}

export async function triageTask(
  id: string,
  action: TriageAction,
  targetDate?: string
): Promise<Task> {
  if (isTauriEnv()) {
    return tauriInvoke<Task>('triage_task', { id, action, targetDate });
  }
  const store = loadMockStore();
  const today = computeLogicalToday(store.preferences.rolloverHour);
  switch (action) {
    case 'today':
      return updateTask({ id, bucket: 'scheduled', scheduledDate: today, status: 'todo' });
    case 'inbox':
      return updateTask({ id, bucket: 'inbox', scheduledDate: null, status: 'todo' });
    case 'reschedule':
      return updateTask({
        id,
        bucket: 'scheduled',
        scheduledDate: targetDate ?? addDaysYmd(today, 1),
        status: 'todo',
      });
    case 'drop':
      return updateTask({ id, status: 'dropped', pinnedSticky: false });
  }
}

export async function reorderTasks(bucket: TaskBucket, orderedIds: string[]): Promise<void> {
  if (isTauriEnv()) {
    return tauriInvoke<void>('reorder_tasks', { bucket, orderedIds });
  }
  const store = loadMockStore();
  const ts = nowIso();
  const orderMap = new Map(orderedIds.map((id, index) => [id, index]));
  let remainderIdx = orderedIds.length;
  const remaining = store.tasks
    .filter((t) => !t.deletedAt && t.bucket === bucket && !orderMap.has(t.id))
    .sort(sortTasksByOrder);
  for (const task of remaining) {
    orderMap.set(task.id, remainderIdx);
    remainderIdx += 1;
  }
  for (let i = 0; i < store.tasks.length; i += 1) {
    const task = store.tasks[i];
    if (task.bucket !== bucket) continue;
    const nextOrder = orderMap.get(task.id);
    if (typeof nextOrder === 'number') {
      store.tasks[i] = {
        ...task,
        sortOrder: nextOrder,
        updatedAt: ts,
        fieldUpdatedAt: { ...task.fieldUpdatedAt, sortOrder: ts },
      };
    }
  }
  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'reorder_tasks', bucket });
}

export async function deleteTask(id: string): Promise<void> {
  if (isTauriEnv()) {
    return tauriInvoke<void>('delete_task', { id });
  }
  const store = loadMockStore();
  const idx = store.tasks.findIndex((t) => t.id === id);
  if (idx !== -1) {
    const ts = nowIso();
    store.tasks[idx] = {
      ...store.tasks[idx],
      deletedAt: ts,
      pinnedSticky: false,
      updatedAt: ts,
      fieldUpdatedAt: { ...store.tasks[idx].fieldUpdatedAt, deletedAt: ts },
    };
    saveMockStore(store);
    emitBrowserEvent('workspace-updated', { reason: 'delete_task', id });
  }
}

export async function upsertNote(input: UpsertNoteInput): Promise<StickyNote> {
  if (isTauriEnv()) {
    return tauriInvoke<StickyNote>('upsert_note', { input });
  }
  const store = loadMockStore();
  const ts = nowIso();

  if (input.id) {
    const idx = store.notes.findIndex((n) => n.id === input.id && !n.deletedAt);
    if (idx !== -1) {
      const existing = store.notes[idx];
      const next: StickyNote = {
        ...existing,
        title: input.title !== undefined ? input.title : existing.title,
        body: input.body !== undefined ? input.body : existing.body,
        tags:
          input.tags !== undefined
            ? [...new Set(input.tags.map((g) => g.replace(/^#+/, '').trim()).filter(Boolean))]
            : existing.tags,
        colorTone: input.colorTone !== undefined ? input.colorTone : existing.colorTone,
        pinnedInList: input.pinnedInList !== undefined ? input.pinnedInList : existing.pinnedInList,
        pinnedSticky: input.pinnedSticky !== undefined ? input.pinnedSticky : existing.pinnedSticky,
        archived: input.archived !== undefined ? input.archived : existing.archived,
        attachments: input.attachments !== undefined ? input.attachments : existing.attachments,
        updatedAt: ts,
        deviceId: store.deviceState.deviceId,
        fieldUpdatedAt: {
          ...existing.fieldUpdatedAt,
          ...(input.title !== undefined ? { title: ts } : {}),
          ...(input.body !== undefined ? { body: ts } : {}),
          ...(input.tags !== undefined ? { tags: ts } : {}),
          ...(input.colorTone !== undefined ? { colorTone: ts } : {}),
          ...(input.pinnedInList !== undefined ? { pinnedInList: ts } : {}),
          ...(input.pinnedSticky !== undefined ? { pinnedSticky: ts } : {}),
          ...(input.archived !== undefined ? { archived: ts } : {}),
          ...(input.attachments !== undefined ? { attachments: ts } : {}),
        },
      };
      store.notes[idx] = next;
      saveMockStore(store);
      emitBrowserEvent('workspace-updated', { reason: 'upsert_note', id: next.id });
      return next;
    }
  }

  const tone: NoteColorTone = input.colorTone ?? 'paper';
  const note: StickyNote = {
    id: input.id ?? generateId('note'),
    title: input.title ?? '新建便签',
    body: input.body ?? '',
    tags: [...new Set((input.tags ?? []).map((g) => g.replace(/^#+/, '').trim()).filter(Boolean))],
    colorTone: tone,
    pinnedInList: Boolean(input.pinnedInList),
    pinnedSticky: Boolean(input.pinnedSticky),
    archived: Boolean(input.archived),
    attachments: input.attachments ?? [],
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
    deviceId: store.deviceState.deviceId,
    fieldUpdatedAt: buildFieldMap(['title', 'body', 'tags', 'colorTone', 'pinnedInList', 'archived'], ts),
  };
  store.notes.unshift(note);
  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'upsert_note', id: note.id });
  return note;
}

export async function deleteNote(id: string): Promise<void> {
  if (isTauriEnv()) {
    return tauriInvoke<void>('delete_note', { id });
  }
  const store = loadMockStore();
  const idx = store.notes.findIndex((n) => n.id === id);
  if (idx !== -1) {
    const ts = nowIso();
    store.notes[idx] = {
      ...store.notes[idx],
      deletedAt: ts,
      pinnedSticky: false,
      updatedAt: ts,
      fieldUpdatedAt: { ...store.notes[idx].fieldUpdatedAt, deletedAt: ts },
    };
    saveMockStore(store);
    emitBrowserEvent('workspace-updated', { reason: 'delete_note', id });
  }
}

export async function pasteNoteImage(
  noteId: string,
  dataUrl?: string
): Promise<PasteNoteImageResult> {
  if (isTauriEnv()) {
    return tauriInvoke<PasteNoteImageResult>(
      'paste_note_image',
      dataUrl !== undefined ? { noteId, dataUrl } : { noteId }
    );
  }
  const filename = `mock-${Date.now().toString(16)}.svg`;
  const payloadUrl = dataUrl ?? SAMPLE_PALETTE_SVG_DATA_URI;
  const assets = loadMockAssets();
  assets[filename] = payloadUrl;
  saveMockAssets(assets);

  const markdownRef = `![](assets/${filename})`;
  const store = loadMockStore();
  const idx = store.notes.findIndex((n) => n.id === noteId && !n.deletedAt);
  if (idx !== -1) {
    const existing = store.notes[idx];
    const ts = nowIso();
    store.notes[idx] = {
      ...existing,
      body: existing.body ? `${existing.body}\n${markdownRef}` : markdownRef,
      attachments: [...new Set([...existing.attachments, filename])],
      updatedAt: ts,
      fieldUpdatedAt: { ...existing.fieldUpdatedAt, body: ts, attachments: ts },
    };
    saveMockStore(store);
    emitBrowserEvent('workspace-updated', { reason: 'paste_note_image', id: noteId });
  }
  return { noteId, filename, markdownRef, dataUrl: payloadUrl };
}

export async function convertNoteLineToTask(input: ConvertNoteLineInput): Promise<Task> {
  if (isTauriEnv()) {
    return tauriInvoke<Task>('convert_note_line_to_task', { ...input });
  }
  const cleaned = input.lineText.replace(/^[-*•\s]+/, '').trim();
  return createTask({
    title: cleaned,
    bucket: input.targetBucket,
    scheduledDate: input.targetBucket === 'scheduled' ? input.scheduledDate ?? computeLogicalToday() : null,
    dueTime: input.dueTime ?? null,
    priority: input.priority ?? 'normal',
    tags: input.tags ?? [],
    sourceNoteId: input.noteId,
  });
}

export async function setDrawerState(state: DrawerState): Promise<void> {
  if (isTauriEnv()) {
    return tauriInvoke<void>('set_drawer_state', { state });
  }
  const store = loadMockStore();
  store.drawerState = state;
  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'set_drawer_state', state });
}

export async function updateEarPosition(dockEdge: DockEdge, yRatio: number): Promise<void> {
  const clamped = Math.min(0.88, Math.max(0.12, yRatio));
  if (isTauriEnv()) {
    return tauriInvoke<void>('update_ear_position', { dockEdge, yRatio: clamped });
  }
  const store = loadMockStore();
  store.deviceState = { ...store.deviceState, dockEdge, earTabYRatio: clamped };
  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'update_ear_position' });
}

export async function toggleTearOffSticky(
  kind: StickyKind,
  id: string
): Promise<ToggleTearOffResult> {
  if (isTauriEnv()) {
    return tauriInvoke<ToggleTearOffResult>('toggle_tear_off_sticky', { kind, id });
  }
  const store = loadMockStore();
  const ts = nowIso();
  const activeCount = countPinnedStickies(store);

  if (kind === 'task') {
    const idx = store.tasks.findIndex((t) => t.id === id && !t.deletedAt);
    if (idx === -1) throw new Error(`Task not found: ${id}`);
    const current = store.tasks[idx];
    if (!current.pinnedSticky && activeCount >= MAX_STICKY_SOFT_CAP) {
      return {
        kind,
        id,
        pinnedSticky: false,
        activeCount,
        limitReached: true,
        message: '桌面贴纸最多同时钉住 3 张，先收回一张吧',
      };
    }
    const nextPinned = !current.pinnedSticky;
    store.tasks[idx] = {
      ...current,
      pinnedSticky: nextPinned,
      updatedAt: ts,
      fieldUpdatedAt: { ...current.fieldUpdatedAt, pinnedSticky: ts },
    };
    saveMockStore(store);
    emitBrowserEvent('workspace-updated', { reason: 'toggle_tear_off_sticky', kind, id });
    return {
      kind,
      id,
      pinnedSticky: nextPinned,
      activeCount: nextPinned ? activeCount + 1 : Math.max(0, activeCount - 1),
    };
  }

  const idx = store.notes.findIndex((n) => n.id === id && !n.deletedAt);
  if (idx === -1) throw new Error(`Note not found: ${id}`);
  const current = store.notes[idx];
  if (!current.pinnedSticky && activeCount >= MAX_STICKY_SOFT_CAP) {
    return {
      kind,
      id,
      pinnedSticky: false,
      activeCount,
      limitReached: true,
      message: '桌面贴纸最多同时钉住 3 张，先收回一张吧',
    };
  }
  const nextPinned = !current.pinnedSticky;
  store.notes[idx] = {
    ...current,
    pinnedSticky: nextPinned,
    updatedAt: ts,
    fieldUpdatedAt: { ...current.fieldUpdatedAt, pinnedSticky: ts },
  };
  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'toggle_tear_off_sticky', kind, id });
  return {
    kind,
    id,
    pinnedSticky: nextPinned,
    activeCount: nextPinned ? activeCount + 1 : Math.max(0, activeCount - 1),
  };
}

export async function generateReport(
  startDate: string,
  endDate: string,
  format: ReportFormat
): Promise<string> {
  if (isTauriEnv()) {
    return tauriInvoke<string>('generate_report', { startDate, endDate, format });
  }
  const store = loadMockStore();
  return formatReportText(store.tasks, startDate, endDate, format);
}

export async function configureSync(config: SyncConfigInput): Promise<SyncReport> {
  if (isTauriEnv()) {
    return tauriInvoke<SyncReport>('configure_sync', { config });
  }
  const store = loadMockStore();
  const ts = nowIso();
  store.deviceState = {
    ...store.deviceState,
    syncBackend: config.syncBackend,
    syncFolderPath: config.syncFolderPath ?? null,
    webdavUrl: config.webdavUrl ?? null,
    webdavUsername: config.webdavUsername ?? null,
  };
  store.syncStatus = {
    state: 'idle',
    lastSyncedAt: ts,
    message:
      config.syncBackend === 'local_only'
        ? '仅本机存储'
        : config.syncBackend === 'folder'
          ? '模拟目录同步已就绪'
          : '模拟 WebDAV 同步已连接',
  };
  saveMockStore(store);
  emitBrowserEvent('sync-status-changed', store.syncStatus);
  emitBrowserEvent('workspace-updated', { reason: 'configure_sync' });
  return {
    status: store.syncStatus,
    uploadedCount: 0,
    downloadedCount: 0,
    mergedCount: 0,
    conflictsAbsorbed: 0,
    errors: [],
  };
}

export async function triggerSyncNow(): Promise<SyncReport> {
  if (isTauriEnv()) {
    return tauriInvoke<SyncReport>('trigger_sync_now', {});
  }
  const store = loadMockStore();
  const ts = nowIso();
  store.syncStatus = { state: 'syncing', lastSyncedAt: store.syncStatus.lastSyncedAt, message: '同步中…' };
  emitBrowserEvent('sync-status-changed', store.syncStatus);

  store.syncStatus = {
    state: 'idle',
    lastSyncedAt: ts,
    message: '已与本地预览数据保持一致',
  };
  saveMockStore(store);
  emitBrowserEvent('sync-status-changed', store.syncStatus);
  return {
    status: store.syncStatus,
    uploadedCount: 0,
    downloadedCount: 0,
    mergedCount: 0,
    conflictsAbsorbed: 0,
    errors: [],
  };
}

export async function exportFullArchive(filePath: string): Promise<string> {
  if (isTauriEnv()) {
    return tauriInvoke<string>('export_full_archive', { filePath });
  }
  const store = loadMockStore();
  const payload = JSON.stringify({
    schema: { protocolVersion: 1, minAppVersion: '1.0.0' },
    exportedAt: nowIso(),
    filePath,
    data: store,
    assets: loadMockAssets(),
  });
  try {
    window.localStorage.setItem(MOCK_ARCHIVE_STORAGE_KEY, payload);
  } catch {
    /* Ignore quota failures */
  }
  return filePath || 'edgenote-backup.json';
}

export async function importFullArchive(filePath: string): Promise<WorkspaceSnapshot> {
  if (isTauriEnv()) {
    return tauriInvoke<WorkspaceSnapshot>('import_full_archive', { filePath });
  }
  const raw = window.localStorage.getItem(MOCK_ARCHIVE_STORAGE_KEY);
  if (!raw) {
    throw new Error('未找到可恢复的浏览器备份快照');
  }
  const parsed = JSON.parse(raw) as { data: MockStoreData; assets?: Record<string, string> };
  saveMockStore(parsed.data);
  if (parsed.assets) saveMockAssets(parsed.assets);
  emitBrowserEvent('workspace-updated', { reason: 'import_full_archive' });
  return buildSnapshot(parsed.data);
}

export async function updatePreferences(patch: UpdatePreferencesPatch): Promise<SyncedPreferences> {
  if (isTauriEnv()) {
    return tauriInvoke<SyncedPreferences>('update_preferences', { patch });
  }
  const store = loadMockStore();
  const ts = nowIso();
  const next: SyncedPreferences = {
    ...store.preferences,
    ...patch,
    updatedAt: ts,
    deviceId: store.deviceState.deviceId,
    fieldUpdatedAt: {
      ...store.preferences.fieldUpdatedAt,
      ...buildFieldMap(Object.keys(patch), ts),
    },
  };
  store.preferences = next;
  saveMockStore(store);

  if (patch.themePreset !== undefined || patch.themeMode !== undefined) {
    persistTheme(next.themePreset, next.themeMode);
    applyTheme(next.themePreset, next.themeMode);
  }

  emitBrowserEvent('workspace-updated', { reason: 'update_preferences' });
  return next;
}

export async function updateLocalDeviceState(
  patch: UpdateLocalDeviceStatePatch
): Promise<LocalDeviceState> {
  if (isTauriEnv()) {
    return tauriInvoke<LocalDeviceState>('update_local_device_state', { patch });
  }
  const store = loadMockStore();
  const next: LocalDeviceState = {
    ...store.deviceState,
    ...patch,
    earTabYRatio:
      patch.earTabYRatio !== undefined
        ? Math.min(0.88, Math.max(0.12, patch.earTabYRatio))
        : store.deviceState.earTabYRatio,
  };
  store.deviceState = next;
  saveMockStore(store);
  emitBrowserEvent('workspace-updated', { reason: 'update_local_device_state' });
  return next;
}

export async function setNativeDialogOpen(open: boolean): Promise<void> {
  if (isTauriEnv()) {
    await tauriInvoke<void>('set_native_dialog_open', { open });
  }
}

export async function isForegroundFullscreen(): Promise<boolean> {
  if (isTauriEnv()) {
    return tauriInvoke<boolean>('is_foreground_fullscreen');
  }
  return false;
}

/* ==========================================================================
   All 3 Tauri Events (with browser EventTarget + storage cross-tab fallback)
   ========================================================================== */

function listenBrowserEvent<T>(
  event: TauriEventName,
  handler: (payload: T) => void
): () => void {
  const onCustom = (evt: Event) => {
    handler((evt as CustomEvent<T>).detail);
  };
  browserEmitter.addEventListener(event, onCustom);

  const onStorage = (evt: StorageEvent) => {
    if (event === 'workspace-updated' && evt.key === MOCK_STORAGE_KEY) {
      handler({ reason: 'storage' } as unknown as T);
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  return () => {
    browserEmitter.removeEventListener(event, onCustom);
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage);
    }
  };
}

export function onWorkspaceUpdated(
  handler: (payload?: unknown) => void
): Promise<() => void> {
  if (isTauriEnv()) {
    return tauriListen<unknown>('workspace-updated', handler);
  }
  return Promise.resolve(listenBrowserEvent<unknown>('workspace-updated', handler));
}

export function onSyncStatusChanged(
  handler: (status: SyncStatus) => void
): Promise<() => void> {
  const normalize = (raw: SyncStatus & { status?: SyncStatus['state'] }): SyncStatus => ({
    state: raw.state ?? raw.status ?? 'idle',
    lastSyncedAt: raw.lastSyncedAt ?? null,
    message: raw.message ?? null,
  });

  if (isTauriEnv()) {
    return tauriListen<SyncStatus & { status?: SyncStatus['state'] }>(
      'sync-status-changed',
      (payload) => handler(normalize(payload))
    );
  }
  return Promise.resolve(
    listenBrowserEvent<SyncStatus & { status?: SyncStatus['state'] }>(
      'sync-status-changed',
      (payload) => handler(normalize(payload))
    )
  );
}

export function onDrawerFocusCapture(handler: () => void): Promise<() => void> {
  if (isTauriEnv()) {
    return tauriListen<unknown>('drawer-focus-capture', () => handler());
  }
  return Promise.resolve(listenBrowserEvent<unknown>('drawer-focus-capture', () => handler()));
}
