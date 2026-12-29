export type TaskStatus = 'todo' | 'done' | 'dropped';
export type TaskBucket = 'inbox' | 'scheduled';
export type TaskPriority = 'normal' | 'high';
export type RecurrenceFreq = 'daily' | 'weekdays' | 'weekly' | 'monthly';
export type NoteColorTone = 'paper' | 'sage' | 'sand' | 'mist';
export type ThemePreset = 'paper' | 'celadon';
export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';
export type ReportFormat = 'markdown' | 'plain';
export type SyncBackend = 'local_only' | 'folder' | 'webdav';
export type DockEdge = 'left' | 'right';
export type DrawerState = 'ear' | 'open' | 'pinned';
export type TriageAction = 'today' | 'inbox' | 'reschedule' | 'drop';
export type SyncState = 'idle' | 'syncing' | 'error';
export type StickyKind = 'task' | 'note';

export interface StickyWindowBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  /** 0 (Sun) .. 6 (Sat) */
  weekdays?: number[];
  /** 1 .. 31; clamped to last day of shorter months */
  dayOfMonth?: number;
}

export interface Subtask {
  id: string;
  title: string;
  done: boolean;
  sortOrder: number;
  updatedAt: string;
}

export interface Task {
  id: string;
  title: string;
  notes: string | null;
  status: TaskStatus;
  bucket: TaskBucket;
  scheduledDate: string | null;
  dueTime: string | null;
  priority: TaskPriority;
  tags: string[];
  recurrence: RecurrenceRule | null;
  subtasks: Subtask[];
  pinnedSticky: boolean;
  focusedSec: number;
  sourceNoteId: string | null;
  sortOrder: number;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  deviceId: string;
  fieldUpdatedAt: Record<string, string>;
}

export interface StickyNote {
  id: string;
  title: string;
  body: string;
  tags: string[];
  colorTone: NoteColorTone;
  pinnedInList: boolean;
  pinnedSticky: boolean;
  archived: boolean;
  attachments: string[];
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  deviceId: string;
  fieldUpdatedAt: Record<string, string>;
}

export interface SyncedPreferences {
  themePreset: ThemePreset;
  themeMode: ThemeMode;
  rolloverHour: number;
  soundEnabled: boolean;
  reportFormat: ReportFormat;
  updatedAt: string;
  deviceId: string;
  fieldUpdatedAt: Record<string, string>;
}

export interface LocalDeviceState {
  deviceId: string;
  syncBackend: SyncBackend;
  syncFolderPath: string | null;
  webdavUrl: string | null;
  webdavUsername: string | null;
  dockEdge: DockEdge;
  earTabYRatio: number;
  hoverToOpen: boolean;
  autostartEnabled: boolean;
  globalShortcut: string;
  onboardingDone: boolean;
  stickyWindowBounds: Record<string, StickyWindowBounds>;
}

export interface SyncStatus {
  state: SyncState;
  lastSyncedAt: string | null;
  message: string | null;
}

export interface WorkspaceSnapshot {
  logicalToday: string;
  todayTasks: Task[];
  triageTasks: Task[];
  inboxTasks: Task[];
  notes: StickyNote[];
  tagCounts: Record<string, number>;
  preferences: SyncedPreferences;
  deviceState: LocalDeviceState;
  syncStatus: SyncStatus;
}

export interface CreateSubtaskInput {
  id?: string;
  title: string;
  done?: boolean;
  sortOrder?: number;
}

export interface CreateTaskInput {
  title: string;
  notes?: string | null;
  bucket?: TaskBucket;
  scheduledDate?: string | null;
  dueTime?: string | null;
  priority?: TaskPriority;
  tags?: string[];
  recurrence?: RecurrenceRule | null;
  subtasks?: CreateSubtaskInput[];
  pinnedSticky?: boolean;
  sourceNoteId?: string | null;
}

export interface UpdateTaskPatch {
  id: string;
  title?: string;
  notes?: string | null;
  status?: TaskStatus;
  bucket?: TaskBucket;
  scheduledDate?: string | null;
  dueTime?: string | null;
  priority?: TaskPriority;
  tags?: string[];
  recurrence?: RecurrenceRule | null;
  subtasks?: Subtask[];
  pinnedSticky?: boolean;
  focusedSec?: number;
  sortOrder?: number;
}

export interface ToggleTaskDoneResult {
  task: Task;
  nextOccurrence: Task | null;
}

export interface UpsertNoteInput {
  id?: string;
  title?: string;
  body?: string;
  tags?: string[];
  colorTone?: NoteColorTone;
  pinnedInList?: boolean;
  pinnedSticky?: boolean;
  archived?: boolean;
  attachments?: string[];
}

export interface PasteNoteImageResult {
  noteId: string;
  filename: string;
  markdownRef: string;
  dataUrl?: string;
}

export interface ConvertNoteLineInput {
  noteId: string;
  lineText: string;
  targetBucket: TaskBucket;
  scheduledDate?: string | null;
  dueTime?: string | null;
  priority?: TaskPriority;
  tags?: string[];
}

export interface SearchWorkspaceInput {
  query: string;
  tag?: string | null;
  includeArchive?: boolean;
}

export interface SearchResult {
  tasks: Task[];
  notes: StickyNote[];
  totalCount: number;
}

export interface CalendarDaySummary {
  date: string;
  todoCount: number;
  doneCount: number;
  droppedCount: number;
  highPriorityCount: number;
  tasks: Task[];
}

export interface CalendarMonthView {
  year: number;
  month: number;
  days: Record<string, CalendarDaySummary>;
}

export interface ToggleTearOffResult {
  kind: StickyKind;
  id: string;
  pinnedSticky: boolean;
  activeCount: number;
  limitReached?: boolean;
  message?: string | null;
}

export interface SyncConfigInput {
  syncBackend: SyncBackend;
  syncFolderPath?: string | null;
  webdavUrl?: string | null;
  webdavUsername?: string | null;
  webdavPassword?: string | null;
}

export interface SyncReport {
  status: SyncStatus;
  uploadedCount: number;
  downloadedCount: number;
  mergedCount: number;
  conflictsAbsorbed: number;
  errors: string[];
}

export interface UpdatePreferencesPatch {
  themePreset?: ThemePreset;
  themeMode?: ThemeMode;
  rolloverHour?: number;
  soundEnabled?: boolean;
  reportFormat?: ReportFormat;
}

export type UpdateLocalDeviceStatePatch = Partial<Omit<LocalDeviceState, 'deviceId'>>;

export const IPC_COMMANDS = [
  'get_workspace_snapshot',
  'search_workspace',
  'get_calendar_month',
  'create_task',
  'update_task',
  'toggle_task_done',
  'triage_task',
  'reorder_tasks',
  'delete_task',
  'upsert_note',
  'delete_note',
  'paste_note_image',
  'convert_note_line_to_task',
  'set_drawer_state',
  'update_ear_position',
  'toggle_tear_off_sticky',
  'generate_report',
  'configure_sync',
  'trigger_sync_now',
  'export_full_archive',
  'import_full_archive',
  'update_preferences',
  'update_local_device_state',
  'set_native_dialog_open',
  'is_foreground_fullscreen',
] as const;

export type IpcCommandName = (typeof IPC_COMMANDS)[number];

export const TAURI_EVENTS = [
  'workspace-updated',
  'sync-status-changed',
  'drawer-focus-capture',
] as const;

export type TauriEventName = (typeof TAURI_EVENTS)[number];
