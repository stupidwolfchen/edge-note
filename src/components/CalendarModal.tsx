import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Plus,
  Star,
  X,
} from 'lucide-react';
import { getCalendarMonth } from '../lib/api';
import { useImeGuard } from '../lib/ime';
import { daysInMonth, formatYmd } from '../lib/nlp';
import type { CalendarMonthView, CreateTaskInput } from '../types';

export interface CalendarModalProps {
  open: boolean;
  logicalToday: string;
  onClose: () => void;
  onToggleDone: (taskId: string) => void | Promise<void>;
  onCreateTask: (input: CreateTaskInput) => void | Promise<void>;
  refreshKey?: number;
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'] as const;

export function CalendarModal({
  open,
  logicalToday,
  onClose,
  onToggleDone,
  onCreateTask,
  refreshKey = 0,
}: CalendarModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const ime = useImeGuard();

  const initialYear = Number(logicalToday.slice(0, 4)) || new Date().getFullYear();
  const initialMonth = Number(logicalToday.slice(5, 7)) || new Date().getMonth() + 1;

  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [selectedDate, setSelectedDate] = useState(logicalToday);
  const [calendarData, setCalendarData] = useState<CalendarMonthView | null>(null);
  const [quickTitle, setQuickTitle] = useState('');

  // Open/close native <dialog> via showModal() / close()
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Native close event + Safari light-dismiss fallback (pointerdown + pointerup outside rect)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onCloseRef.current();
    };
    dialog.addEventListener('close', handleClose);

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    const needsFallback =
      typeof HTMLDialogElement !== 'undefined' &&
      !('closedBy' in HTMLDialogElement.prototype);
    if (needsFallback) {
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      if (needsFallback) {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getCalendarMonth(year, month).then((view) => {
      if (active) setCalendarData(view);
    });
    return () => {
      active = false;
    };
  }, [open, year, month, refreshKey]);

  const cells = useMemo(() => {
    const total = daysInMonth(year, month);
    const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun..6=Sat
    const leadingBlanks = (firstDow + 6) % 7; // Mon-first
    const result: Array<{ date: string | null; day: number | null }> = [];
    for (let i = 0; i < leadingBlanks; i += 1) {
      result.push({ date: null, day: null });
    }
    for (let d = 1; d <= total; d += 1) {
      result.push({ date: formatYmd(year, month, d), day: d });
    }
    return result;
  }, [year, month]);

