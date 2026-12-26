import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEventHandler, PointerEventHandler } from 'react';
import { Check, ChevronDown, ChevronUp, Pause, Play, Star, X } from 'lucide-react';
import { CompletionBurst } from '../components/CompletionBurst';
import { getWorkspaceSnapshot, isTauriEnv, onWorkspaceUpdated, toggleTaskDone, toggleTearOffSticky, updateTask } from '../lib/api';
import { getNoteCardStyle, getNoteToneMeta } from '../lib/colors';
import type { NoteColorTone, StickyKind, StickyNote, Task } from '../types';

export interface StickyDragHandleProps {
  onPointerDown?: PointerEventHandler<HTMLButtonElement>;
  onPointerMove?: PointerEventHandler<HTMLButtonElement>;
  onPointerUp?: PointerEventHandler<HTMLButtonElement>;
  onPointerCancel?: PointerEventHandler<HTMLButtonElement>;
  onKeyDown?: KeyboardEventHandler<HTMLButtonElement>;
  ariaLabel?: string;
  dragging?: boolean;
}

export interface StickyCardProps {
  kind: StickyKind; task?: Task | null; note?: StickyNote | null;
  onCompleteTask?: (id: string) => void | Promise<void>;
  onToggleSubtask?: (task: Task, subtaskId: string) => void | Promise<void>;
  onSaveFocusedSec?: (taskId: string, sec: number) => void | Promise<void>;
  onUnpin: () => void | Promise<void>;
  dragHandleProps?: StickyDragHandleProps;
  tauriDragWindow?: boolean;
}

const IMAGE_LINE_RE = /^\s*!\[[^\]]*\]\(assets\/[^)]+\)\s*$/;
const fmtTimer = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

