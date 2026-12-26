import { forwardRef, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  Calendar,
  Clock,
  CornerDownLeft,
  Plus,
  Repeat,
  RotateCcw,
  Star,
  X,
} from 'lucide-react';
import {
  getTagCssVars,
  NOTE_TONE_META,
  NOTE_TONE_ORDER,
} from '../lib/colors';
import { useImeGuard } from '../lib/ime';
import {
  addDaysYmd,
  formatRecurrenceLabel,
  getWeekdayFromYmd,
  parseTaskInput,
} from '../lib/nlp';
import type {
  CreateTaskInput,
  NoteColorTone,
  RecurrenceRule,
  TaskBucket,
  TaskPriority,
  UpsertNoteInput,
} from '../types';

export type CaptureTab = 'today' | 'inbox' | 'notes';

export interface CaptureBarHandle {
  focus: () => void;
}

export interface CaptureBarProps {
  activeTab: CaptureTab;
  logicalToday: string;
  onCreateTask: (input: CreateTaskInput) => void | Promise<void>;
  onCreateNote: (input: UpsertNoteInput) => void | Promise<void>;
}

type QuickDateChoice = 'auto' | 'today' | 'tomorrow' | 'next_week' | 'inbox';
type QuickRecChoice = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly';

function getNextMonday(baseYmd: string): string {
  const dow = getWeekdayFromYmd(baseYmd); // 0=Sun..6=Sat
  const iso = (dow + 6) % 7; // 0=Mon..6=Sun
  return addDaysYmd(baseYmd, 7 - iso);
}

function buildRecRule(choice: QuickRecChoice, baseYmd: string): RecurrenceRule | null {
  switch (choice) {
    case 'daily':
      return { freq: 'daily' };
    case 'weekdays':
      return { freq: 'weekdays', weekdays: [1, 2, 3, 4, 5] };
    case 'weekly':
      return { freq: 'weekly', weekdays: [getWeekdayFromYmd(baseYmd)] };
    case 'monthly': {
      const dom = Number(baseYmd.split('-')[2] || '1');
      return { freq: 'monthly', dayOfMonth: dom };
    }
    default:
      return null;
  }
}

const DATE_LABELS: Record<QuickDateChoice, string> = {
  auto: '日期',
  today: '今天',
  tomorrow: '明天',
  next_week: '下周一',
  inbox: '收集箱',
};

const REC_LABELS: Record<QuickRecChoice, string> = {
  none: '重复',
  daily: '每天',
  weekdays: '工作日',
  weekly: '每周',
  monthly: '每月',
};

