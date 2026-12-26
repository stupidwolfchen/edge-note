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
import { getTagCssVars } from '../lib/colors';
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
      className="en-animate-pop-in mb-3 overflow-hidden rounded-card border shadow-card"
      style={{
        backgroundImage:
          'linear-gradient(135deg, var(--en-amber-soft) 0%, var(--en-primary-soft) 55%, var(--en-violet-soft) 100%)',
        borderColor: 'var(--en-amber-border)',
      }}
    >
      {/* Top warm sunrise accent ribbon */}
      <div
        aria-hidden="true"
        className="h-1 w-full"
        style={{
          backgroundImage:
            'linear-gradient(90deg, var(--en-amber-vivid), var(--en-primary-vivid), var(--en-rose-vivid))',
        }}
      />

      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-en-surface/40"
      >
        <div className="flex items-center gap-2 min-w-0">
          <MorningTriageIcon size={20} className="shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-en-ink">晨间回顾</span>
              <span
                className="inline-flex items-center rounded-full border px-1.5 py-0.5 text-[11px] font-bold leading-none"
                style={{
                  backgroundColor: 'var(--en-surface)',
                  color: 'var(--en-amber)',
                  borderColor: 'var(--en-amber-border)',
                }}
              >
                {tasks.length} 项未收尾
              </span>
            </div>
            <p className="truncate text-[11px] text-en-ink-2">
              顺手安放昨天的遗留事项，今天更清爽
            </p>
          </div>
        </div>
        <span className="shrink-0 text-en-ink-2" aria-hidden="true">
          {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </span>
      </button>

      {expanded ? (
        <ul className="space-y-2 px-2.5 pb-2.5">
          {tasks.map((task) => {
            const isBusy = busyId === task.id;
            return (
              <li
                key={task.id}
                className="rounded-xl border border-en-border/80 bg-en-surface/95 p-2.5 shadow-sm"
              >
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {task.priority === 'high' ? (
                        <span
                          className="inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none"
                          style={{
                            backgroundColor: 'var(--en-amber-soft)',
                            color: 'var(--en-amber)',
                            borderColor: 'var(--en-amber-border)',
                          }}
                        >
                          <Star size={10} fill="currentColor" aria-hidden="true" />
                          重要
                        </span>
                      ) : null}
                      <span className="text-[13px] font-semibold leading-snug text-en-ink">
                        {task.title}
                      </span>
                    </div>

                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      <span
                        className="inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none"
                        style={{
                          backgroundColor: 'var(--en-sky-soft)',
                          color: 'var(--en-sky)',
                          borderColor: 'var(--en-sky-border)',
                        }}
                      >
                        原定 {formatShortDate(task.scheduledDate)}
                      </span>
                      {task.tags.slice(0, 2).map((tag) => (
                        <span
                          key={tag}
                          className="inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none"
                          style={getTagCssVars(tag)}
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 4 crisp one-click triage actions */}
                <div className="mt-2 grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleAction(task.id, 'today')}
                    aria-label={`将「${task.title}」移入今日`}
                    className="en-press inline-flex min-h-[26px] items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--en-tag-coral-soft)',
                      color: 'var(--en-tag-coral-text)',
                      borderColor: 'var(--en-tag-coral-border)',
                    }}
                  >
                    <Sun size={11} aria-hidden="true" />
                    移入今日
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleAction(task.id, 'inbox')}
                    aria-label={`将「${task.title}」放入收集箱`}
                    className="en-press inline-flex min-h-[26px] items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--en-sky-soft)',
                      color: 'var(--en-sky)',
                      borderColor: 'var(--en-sky-border)',
                    }}
                  >
                    <Inbox size={11} aria-hidden="true" />
                    收集箱
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleAction(task.id, 'reschedule')}
                    aria-label={`将「${task.title}」改期到明天`}
                    className="en-press inline-flex min-h-[26px] items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--en-violet-soft)',
                      color: 'var(--en-violet)',
                      borderColor: 'var(--en-violet-border)',
                    }}
                  >
                    <CalendarPlus size={11} aria-hidden="true" />
                    改明天
                  </button>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleAction(task.id, 'drop')}
                    aria-label={`放弃「${task.title}」`}
                    className="en-press inline-flex min-h-[26px] items-center justify-center gap-1 rounded-lg border px-1.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--en-rose-soft)',
                      color: 'var(--en-rose)',
                      borderColor: 'var(--en-rose-border)',
                    }}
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
