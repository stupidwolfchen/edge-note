import { useState } from 'react';
import {
  CalendarPlus,
  ChevronDown,
  ChevronUp,
  Inbox,
  Star,
  Sun,
  Trash2,
} from 'lucide-react';
import type { Task, TriageAction } from '../types';
import { MorningTriageIcon } from './ColorIcons';

export interface TriageCardProps {
  tasks: Task[];
  onTriage: (taskId: string, action: TriageAction) => void | Promise<void>;
}

function formatShortDate(ymd: string | null): string {
  if (!ymd) return '之前';
  const parts = ymd.split('-');
  if (parts.length !== 3) return ymd;
  return `${Number(parts[1])}/${Number(parts[2])}`;
}

export function TriageCard({ tasks, onTriage }: TriageCardProps) {
  const [expanded, setExpanded] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  if (tasks.length === 0) return null;

  const handleAction = async (taskId: string, action: TriageAction) => {
    setBusyId(taskId);
    try {
      await onTriage(taskId, action);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      aria-label="昨日未完成待回顾"
      className="en-animate-pop-in mb-3 overflow-hidden rounded-card border border-en-border bg-en-surface shadow-card"
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-en-surface-subtle"
      >
        <div className="flex min-w-0 items-center gap-2">
          <MorningTriageIcon size={20} className="shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-en-text">晨间回顾</span>
              <span className="inline-flex items-center rounded-full border border-en-border bg-en-surface-subtle px-1.5 py-0.5 text-[10.5px] font-semibold leading-none text-en-text-secondary tabular-nums">
                {tasks.length} 项未收尾
              </span>
            </div>
            <p className="truncate text-[11px] text-en-muted">
              顺手安放昨天的遗留事项，今天更清爽
            </p>
          </div>
        </div>
        <span className="shrink-0 text-en-muted" aria-hidden="true">
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </span>
      </button>

      {expanded ? (
        <ul className="space-y-2 border-t border-en-border/70 bg-en-surface-subtle/50 p-2.5">
          {tasks.map((task) => {
            const isBusy = busyId === task.id;
            const isHigh = task.priority === 'high';
            return (
              <li
                key={task.id}
                className="rounded-xl border p-2.5 shadow-sm"
                style={{
                  backgroundColor: isHigh ? 'var(--en-important-bg)' : 'var(--en-surface)',
                  borderColor: isHigh ? 'var(--en-important-border)' : 'var(--en-border)',
                }}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isHigh ? (
                      <Star
                        size={12}
                        fill="currentColor"
                        className="shrink-0"
                        style={{ color: 'var(--en-important-accent)' }}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="text-[13px] font-semibold leading-snug text-en-text">
                      {task.title}
                    </span>
                  </div>

                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <span className="inline-flex items-center rounded-full border border-en-border bg-en-surface-subtle px-1.5 py-0.5 text-[10px] font-medium leading-none text-en-text-secondary tabular-nums">
                      原定 {formatShortDate(task.scheduledDate)}
                    </span>
                    {task.tags.slice(0, 2).map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center rounded-full border border-en-border bg-en-surface-subtle px-1.5 py-0.5 text-[10px] font-medium leading-none text-en-text-secondary"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Single scene primary CTA + calm neutral secondary actions */}
                <div className="mt-2 grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleAction(task.id, 'today')}
                    aria-label={`将「${task.title}」移入今日`}
                    className="en-press en-btn-primary inline-flex min-h-[26px] items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                  >
                    <Sun size={11} aria-hidden="true" />
                    移入今日
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleAction(task.id, 'inbox')}
                    aria-label={`将「${task.title}」放入收集箱`}
                    className="en-press inline-flex min-h-[26px] items-center justify-center gap-1 rounded-lg border border-en-border bg-en-surface-subtle px-1.5 py-1 text-[11px] font-medium text-en-text-secondary hover:bg-en-surface-hover hover:text-en-text disabled:opacity-50"
                  >
                    <Inbox size={11} aria-hidden="true" />
                    收集箱
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleAction(task.id, 'reschedule')}
                    aria-label={`将「${task.title}」改期到明天`}
                    className="en-press inline-flex min-h-[26px] items-center justify-center gap-1 rounded-lg border border-en-border bg-en-surface-subtle px-1.5 py-1 text-[11px] font-medium text-en-text-secondary hover:bg-en-surface-hover hover:text-en-text disabled:opacity-50"
                  >
                    <CalendarPlus size={11} aria-hidden="true" />
                    改明天
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleAction(task.id, 'drop')}
                    aria-label={`放弃「${task.title}」`}
                    className="en-press inline-flex min-h-[26px] items-center justify-center gap-1 rounded-lg border border-en-border bg-en-surface-subtle px-1.5 py-1 text-[11px] font-medium text-en-muted hover:bg-en-surface-hover hover:text-en-rose disabled:opacity-50"
                  >
                    <Trash2 size={11} aria-hidden="true" />
                    放弃
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