export const CaptureBar = forwardRef<CaptureBarHandle, CaptureBarProps>(
  function CaptureBar({ activeTab, logicalToday, onCreateTask, onCreateNote }, ref) {
    const inputRef = useRef<HTMLInputElement | null>(null);
    const ime = useImeGuard();

    const [text, setText] = useState('');
    const [ignoredTokenIds, setIgnoredTokenIds] = useState<string[]>([]);
    const [manualPriority, setManualPriority] = useState<TaskPriority | null>(null);
    const [manualDateChoice, setManualDateChoice] = useState<QuickDateChoice>('auto');
    const [manualRecChoice, setManualRecChoice] = useState<QuickRecChoice>('none');
    const [noteTone, setNoteTone] = useState<NoteColorTone>('paper');
    const [submitting, setSubmitting] = useState(false);

    useImperativeHandle(ref, () => ({
      focus: () => {
        inputRef.current?.focus();
        inputRef.current?.select();
      },
    }));

    const parsed = useMemo(
      () => parseTaskInput(text, { baseDateYmd: logicalToday, ignoredTokenIds }),
      [text, logicalToday, ignoredTokenIds]
    );

    const dismissedTokens = useMemo(
      () => parsed.allTokens.filter((tok) => tok.ignored),
      [parsed.allTokens]
    );

    const isNoteMode = activeTab === 'notes';

    const cycleDateChoice = () => {
      const order: QuickDateChoice[] = ['auto', 'today', 'tomorrow', 'next_week', 'inbox'];
      const next = order[(order.indexOf(manualDateChoice) + 1) % order.length];
      setManualDateChoice(next);
    };

    const cycleRecChoice = () => {
      const order: QuickRecChoice[] = ['none', 'daily', 'weekdays', 'weekly', 'monthly'];
      const next = order[(order.indexOf(manualRecChoice) + 1) % order.length];
      setManualRecChoice(next);
    };

    const dismissToken = (id: string) => {
      setIgnoredTokenIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
    };

    const restoreToken = (id: string) => {
      setIgnoredTokenIds((prev) => prev.filter((item) => item !== id));
    };

    const resetComposer = () => {
      setText('');
      setIgnoredTokenIds([]);
      setManualPriority(null);
      setManualDateChoice('auto');
      setManualRecChoice('none');
    };

    const handleSubmit = async () => {
      const rawTrimmed = text.trim();
      if (!rawTrimmed || submitting) return;

      setSubmitting(true);
      try {
        if (isNoteMode) {
          await onCreateNote({
            title: parsed.cleanTitle || rawTrimmed,
            body: '',
            tags: parsed.tags,
            colorTone: noteTone,
          });
          resetComposer();
          return;
        }

        let bucket: TaskBucket = activeTab === 'today' ? 'scheduled' : 'inbox';
        let scheduledDate: string | null = parsed.scheduledDate;

        if (manualDateChoice === 'inbox') {
          bucket = 'inbox';
          scheduledDate = null;
        } else if (manualDateChoice === 'today') {
          bucket = 'scheduled';
          scheduledDate = logicalToday;
        } else if (manualDateChoice === 'tomorrow') {
          bucket = 'scheduled';
          scheduledDate = addDaysYmd(logicalToday, 1);
        } else if (manualDateChoice === 'next_week') {
          bucket = 'scheduled';
          scheduledDate = getNextMonday(logicalToday);
        } else if (parsed.scheduledDate) {
          bucket = 'scheduled';
          scheduledDate = parsed.scheduledDate;
        } else if (activeTab === 'today') {
          bucket = 'scheduled';
          scheduledDate = logicalToday;
        }

        const effectivePriority: TaskPriority =
          manualPriority ?? parsed.priority ?? 'normal';
        const effectiveRecurrence =
          buildRecRule(manualRecChoice, logicalToday) ?? parsed.recurrence;

        await onCreateTask({
          title: parsed.cleanTitle || rawTrimmed,
          bucket,
          scheduledDate,
          dueTime: parsed.dueTime,
          priority: effectivePriority,
          tags: parsed.tags,
          recurrence: effectiveRecurrence,
        });
        resetComposer();
      } finally {
        setSubmitting(false);
        inputRef.current?.focus();
      }
    };

    const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Enter') {
        if (ime.shouldIgnoreKeyEvent(event)) return;
        event.preventDefault();
        void handleSubmit();
      } else if (event.key === 'Escape' && text.trim()) {
        if (ime.shouldIgnoreKeyEvent(event)) return;
        event.preventDefault();
        event.stopPropagation();
        resetComposer();
      }
    };

    const effectivePriorityActive =
      manualPriority === 'high' || (manualPriority === null && parsed.priority === 'high');
    const placeholder =
      activeTab === 'today'
        ? '试试「明天 15:00 评审 #工作 !重要」'
        : activeTab === 'inbox'
          ? '先丢进收集箱，支持 #标签 和 !重要…'
          : '新增彩纸便签标题，支持 #标签…';

    return (
      <footer className="border-t border-en-border bg-en-surface px-3 pt-2.5 pb-3">
        {/* Live parsed NLP chips (dismissible) */}
        {parsed.tokens.length > 0 || dismissedTokens.length > 0 ? (
          <div
            className="mb-2 flex flex-wrap items-center gap-1.5"
            aria-label="已识别的智能标签"
          >
            {parsed.tokens.map((tok) => {
              if (tok.kind === 'tag') {
                const tagName = String(tok.value);
                return (
                  <button
                    key={tok.id}
                    type="button"
                    onClick={() => dismissToken(tok.id)}
                    aria-label={`移除标签 ${tok.label}`}
                    className="en-press inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight"
                    style={getTagCssVars(tagName)}
                  >
                    <span>{tok.label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              }
              if (tok.kind === 'date' || tok.kind === 'time') {
                return (
                  <button
                    key={tok.id}
                    type="button"
                    onClick={() => dismissToken(tok.id)}
                    aria-label={`移除时间 ${tok.label}`}
                    className="en-press inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight"
                    style={{
                      backgroundColor: 'var(--en-sky-soft)',
                      color: 'var(--en-sky)',
                      borderColor: 'var(--en-sky-border)',
                    }}
                  >
                    {tok.kind === 'date' ? (
                      <Calendar size={11} aria-hidden="true" />
                    ) : (
                      <Clock size={11} aria-hidden="true" />
                    )}
                    <span>{tok.label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              }
              if (tok.kind === 'priority') {
                return (
                  <button
                    key={tok.id}
                    type="button"
                    onClick={() => dismissToken(tok.id)}
                    aria-label="移除重要标记"
                    className="en-press inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight"
                    style={{
                      backgroundColor: 'var(--en-amber-soft)',
                      color: 'var(--en-amber)',
                      borderColor: 'var(--en-amber-border)',
                    }}
                  >
                    <Star size={11} fill="currentColor" aria-hidden="true" />
                    <span>{tok.label}</span>
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              }
              return (
                <button
                  key={tok.id}
                  type="button"
                  onClick={() => dismissToken(tok.id)}
                  aria-label={`移除重复规则 ${tok.label}`}
                  className="en-press inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight"
                  style={{
                    backgroundColor: 'var(--en-violet-soft)',
                    color: 'var(--en-violet)',
                    borderColor: 'var(--en-violet-border)',
                  }}
                >
                  <Repeat size={11} aria-hidden="true" />
                  <span>{tok.label}</span>
                  <X size={11} aria-hidden="true" />
                </button>
              );
            })}

            {dismissedTokens.map((tok) => (
              <button
                key={`restore-${tok.id}`}
                type="button"
                onClick={() => restoreToken(tok.id)}
                aria-label={`恢复识别 ${tok.raw}`}
                className="en-press inline-flex items-center gap-1 rounded-full border border-dashed border-en-border-strong px-2 py-0.5 text-[10px] font-medium text-en-muted hover:text-en-ink"
              >
                <RotateCcw size={10} aria-hidden="true" />
                <span>{tok.raw}</span>
              </button>
            ))}
          </div>
        ) : null}

        {/* Tactile input bar */}
        <div
          className="flex items-center gap-1.5 rounded-xl border bg-en-bg px-2.5 py-1.5 transition-colors focus-within:border-en-primary-vivid"
          style={{ borderColor: 'var(--en-border-strong)' }}
        >
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
            style={{
              backgroundColor:
                activeTab === 'today'
                  ? 'var(--en-tag-coral-soft)'
                  : activeTab === 'inbox'
                    ? 'var(--en-sky-soft)'
                    : 'var(--en-violet-soft)',
              color:
                activeTab === 'today'
                  ? 'var(--en-tag-coral-text)'
                  : activeTab === 'inbox'
                    ? 'var(--en-sky)'
                    : 'var(--en-violet)',
            }}
            aria-hidden="true"
          >
            <Plus size={15} strokeWidth={2.4} />
          </span>

          <label htmlFor="edgenote-capture-input" className="sr-only">
            {isNoteMode ? '新建彩纸便签标题' : '快速添加待办'}
          </label>
          <input
            ref={inputRef}
            id="edgenote-capture-input"
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={handleKeyDown}
            {...ime.guardHandlers}
            placeholder={placeholder}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-en-ink placeholder:text-en-muted focus:outline-none"
          />

          <button
            type="button"
            disabled={!text.trim() || submitting}
            onClick={() => void handleSubmit()}
            aria-label={isNoteMode ? '创建便签' : '添加待办'}
            className="en-press en-btn-primary inline-flex min-h-[28px] shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-bold disabled:opacity-40"
          >
            <span>{isNoteMode ? '记下' : '添加'}</span>
            <CornerDownLeft size={12} aria-hidden="true" />
          </button>
        </div>

        {/* Mouse-friendly quick toggles */}
        <div className="mt-2 flex items-center justify-between gap-2">
          {isNoteMode ? (
            <div className="flex items-center gap-1.5" role="group" aria-label="选择新便签纸色">
              <span className="text-[11px] font-medium text-en-muted">纸色</span>
              {NOTE_TONE_ORDER.map((tone) => {
                const meta = NOTE_TONE_META[tone];
                const active = noteTone === tone;
                return (
                  <button
                    key={tone}
                    type="button"
                    aria-pressed={active}
                    aria-label={`纸色：${meta.label}`}
                    onClick={() => setNoteTone(tone)}
                    className={[
                      'en-press h-5 w-5 rounded-full border-2',
                      active ? 'scale-110 ring-2 ring-en-primary-vivid ring-offset-1 ring-offset-en-surface' : '',
                    ].join(' ')}
                    style={{
                      backgroundColor: meta.swatchVar,
                      borderColor: meta.borderVar,
                      forcedColorAdjust: 'none',
                    }}
                  />
                );
              })}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={effectivePriorityActive}
                onClick={() =>
                  setManualPriority((prev) =>
                    prev === 'high' ? 'normal' : 'high'
                  )
                }
                className="en-press inline-flex min-h-[24px] items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: effectivePriorityActive
                    ? 'var(--en-amber-soft)'
                    : 'var(--en-surface-2)',
                  color: effectivePriorityActive ? 'var(--en-amber)' : 'var(--en-muted)',
                  borderColor: effectivePriorityActive
                    ? 'var(--en-amber-border)'
                    : 'var(--en-border)',
                }}
              >
                <Star
                  size={11}
                  fill={effectivePriorityActive ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
                重要
              </button>

              <button
                type="button"
                onClick={cycleDateChoice}
                aria-label={`切换日期：当前 ${DATE_LABELS[manualDateChoice]}`}
                className="en-press inline-flex min-h-[24px] items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor:
                    manualDateChoice !== 'auto'
                      ? 'var(--en-sky-soft)'
                      : 'var(--en-surface-2)',
                  color:
                    manualDateChoice !== 'auto' ? 'var(--en-sky)' : 'var(--en-muted)',
                  borderColor:
                    manualDateChoice !== 'auto'
                      ? 'var(--en-sky-border)'
                      : 'var(--en-border)',
                }}
              >
                <Calendar size={11} aria-hidden="true" />
                {DATE_LABELS[manualDateChoice]}
              </button>

              <button
                type="button"
                onClick={cycleRecChoice}
                aria-label={`切换重复频率：当前 ${REC_LABELS[manualRecChoice]}`}
                className="en-press inline-flex min-h-[24px] items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor:
                    manualRecChoice !== 'none'
                      ? 'var(--en-violet-soft)'
                      : 'var(--en-surface-2)',
                  color:
                    manualRecChoice !== 'none' ? 'var(--en-violet)' : 'var(--en-muted)',
                  borderColor:
                    manualRecChoice !== 'none'
                      ? 'var(--en-violet-border)'
                      : 'var(--en-border)',
                }}
              >
                <Repeat size={11} aria-hidden="true" />
                {manualRecChoice !== 'none'
                  ? formatRecurrenceLabel(buildRecRule(manualRecChoice, logicalToday)!)
                  : '重复'}
              </button>
            </div>
          )}

          <span className="hidden sm:inline text-[10px] font-medium text-en-muted">
            Enter 保存
          </span>
        </div>
      </footer>
    );
  }
);
