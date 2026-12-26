import { useMemo, useState } from 'react';
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  GripVertical,
  Plus,
  Repeat,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { emptyInboxUrl, emptyTodayUrl } from '../assets/manifest';
import { useImeGuard } from '../lib/ime';
import { formatRecurrenceLabel } from '../lib/nlp';
import type { Task, TaskBucket } from '../types';
import { TearOffPinIcon } from './ColorIcons';
import { CompletionBurst } from './CompletionBurst';

export interface TaskListProps {
  mode: 'today' | 'inbox';
  tasks: Task[];
  isFiltered?: boolean;
  onToggleDone: (taskId: string) => void | Promise<void>;
  onToggleSubtask: (task: Task, subtaskId: string) => void | Promise<void>;
  onAddSubtask: (task: Task, title: string) => void | Promise<void>;
  onDeleteSubtask: (task: Task, subtaskId: string) => void | Promise<void>;
  onToggleSticky: (taskId: string) => void | Promise<void>;
  onDeleteTask: (taskId: string) => void | Promise<void>;
  onReorder: (bucket: TaskBucket, orderedIds: string[]) => void | Promise<void>;
}

function SubtaskAddForm({ task, onAdd }: { task: Task; onAdd: (task: Task, title: string) => void | Promise<void> }) {
  const [draft, setDraft] = useState('');
  const ime = useImeGuard();

  const submit = async () => {
    const clean = draft.trim();
    if (!clean) return;
    setDraft('');
    await onAdd(task, clean);
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (ime.shouldIgnoreKeyEvent(e)) return;
      e.preventDefault();
      void submit();
    }
  };

  return (
    <div className="mt-1.5 flex items-center gap-1.5">
      <label htmlFor={`sub-add-${task.id}`} className="sr-only">
        为「{task.title}」添加子步骤
      </label>
      <input
        id={`sub-add-${task.id}`}
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={handleKeyDown}
        {...ime.guardHandlers}
        placeholder="添加一条小步骤…"
        className="min-w-0 flex-1 rounded-lg border border-en-border bg-en-bg px-2 py-1 text-xs text-en-text placeholder:text-en-muted focus:border-[color:var(--en-scene-vivid)] focus:outline-none"
      />
      <button
        type="button"
        disabled={!draft.trim()}
        onClick={() => void submit()}
        aria-label="添加子步骤"
        className="en-press inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-en-border bg-en-surface text-en-text-secondary hover:bg-en-surface-hover hover:text-en-text disabled:opacity-40"
      >
        <Plus size={13} strokeWidth={2.5} aria-hidden="true" />
      </button>
    </div>
  );
}