  const shiftMonth = (delta: number) => {
    let nextMonth = month + delta;
    let nextYear = year;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear -= 1;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear += 1;
    }
    setYear(nextYear);
    setMonth(nextMonth);
  };

  const selectedSummary = calendarData?.days[selectedDate];

  const handleQuickAdd = async () => {
    const clean = quickTitle.trim();
    if (!clean) return;
    setQuickTitle('');
    await onCreateTask({
      title: clean,
      bucket: 'scheduled',
      scheduledDate: selectedDate,
    });
    const refreshed = await getCalendarMonth(year, month);
    setCalendarData(refreshed);
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (ime.shouldIgnoreKeyEvent(e)) return;
      e.preventDefault();
      void handleQuickAdd();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      className="w-[min(92vw,440px)] overflow-hidden"
    >
      <div className="flex max-h-[84vh] flex-col bg-en-surface text-en-ink">
        {/* Top colorful ribbon */}
        <div
          aria-hidden="true"
          className="h-1.5 w-full en-progress-rainbow"
        />

        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-en-border px-4 py-3">
          <div className="flex items-center gap-2">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: 'var(--en-sky-soft)',
                color: 'var(--en-sky)',
                borderColor: 'var(--en-sky-border)',
              }}
            >
              <CalendarIcon size={16} aria-hidden="true" />
            </span>
            <div>
              <h1 id={titleId} className="text-sm font-bold leading-tight text-en-ink">
                日程日历
              </h1>
              <p className="text-[11px] text-en-muted">查看每月待办与完成足迹</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="关闭日程日历"
            className="en-press flex h-8 w-8 items-center justify-center rounded-xl border border-en-border bg-en-bg text-en-ink-2 hover:bg-en-surface-2 hover:text-en-ink"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="en-scroll space-y-3 p-4">
          {/* Month switcher */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftMonth(-1)}
              aria-label="上个月"
              className="en-press flex h-8 w-8 items-center justify-center rounded-xl border border-en-border bg-en-bg text-en-ink hover:bg-en-surface-2"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold tabular-nums">
                {year} 年 {month} 月
              </span>
              <button
                type="button"
                onClick={() => {
                  setYear(initialYear);
                  setMonth(initialMonth);
                  setSelectedDate(logicalToday);
                }}
                className="en-press rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                style={{
                  backgroundColor: 'var(--en-primary-soft)',
                  color: 'var(--en-primary-text-soft)',
                  borderColor: 'var(--en-primary-border)',
                }}
              >
                回今天
              </button>
            </div>
            <button
              type="button"
              onClick={() => shiftMonth(1)}
              aria-label="下个月"
              className="en-press flex h-8 w-8 items-center justify-center rounded-xl border border-en-border bg-en-bg text-en-ink hover:bg-en-surface-2"
            >
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>

          {/* Weekday labels */}
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-bold text-en-muted">
            {WEEKDAYS.map((wd) => (
              <div key={wd} className="py-1">
                {wd}
              </div>
            ))}
          </div>

          {/* Calendar grid */}
          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell, idx) => {
              if (!cell.date || !cell.day) {
                return <div key={`blank-${idx}`} className="h-11" />;
              }
              const summary = calendarData?.days[cell.date];
              const isToday = cell.date === logicalToday;
              const isSelected = cell.date === selectedDate;
              return (
                <button
                  key={cell.date}
                  type="button"
                  onClick={() => setSelectedDate(cell.date!)}
                  aria-pressed={isSelected}
                  aria-label={`${cell.date}，待办 ${summary?.todoCount ?? 0}，已完成 ${summary?.doneCount ?? 0}`}
                  className="en-press relative flex h-11 flex-col items-center justify-center rounded-xl border text-xs font-semibold tabular-nums"
                  style={{
                    backgroundColor: isSelected
                      ? 'var(--en-primary-soft)'
                      : isToday
                        ? 'var(--en-amber-soft)'
                        : 'var(--en-bg)',
                    borderColor: isSelected
                      ? 'var(--en-primary-vivid)'
                      : isToday
                        ? 'var(--en-amber-border)'
                        : 'var(--en-border)',
                    color: isSelected ? 'var(--en-primary-text-soft)' : 'var(--en-ink)',
                  }}
                >
                  <span>{cell.day}</span>
                  {/* Multi-color status dots */}
                  <span className="mt-0.5 flex items-center gap-0.5" aria-hidden="true">
                    {summary && summary.highPriorityCount > 0 ? (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--en-amber-vivid)' }}
                      />
                    ) : null}
                    {summary && summary.todoCount > 0 ? (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--en-sky-vivid)' }}
                      />
                    ) : null}
                    {summary && summary.doneCount > 0 ? (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: 'var(--en-emerald-vivid)' }}
                      />
                    ) : null}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selected day legend & tasks */}
          <div className="rounded-2xl border border-en-border bg-en-bg p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-bold text-en-ink tabular-nums">
                {selectedDate}
              </h2>
              <div className="flex items-center gap-2 text-[10px] font-semibold text-en-muted">
                <span className="inline-flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: 'var(--en-sky-vivid)' }}
                  />
                  待办 {selectedSummary?.todoCount ?? 0}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: 'var(--en-emerald-vivid)' }}
                  />
                  完成 {selectedSummary?.doneCount ?? 0}
                </span>
              </div>
            </div>

            {selectedSummary && selectedSummary.tasks.length > 0 ? (
              <ul className="space-y-1.5">
                {selectedSummary.tasks.map((task) => {
                  const isDone = task.status === 'done';
                  return (
                    <li
                      key={task.id}
                      className="flex items-center gap-2 rounded-xl border border-en-border bg-en-surface px-2.5 py-1.5 text-xs"
                    >
                      <button
                        type="button"
                        onClick={async () => {
                          await onToggleDone(task.id);
                          const refreshed = await getCalendarMonth(year, month);
                          setCalendarData(refreshed);
                        }}
                        aria-label={isDone ? `取消完成「${task.title}」` : `完成「${task.title}」`}
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border"
                        style={{
                          borderColor: isDone
                            ? 'var(--en-emerald-vivid)'
                            : 'var(--en-border-strong)',
                          backgroundColor: isDone
                            ? 'var(--en-emerald-vivid)'
                            : 'var(--en-surface)',
                          color: 'var(--en-primary-ink)',
                        }}
                      >
                        {isDone ? <Check size={11} strokeWidth={3} aria-hidden="true" /> : null}
                      </button>
                      <span
                        className={[
                          'min-w-0 flex-1 truncate font-medium',
                          isDone ? 'line-through text-en-muted' : 'text-en-ink',
                        ].join(' ')}
                      >
                        {task.priority === 'high' ? (
                          <Star
                            size={11}
                            fill="currentColor"
                            className="mr-1 inline"
                            style={{ color: 'var(--en-amber-vivid)' }}
                            aria-hidden="true"
                          />
                        ) : null}
                        {task.title}
                      </span>
                      {task.dueTime ? (
                        <span
                          className="shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold tabular-nums"
                          style={{
                            backgroundColor: 'var(--en-sky-soft)',
                            color: 'var(--en-sky)',
                            borderColor: 'var(--en-sky-border)',
                          }}
                        >
                          {task.dueTime}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="py-2 text-center text-xs text-en-muted">
                这一天暂时没有安排待办
              </p>
            )}

            {/* Quick add to selected date */}
            <div className="flex items-center gap-1.5 pt-1">
              <label htmlFor="calendar-quick-add" className="sr-only">
                为 {selectedDate} 添加待办
              </label>
              <input
                id="calendar-quick-add"
                type="text"
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                onKeyDown={handleKeyDown}
                {...ime.guardHandlers}
                placeholder={`给 ${selectedDate.slice(5)} 加一条待办…`}
                className="min-w-0 flex-1 rounded-xl border border-en-border bg-en-surface px-2.5 py-1.5 text-xs text-en-ink placeholder:text-en-muted focus:border-en-primary-vivid focus:outline-none"
              />
              <button
                type="button"
                disabled={!quickTitle.trim()}
                onClick={() => void handleQuickAdd()}
                aria-label="添加到选中日期"
                className="en-press en-btn-primary inline-flex h-7 items-center gap-1 rounded-xl px-2.5 text-xs font-bold disabled:opacity-40"
              >
                <Plus size={13} aria-hidden="true" />
                加入
              </button>
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
