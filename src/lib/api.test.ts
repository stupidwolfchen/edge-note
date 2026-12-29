import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configureSync,
  convertNoteLineToTask,
  createTask,
  deleteNote,
  deleteTask,
  exportFullArchive,
  generateReport,
  getCalendarMonth,
  getMockAssetDataUrl,
  getWorkspaceSnapshot,
  importFullArchive,
  isTauriEnv,
  MAX_STICKY_SOFT_CAP,
  onSyncStatusChanged,
  onWorkspaceUpdated,
  pasteNoteImage,
  reorderTasks,
  resetMockWorkspace,
  searchWorkspace,
  toggleTaskDone,
  toggleTearOffSticky,
  triageTask,
  updateEarPosition,
  updateLocalDeviceState,
  updatePreferences,
  updateTask,
  upsertNote,
} from './api';
import { IPC_COMMANDS, TAURI_EVENTS } from '../types';

describe('api contract & browser mock fallback', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetMockWorkspace();
  });

  it('declares all 25 exact IPC commands and 3 exact Tauri events', () => {
    expect(IPC_COMMANDS).toHaveLength(25);
    expect(TAURI_EVENTS).toEqual([
      'workspace-updated',
      'sync-status-changed',
      'drawer-focus-capture',
    ]);
    expect(isTauriEnv()).toBe(false);
  });

  it('seeds lively colorful Chinese starter data on first snapshot', async () => {
    const snap = await getWorkspaceSnapshot();
    expect(snap.todayTasks).toHaveLength(3);
    expect(snap.triageTasks).toHaveLength(2);
    expect(snap.inboxTasks).toHaveLength(2);
    expect(snap.notes).toHaveLength(2);
    expect(snap.todayTasks.some((t) => t.pinnedSticky)).toBe(true);
    expect(snap.todayTasks.some((t) => t.subtasks.length >= 2)).toBe(true);
    expect(Object.keys(snap.tagCounts).length).toBeGreaterThanOrEqual(4);
    expect(getMockAssetDataUrl('seed-palette.svg')).toMatch(/^data:image\/svg\+xml/);
  });

  it('supports task CRUD, recurring completion spawn, triage, reorder, and delete', async () => {
    const updatedSpy = vi.fn();
    const unlisten = await onWorkspaceUpdated(updatedSpy);

    const created = await createTask({
      title: '测试任务',
      bucket: 'scheduled',
      scheduledDate: '2026-12-26',
      priority: 'high',
      tags: ['#测试', '工作'],
      recurrence: { freq: 'daily' },
      subtasks: [{ title: '步骤一' }],
    });
    expect(created.tags).toEqual(['测试', '工作']);
    expect(updatedSpy).toHaveBeenCalled();

    const edited = await updateTask({ id: created.id, title: '测试任务（已改）' });
    expect(edited.title).toBe('测试任务（已改）');

    const { task: doneTask, nextOccurrence } = await toggleTaskDone(created.id, '2026-12-26');
    expect(doneTask.status).toBe('done');
    expect(nextOccurrence).not.toBeNull();
    expect(nextOccurrence?.scheduledDate).toBe('2026-12-27');
    expect(nextOccurrence?.subtasks[0]?.done).toBe(false);

    const triaged = await triageTask(nextOccurrence!.id, 'inbox');
    expect(triaged.bucket).toBe('inbox');
    expect(triaged.scheduledDate).toBeNull();

    await reorderTasks('inbox', [triaged.id]);
    const snap = await getWorkspaceSnapshot('2026-12-26');
    expect(snap.inboxTasks[0]?.id).toBe(triaged.id);

    await deleteTask(created.id);
    const searchAfterDelete = await searchWorkspace({ query: '测试任务（已改）' });
    expect(searchAfterDelete.tasks.some((t) => t.id === created.id)).toBe(false);

    unlisten();
  });

  it('supports notes, mock image paste, convert-line-to-task, and sticky soft cap of 3', async () => {
    const note = await upsertNote({
      title: '色彩笔记',
      body: '- 买水彩笔',
      colorTone: 'mist',
      tags: ['美术'],
    });
    expect(note.colorTone).toBe('mist');

    const pasted = await pasteNoteImage(note.id, 'data:image/png;base64,iVBORw0KGgo=');
    expect(pasted.markdownRef).toMatch(/^!\[\]\(assets\//);
    expect(getMockAssetDataUrl(pasted.filename)).toBe('data:image/png;base64,iVBORw0KGgo=');

    const converted = await convertNoteLineToTask({
      noteId: note.id,
      lineText: '- 买水彩笔',
      targetBucket: 'inbox',
    });
    expect(converted.title).toBe('买水彩笔');
    expect(converted.sourceNoteId).toBe(note.id);

    const snap = await getWorkspaceSnapshot();
    // 1 task is already pinned in seed data
    const unpinnedTasks = snap.todayTasks.filter((t) => !t.pinnedSticky);
    const r1 = await toggleTearOffSticky('task', unpinnedTasks[0].id);
    expect(r1.pinnedSticky).toBe(true);
    const r2 = await toggleTearOffSticky('note', note.id);
    expect(r2.pinnedSticky).toBe(true);
    expect(r2.activeCount).toBe(MAX_STICKY_SOFT_CAP);

    const r3 = await toggleTearOffSticky('task', unpinnedTasks[1].id);
    expect(r3.pinnedSticky).toBe(false);
    expect(r3.limitReached).toBe(true);

    await deleteNote(note.id);
    const afterDelete = await getWorkspaceSnapshot();
    expect(afterDelete.notes.some((n) => n.id === note.id)).toBe(false);
  });

  it('supports calendar view, reports, preferences, device state clamping, sync, and backup round-trip', async () => {
    const syncEvents: string[] = [];
    const unlistenSync = await onSyncStatusChanged((status) => syncEvents.push(status.state));

    const snap = await getWorkspaceSnapshot();
    const [year, month] = snap.logicalToday.split('-').map(Number);
    const cal = await getCalendarMonth(year, month);
    expect(cal.days[snap.logicalToday]?.todoCount).toBe(3);

    const mdReport = await generateReport(snap.logicalToday, snap.logicalToday, 'markdown');
    expect(mdReport).toContain('## 工作小结');
    const plainReport = await generateReport(snap.logicalToday, snap.logicalToday, 'plain');
    expect(plainReport).toContain('【EdgeNote 日报】');

    await updateEarPosition('left', 0.99);
    const afterEar = await getWorkspaceSnapshot();
    expect(afterEar.deviceState.dockEdge).toBe('left');
    expect(afterEar.deviceState.earTabYRatio).toBe(0.88);

    const prefs = await updatePreferences({ themePreset: 'celadon', themeMode: 'dark' });
    expect(prefs.themePreset).toBe('celadon');
    expect(document.documentElement.getAttribute('data-preset')).toBe('celadon');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    const dev = await updateLocalDeviceState({ hoverToOpen: true, globalShortcut: 'Ctrl+Shift+Space' });
    expect(dev.hoverToOpen).toBe(true);

    const syncRes = await configureSync({
      syncBackend: 'folder',
      syncFolderPath: '/tmp/edgenote-sync',
    });
    expect(syncRes.status.state).toBe('idle');
    expect(syncEvents.length).toBeGreaterThanOrEqual(1);

    await exportFullArchive('test-backup.zip');
    await deleteTask(snap.todayTasks[0].id);
    const restored = await importFullArchive('test-backup.zip');
    expect(restored.todayTasks).toHaveLength(3);

    unlistenSync();
  });
});