export function TaskList({
  mode,
  tasks,
  isFiltered = false,
  onToggleDone,
  onToggleSubtask,
  onAddSubtask,
  onDeleteSubtask,
  onToggleSticky,
  onDeleteTask,
  onReorder,
}: TaskListProps) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [completedOpen, setCompletedOpen] = useState(true);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [liveMessage, setLiveMessage] = useState('');
  const [burstKeys, setBurstKeys] = useState<Record<string, number>>({});

  const bucket: TaskBucket = mode === 'today' ? 'scheduled' : 'inbox';

  const todoTasks = useMemo(() => tasks.filter((t) => t.status === 'todo'), [tasks]);
  const doneTasks = useMemo(() => tasks.filter((t) => t.status === 'done'), [tasks]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const announce = (msg: string) => {
    setLiveMessage(msg);
    window.setTimeout(() => setLiveMessage(''), 1200);
  };

  const handleCheck = (task: Task) => {
    if (task.status !== 'done') {
      setBurstKeys((prev) => ({ ...prev, [task.id]: (prev[task.id] ?? 0) + 1 }));
    }
    void onToggleDone(task.id);
  };

  const reorderByMove = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const ids = todoTasks.map((t) => t.id);
    const fromIdx = ids.indexOf(sourceId);
    const toIdx = ids.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;
    const nextIds = [...ids];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    void onReorder(bucket, [...nextIds, ...doneTasks.map((t) => t.id)]);
    announce(`任务已移动到第 ${toIdx + 1} 位`);
  };

  const handleGripKeyDown = (task: Task, idx: number, e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const targetIdx = e.key === 'ArrowUp' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= todoTasks.length) return;
    reorderByMove(task.id, todoTasks[targetIdx].id);
  };

  const handleDrop = (targetId: string, e: ReactDragEvent<HTMLLIElement>) => {
    e.preventDefault();
    const sourceId = dragId || e.dataTransfer.getData('text/plain');
    setDragId(null);
    setOverId(null);
    if (sourceId && sourceId !== targetId) {
      reorderByMove(sourceId, targetId);
    }
  };

  if (tasks.length === 0) {
    const isToday = mode === 'today';
    return (
      <div className="en-animate-pop-in flex flex-col items-center px-3 py-6 text-center">
        {/* Transparent storybook illustration floats seamlessly on canvas (zero frame/box) */}
        <img
          src={isToday ? emptyTodayUrl : emptyInboxUrl}
          alt={
            isToday
              ? '咖啡杯、笔记本、阳光与嫩芽插画'
              : '飞向蓝色收纳托盘的彩色纸飞机插画'
          }
          className="mb-2 aspect-[4/3] w-full max-w-[240px] object-contain select-none"
        />
        <h3 className="text-sm font-bold text-en-text">
          {isFiltered
            ? '没有找到匹配的待办'
            : isToday
              ? '今天一片清爽，喝口茶吧'
              : '收集箱已经全部清空啦'}
        </h3>
        <p className="mt-1 max-w-[240px] text-xs leading-relaxed text-en-muted">
          {isFiltered
            ? '换个关键词，或者再点一次标签取消筛选'
            : isToday
              ? '在底部输入框写一句「明天 15:00 评审 #工作 !重要」，马上排好日程'
              : '灵光乍现的念头先丢进来，之后再从容决定什么时候做'}
        </p>
      </div>
    );
  }

  const renderTaskCard = (task: Task, idx: number, isTodo: boolean) => {
    const isDone = task.status === 'done';
    const isHigh = task.priority === 'high' && !isDone;
    const isExpanded = Boolean(expandedIds[task.id]);
    const hasSubtasks = task.subtasks.length > 0;
    const doneSubCount = task.subtasks.filter((s) => s.done).length;
    const subPct = hasSubtasks ? Math.round((doneSubCount / task.subtasks.length) * 100) : 0;

    return (
      <li
        key={task.id}
        draggable={isTodo && !isFiltered}
        onDragStart={(e) => {
          if (!isTodo || isFiltered) return;
          setDragId(task.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', task.id);
        }}
        onDragOver={(e) => {
          if (!isTodo || isFiltered || !dragId || dragId === task.id) return;
          e.preventDefault();
          setOverId(task.id);
        }}
        onDragLeave={() => {
          if (overId === task.id) setOverId(null);
        }}
        onDrop={(e) => handleDrop(task.id, e)}
        onDragEnd={() => {
          setDragId(null);
          setOverId(null);
        }}
        className={[
          'group relative overflow-visible rounded-card border shadow-card en-card-lift',
          isDone ? 'bg-en-surface opacity-75' : '',
          dragId === task.id ? 'opacity-50 scale-[0.98]' : '',
          overId === task.id ? 'ring-2 ring-[color:var(--en-scene-vivid)]' : '',
        ].join(' ')}
        style={{
          backgroundColor: isHigh ? 'var(--en-important-bg)' : 'var(--en-surface)',
          borderColor: isHigh
            ? 'var(--en-important-border)'
            : task.pinnedSticky
              ? 'var(--en-scene-border)'
              : 'var(--en-border)',
        }}
      >
        <div className="flex items-start gap-2 p-2.5">
          {isTodo && !isFiltered ? (
            <button
              type="button"
              onKeyDown={(e) => handleGripKeyDown(task, idx, e)}
              aria-label={`排序把手「${task.title}」。按 Alt 加方向键上下移动。`}
              className="mt-1 flex h-6 w-4 shrink-0 cursor-grab items-center justify-center rounded text-en-muted/65 hover:text-en-text active:cursor-grabbing"
              style={{ touchAction: 'none', WebkitUserSelect: 'none' }}
            >
              <GripVertical size={13} aria-hidden="true" />
            </button>
          ) : null}

          {/* Completion check circle with colorful confetti burst */}
          <span className="en-burst-origin mt-0.5 shrink-0">
            <button
              type="button"
              onClick={() => handleCheck(task)}
              aria-label={isDone ? `取消完成「${task.title}」` : `完成「${task.title}」`}
              aria-pressed={isDone}
              className={[
                'en-press flex h-6 w-6 items-center justify-center rounded-full border-2',
                isDone ? 'en-animate-check' : '',
              ].join(' ')}
              style={{
                backgroundColor: isDone ? 'var(--en-emerald-vivid)' : 'var(--en-surface)',
                borderColor: isDone
                  ? 'var(--en-emerald-vivid)'
                  : isHigh
                    ? 'var(--en-important-accent)'
                    : 'var(--en-border-strong)',
                color: isDone ? 'var(--en-surface)' : 'transparent',
              }}
            >
              <Check size={13} strokeWidth={3} aria-hidden="true" />
            </button>
            <CompletionBurst triggerKey={burstKeys[task.id] ?? 0} />
          </span>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-1.5">
              <button
                type="button"
                onClick={() => toggleExpand(task.id)}
                className="min-w-0 flex-1 text-left"
              >
                <span
                  className={[
                    'block break-words text-[13.5px] font-semibold leading-snug',
                    isDone ? 'line-through text-en-muted' : 'text-en-text',
                  ].join(' ')}
                >
                  {isHigh ? (
                    <Star
                      size={12}
                      fill="currentColor"
                      className="mr-1 inline align-text-top"
                      style={{ color: 'var(--en-important-accent)' }}
                      aria-hidden="true"
                    />
                  ) : null}
                  {task.title}
                </span>
              </button>

              <div className="flex shrink-0 items-center gap-0.5">
                {!isDone ? (
                  <button
                    type="button"
                    aria-pressed={task.pinnedSticky}
                    onClick={() => void onToggleSticky(task.id)}
                    title={task.pinnedSticky ? '收回桌面贴纸' : '撕下贴到桌面'}
                    aria-label={
                      task.pinnedSticky
                        ? `收回「${task.title}」的桌面贴纸`
                        : `撕下「${task.title}」贴到桌面`
                    }
                    className="en-press flex h-6 w-6 items-center justify-center rounded-lg border border-transparent hover:bg-en-surface-subtle"
                    style={{
                      backgroundColor: task.pinnedSticky ? 'var(--en-scene-soft)' : 'transparent',
                      borderColor: task.pinnedSticky ? 'var(--en-scene-border)' : 'transparent',
                    }}
                  >
                    <TearOffPinIcon size={16} />
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => toggleExpand(task.id)}
                  aria-expanded={isExpanded}
                  aria-label={`${isExpanded ? '收起' : '展开'}「${task.title}」子步骤`}
                  className="en-press flex h-6 w-6 items-center justify-center rounded-lg text-en-muted hover:bg-en-surface-subtle hover:text-en-text"
                >
                  {isExpanded ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
                </button>

                <button
                  type="button"
                  onClick={() => void onDeleteTask(task.id)}
                  aria-label={`删除「${task.title}」`}
                  className="en-press flex h-6 w-6 items-center justify-center rounded-lg text-en-muted hover:bg-en-surface-subtle hover:text-en-rose"
                >
                  <Trash2 size={13} aria-hidden="true" />
                </button>
              </div>
            </div>

            {task.notes ? (
              <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-en-text-secondary">
                {task.notes}
              </p>
            ) : null}

            {/* Calm monochrome neutral metadata pills (zero rainbow tag soup) */}
            {(isHigh || task.dueTime || task.recurrence || task.tags.length > 0 || hasSubtasks || task.pinnedSticky) ? (
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {isHigh ? (
                  <span
                    className="inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none"
                    style={{
                      backgroundColor: 'var(--en-surface)',
                      color: 'var(--en-important-text)',
                      borderColor: 'var(--en-important-border)',
                    }}
                  >
                    重要
                  </span>
                ) : null}

                {task.dueTime ? (
                  <span className="inline-flex items-center gap-0.5 rounded-full border border-en-border bg-en-surface-subtle px-1.5 py-0.5 text-[10px] font-medium leading-none text-en-text-secondary tabular-nums">
                    <Clock size={10} aria-hidden="true" />
                    {task.dueTime}
                  </span>
                ) : null}

                {task.recurrence ? (
                  <span className="inline-flex items-center gap-0.5 rounded-full border border-en-border bg-en-surface-subtle px-1.5 py-0.5 text-[10px] font-medium leading-none text-en-text-secondary">
                    <Repeat size={10} aria-hidden="true" />
                    {formatRecurrenceLabel(task.recurrence)}
                  </span>
                ) : null}

                {task.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center rounded-full border border-en-border bg-en-surface-subtle px-1.5 py-0.5 text-[10px] font-medium leading-none text-en-text-secondary"
                  >
                    #{tag}
                  </span>
                ))}

                {hasSubtasks ? (
                  <span className="inline-flex items-center rounded-full border border-en-border bg-en-surface-subtle px-1.5 py-0.5 text-[10px] font-medium leading-none text-en-text-secondary tabular-nums">
                    {doneSubCount}/{task.subtasks.length} 步
                  </span>
                ) : null}

                {task.pinnedSticky ? (
                  <span className="inline-flex items-center rounded-full border border-en-border bg-en-surface-subtle px-1.5 py-0.5 text-[10px] font-medium leading-none text-en-text-secondary">
                    已贴桌面
                  </span>
                ) : null}
              </div>
            ) : null}

            {/* Slim subtle subtask progress bar */}
            {hasSubtasks ? (
              <div
                className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-en-surface-subtle"
                role="progressbar"
                aria-label="子步骤进度"
                aria-valuenow={doneSubCount}
                aria-valuemin={0}
                aria-valuemax={task.subtasks.length}
              >
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{ width: `${subPct}%`, backgroundColor: 'var(--en-emerald-vivid)' }}
                />
              </div>
            ) : null}

            {isExpanded ? (
              <div className="mt-2 rounded-xl border border-en-border bg-en-surface-subtle/70 p-2">
                {task.subtasks.length > 0 ? (
                  <ul className="space-y-1">
                    {task.subtasks.map((sub) => (
                      <li key={sub.id} className="flex items-center gap-1.5 text-xs">
                        <button
                          type="button"
                          onClick={() => void onToggleSubtask(task, sub.id)}
                          aria-label={
                            sub.done
                              ? `取消完成子步骤「${sub.title}」`
                              : `完成子步骤「${sub.title}」`
                          }
                          aria-pressed={sub.done}
                          className="en-press flex h-5 w-5 shrink-0 items-center justify-center rounded border"
                          style={{
                            borderColor: sub.done ? 'var(--en-emerald-vivid)' : 'var(--en-border-strong)',
                            backgroundColor: sub.done ? 'var(--en-emerald-soft)' : 'var(--en-surface)',
                            color: 'var(--en-emerald)',
                          }}
                        >
                          {sub.done ? <Check size={11} strokeWidth={3} aria-hidden="true" /> : null}
                        </button>
                        <span
                          className={[
                            'min-w-0 flex-1 break-words',
                            sub.done ? 'line-through text-en-muted' : 'text-en-text',
                          ].join(' ')}
                        >
                          {sub.title}
                        </span>
                        <button
                          type="button"
                          onClick={() => void onDeleteSubtask(task, sub.id)}
                          aria-label={`移除子步骤「${sub.title}」`}
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-en-muted hover:bg-en-surface-hover hover:text-en-rose"
                        >
                          <X size={11} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-[11px] text-en-muted">还没有拆分步骤，写一条试试吧</p>
                )}

                <SubtaskAddForm task={task} onAdd={onAddSubtask} />
              </div>
            ) : null}
          </div>
        </div>
      </li>
    );
  };

  return (
    <div className="space-y-3">
      {todoTasks.length > 0 ? (
        <ul className="space-y-2" aria-label={mode === 'today' ? '今日待办' : '收集箱待办'}>
          {todoTasks.map((task, idx) => renderTaskCard(task, idx, true))}
        </ul>
      ) : null}

      {doneTasks.length > 0 ? (
        <section className="pt-1">
          <button
            type="button"
            onClick={() => setCompletedOpen((prev) => !prev)}
            aria-expanded={completedOpen}
            className="mb-2 flex w-full items-center justify-between rounded-lg px-2 py-1 text-xs font-bold text-en-muted hover:bg-en-surface-subtle hover:text-en-text"
          >
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: 'var(--en-emerald-vivid)' }}
                aria-hidden="true"
              />
              已完成 ({doneTasks.length})
            </span>
            {completedOpen ? <ChevronUp size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          </button>

          {completedOpen ? (
            <ul className="space-y-2" aria-label="已完成任务">
              {doneTasks.map((task, idx) => renderTaskCard(task, idx, false))}
            </ul>
          ) : null}
        </section>
      ) : null}

      <div className="sr-only" aria-live="polite">
        {liveMessage}
      </div>
    </div>
  );
}