export function StickyCard({
  kind, task, note, onCompleteTask, onToggleSubtask,
  onSaveFocusedSec, onUnpin, dragHandleProps, tauriDragWindow = false,
}: StickyCardProps) {
  const [subOpen, setSubOpen] = useState(true);
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(task?.focusedSec ?? 0);
  const [burstKey, setBurstKey] = useState(0);
  const ref = useRef({ elapsed, running, taskId: task?.id, save: onSaveFocusedSec });
  ref.current = { elapsed, running, taskId: task?.id, save: onSaveFocusedSec };

  useEffect(() => { if (!running && task) setElapsed(task.focusedSec); }, [task?.id, task?.focusedSec, running]);
  useEffect(() => {
    if (!running || !task) return;
    const id = window.setInterval(() => setElapsed((p) => p + 1), 1000);
    return () => window.clearInterval(id);
  }, [running, task?.id]);
  useEffect(() => () => {
    if (ref.current.running && ref.current.taskId && ref.current.save) {
      void ref.current.save(ref.current.taskId, ref.current.elapsed);
    }
  }, []);

  const tone: NoteColorTone = kind === 'note' ? note?.colorTone ?? 'paper' : task?.priority === 'high' ? 'sand' : 'paper';
  const meta = getNoteToneMeta(tone);
  const visibleSubs = useMemo(() => task?.subtasks.slice(0, 4) ?? [], [task]);
  const extraSubs = Math.max(0, (task?.subtasks.length ?? 0) - 4);
  const doneSubs = task ? task.subtasks.filter((s) => s.done).length : 0;
  const title = kind === 'task' ? task?.title ?? '未找到任务' : note?.title || '无标题便签';
  const stripLabel = kind === 'task' ? '桌面贴纸 · 待办' : '桌面贴纸 · 便签';
  const bodyLines = (note?.body ?? '').split('\n').filter((l) => l.trim() && !IMAGE_LINE_RE.test(l)).slice(0, 6);

  const toggleTimer = () => {
    if (!task) return;
    if (running) { setRunning(false); void onSaveFocusedSec?.(task.id, ref.current.elapsed); }
    else setRunning(true);
  };

  return (
    <article
      className="en-animate-sticky flex w-full flex-col overflow-hidden rounded-2xl border shadow-sticky"
      style={{ ...getNoteCardStyle(tone), borderWidth: '1.5px' }}
    >
      {/* Sleek solid vivid top ribbon */}
      <div
        className="en-washi-strip flex items-center justify-between gap-2 px-3 py-1.5"
        style={{ backgroundColor: meta.ribbonVar }}
        data-tauri-drag-region={tauriDragWindow ? true : undefined}
      >
        {dragHandleProps ? (
          <button
            type="button"
            onPointerDown={dragHandleProps.onPointerDown} onPointerMove={dragHandleProps.onPointerMove}
            onPointerUp={dragHandleProps.onPointerUp} onPointerCancel={dragHandleProps.onPointerCancel}
            onKeyDown={dragHandleProps.onKeyDown}
            aria-label={dragHandleProps.ariaLabel ?? `拖动贴纸「${title}」，可用方向键移动`}
            className={`flex flex-1 items-center text-left ${dragHandleProps.dragging ? 'cursor-grabbing' : 'cursor-grab'}`}
            style={{ touchAction: 'none', WebkitUserSelect: 'none' }}
          >
            <span className="truncate rounded-full bg-en-surface/90 px-2 py-0.5 text-[10px] font-bold tracking-wide text-en-text">{stripLabel}</span>
          </button>
        ) : (
          <span className="flex flex-1 items-center select-none" data-tauri-drag-region={tauriDragWindow ? true : undefined}>
            <span className="inline-block truncate rounded-full bg-en-surface/90 px-2 py-0.5 text-[10px] font-bold tracking-wide text-en-text">{stripLabel}</span>
          </span>
        )}
        <button
          type="button" onClick={() => void onUnpin()} aria-label={`收回贴纸「${title}」`}
          className="en-press flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-en-surface/90 text-en-text hover:bg-en-surface"
        >
          <X size={13} strokeWidth={2.4} aria-hidden="true" />
        </button>
      </div>

      <div className="space-y-2.5 p-3">
        <div className="flex items-start gap-2.5">
          {kind === 'task' && task ? (
            <span className="en-burst-origin mt-0.5 shrink-0">
              <button
                type="button"
                onClick={() => { setRunning(false); setBurstKey((k) => k + 1); window.setTimeout(() => void onCompleteTask?.(task.id), 240); }}
                aria-label={`完成任务「${task.title}」并收回贴纸`}
                className="en-press flex h-6 w-6 items-center justify-center rounded-full border-2 bg-en-surface/85"
                style={{ borderColor: meta.ribbonVar, color: meta.inkVar }}
              >
                {task.status === 'done' || burstKey > 0 ? <Check size={13} strokeWidth={3} aria-hidden="true" /> : null}
              </button>
              <CompletionBurst triggerKey={burstKey} />
            </span>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-[14px] font-bold leading-snug" style={{ color: meta.inkVar }}>
              {kind === 'task' && task?.priority === 'high' ? (
                <Star size={12} fill="currentColor" className="mr-1 inline align-text-top" style={{ color: meta.ribbonVar }} aria-hidden="true" />
              ) : null}
              {title}
            </h2>
            {kind === 'task' && task?.dueTime ? (
              <p className="mt-0.5 text-[11px] font-semibold tabular-nums" style={{ color: meta.mutedVar }}>
                {task.dueTime} 提醒
              </p>
            ) : null}
          </div>
        </div>

        {kind === 'note' ? (
          <p className="whitespace-pre-line text-xs leading-relaxed" style={{ color: meta.mutedVar }}>
            {bodyLines.length > 0 ? bodyLines.join('\n') : '这张彩纸便签还没有正文'}
          </p>
        ) : null}

        {kind === 'task' && task && visibleSubs.length > 0 ? (
          <div className="rounded-xl border bg-en-surface/65 p-2" style={{ borderColor: meta.borderVar }}>
            <button
              type="button"
              aria-expanded={subOpen}
              onClick={() => setSubOpen((p) => !p)}
              className="flex w-full items-center justify-between text-[11px] font-semibold"
              style={{ color: meta.inkVar }}
            >
              <span>步骤 {doneSubs}/{task.subtasks.length}</span>
              {subOpen ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
            </button>
            {subOpen ? (
              <ul className="mt-1.5 space-y-1">
                {visibleSubs.map((sub) => (
                  <li key={sub.id}>
                    <button
                      type="button"
                      onClick={() => void onToggleSubtask?.(task, sub.id)}
                      className="flex w-full items-center gap-1.5 text-left text-xs"
                      style={{ color: sub.done ? meta.mutedVar : meta.inkVar }}
                    >
                      <span
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded border"
                        style={{
                          borderColor: sub.done ? 'var(--en-emerald-vivid)' : meta.borderVar,
                          backgroundColor: sub.done ? 'var(--en-emerald-soft)' : 'transparent',
                          color: 'var(--en-emerald)',
                        }}
                      >
                        {sub.done ? <Check size={10} strokeWidth={3} aria-hidden="true" /> : null}
                      </span>
                      <span className={sub.done ? 'truncate line-through opacity-75' : 'truncate'}>{sub.title}</span>
                    </button>
                  </li>
                ))}
                {extraSubs > 0 ? (
                  <li className="pl-5 text-[10px]" style={{ color: meta.mutedVar }}>
                    还有 {extraSubs} 条步骤，在抽屉里查看
                  </li>
                ) : null}
              </ul>
            ) : null}
          </div>
        ) : null}

        {kind === 'task' && task ? (
          <button
            type="button"
            onClick={toggleTimer}
            aria-pressed={running}
            className="en-press inline-flex min-h-[26px] items-center gap-1.5 rounded-full border bg-en-surface/85 px-2.5 py-0.5 text-[11px] font-semibold"
            style={{ borderColor: meta.borderVar, color: meta.inkVar }}
          >
            {running ? <Pause size={11} aria-hidden="true" /> : <Play size={11} aria-hidden="true" />}
            <span className="font-mono tabular-nums">{fmtTimer(elapsed)}</span>
          </button>
        ) : null}
      </div>
    </article>
  );
}

export default function StickyApp({ kind, id }: { kind: StickyKind; id: string }) {
  const [task, setTask] = useState<Task | null>(null);
  const [note, setNote] = useState<StickyNote | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const snap = await getWorkspaceSnapshot();
      if (!active) return;
      if (kind === 'task') {
        setTask([...snap.todayTasks, ...snap.triageTasks, ...snap.inboxTasks].find((t) => t.id === id) ?? null);
      } else setNote(snap.notes.find((n) => n.id === id) ?? null);
    };
    void load();
    let dispose: (() => void) | null = null;
    void onWorkspaceUpdated(() => void load()).then((fn) => { dispose = fn; });
    return () => { active = false; dispose?.(); };
  }, [kind, id]);

  return (
    <main className="flex h-full w-full items-start justify-center p-2">
      <StickyCard
        kind={kind} task={task} note={note} tauriDragWindow={isTauriEnv()}
        onCompleteTask={async (taskId) => { await toggleTaskDone(taskId); setTask(null); }}
        onToggleSubtask={async (cur, subId) => {
          const next = cur.subtasks.map((s) => (s.id === subId ? { ...s, done: !s.done, updatedAt: new Date().toISOString() } : s));
          setTask(await updateTask({ id: cur.id, subtasks: next }));
        }}
        onSaveFocusedSec={async (taskId, sec) => { setTask(await updateTask({ id: taskId, focusedSec: sec })); }}
        onUnpin={async () => { await toggleTearOffSticky(kind, id); }}
      />
    </main>
  );
}
