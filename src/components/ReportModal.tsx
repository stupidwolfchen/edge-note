import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, FileText, X } from 'lucide-react';
import { reportBannerUrl } from '../assets/manifest';
import { generateReport } from '../lib/api';
import { addDaysYmd, getWeekdayFromYmd } from '../lib/nlp';
import type { ReportFormat } from '../types';
import { ReportSparkleIcon } from './ColorIcons';

export interface ReportModalProps {
  open: boolean;
  logicalToday: string;
  defaultFormat: ReportFormat;
  onClose: () => void;
}

type ReportRange = 'today' | 'week';

function getWeekBounds(ymd: string): { start: string; end: string } {
  const dow = getWeekdayFromYmd(ymd); // 0=Sun..6=Sat
  const iso = (dow + 6) % 7; // Mon=0..Sun=6
  const start = addDaysYmd(ymd, -iso);
  const end = addDaysYmd(start, 6);
  return { start, end };
}

export function ReportModal({
  open,
  logicalToday,
  defaultFormat,
  onClose,
}: ReportModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  const [range, setRange] = useState<ReportRange>('today');
  const [format, setFormat] = useState<ReportFormat>(defaultFormat);
  const [content, setContent] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setFormat(defaultFormat);
  }, [defaultFormat, open]);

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

  // Native close event + Safari light-dismiss fallback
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

  const dateBounds = useMemo(() => {
    if (range === 'today') return { start: logicalToday, end: logicalToday };
    return getWeekBounds(logicalToday);
  }, [range, logicalToday]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void generateReport(dateBounds.start, dateBounds.end, format).then((text) => {
      if (active) setContent(text);
    });
    return () => {
      active = false;
    };
  }, [open, dateBounds.start, dateBounds.end, format]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = content;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      className="w-[min(92vw,460px)] overflow-hidden"
    >
      <div className="flex max-h-[86vh] flex-col bg-en-surface text-en-ink">
        {/* Decorative cut-paper sunrise report banner */}
        <div className="relative h-32 w-full overflow-hidden border-b border-en-border bg-en-surface-2">
          <img
            src={reportBannerUrl}
            alt="层叠彩纸山丘与日出彩带横幅插画"
            className="h-full w-full object-cover dark:brightness-90 dark:contrast-105"
          />
          <button
            type="button"
            onClick={() => dialogRef.current?.close()}
            aria-label="关闭日报与周报窗口"
            className="en-press absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full border border-en-border bg-en-surface/90 text-en-ink shadow-sm hover:bg-en-surface"
          >
            <X size={16} aria-hidden="true" />
          </button>
          <div
            className="absolute bottom-2.5 left-3 flex items-center gap-2 rounded-full border border-en-border/80 bg-en-surface/90 px-3 py-1 shadow-sm"
          >
            <ReportSparkleIcon size={18} />
            <h1 id={titleId} className="text-sm font-bold text-en-ink">
              日报 / 周报导出
            </h1>
          </div>
        </div>

        <div className="en-scroll space-y-3 p-4">
          {/* Controls row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-en-border bg-en-bg p-0.5" role="group" aria-label="统计范围">
              <button
                type="button"
                aria-pressed={range === 'today'}
                onClick={() => setRange('today')}
                className="en-press rounded-lg px-3 py-1 text-xs font-bold"
                style={{
                  backgroundColor: range === 'today' ? 'var(--en-tag-coral-soft)' : 'transparent',
                  color: range === 'today' ? 'var(--en-tag-coral-text)' : 'var(--en-muted)',
                }}
              >
                今日小结
              </button>
              <button
                type="button"
                aria-pressed={range === 'week'}
                onClick={() => setRange('week')}
                className="en-press rounded-lg px-3 py-1 text-xs font-bold"
                style={{
                  backgroundColor: range === 'week' ? 'var(--en-sky-soft)' : 'transparent',
                  color: range === 'week' ? 'var(--en-sky)' : 'var(--en-muted)',
                }}
              >
                本周汇总
              </button>
            </div>

            <div className="inline-flex rounded-xl border border-en-border bg-en-bg p-0.5" role="group" aria-label="输出格式">
              <button
                type="button"
                aria-pressed={format === 'markdown'}
                onClick={() => setFormat('markdown')}
                className="en-press rounded-lg px-2.5 py-1 text-xs font-bold"
                style={{
                  backgroundColor: format === 'markdown' ? 'var(--en-violet-soft)' : 'transparent',
                  color: format === 'markdown' ? 'var(--en-violet)' : 'var(--en-muted)',
                }}
              >
                Markdown
              </button>
              <button
                type="button"
                aria-pressed={format === 'plain'}
                onClick={() => setFormat('plain')}
                className="en-press rounded-lg px-2.5 py-1 text-xs font-bold"
                style={{
                  backgroundColor: format === 'plain' ? 'var(--en-emerald-soft)' : 'transparent',
                  color: format === 'plain' ? 'var(--en-emerald)' : 'var(--en-muted)',
                }}
              >
                纯文本
              </button>
            </div>
          </div>

          {/* Monospace report preview */}
          <div className="rounded-2xl border border-en-border bg-en-bg p-3">
            <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-en-muted tabular-nums">
              <FileText size={12} aria-hidden="true" />
              <span>
                {dateBounds.start === dateBounds.end
                  ? dateBounds.start
                  : `${dateBounds.start} ~ ${dateBounds.end}`}
              </span>
            </div>
            <pre className="en-scroll max-h-56 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-en-ink">
              {content || '正在整理当期进展…'}
            </pre>
          </div>

          {/* Footer copy button */}
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="en-press rounded-xl border border-en-border bg-en-bg px-3 py-1.5 text-xs font-semibold text-en-ink-2 hover:bg-en-surface-2"
            >
              关闭
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="en-press inline-flex min-w-[116px] items-center justify-center gap-1.5 rounded-xl border px-3.5 py-1.5 text-xs font-bold"
              style={{
                backgroundColor: copied ? 'var(--en-emerald-soft)' : 'var(--en-primary)',
                color: copied ? 'var(--en-emerald)' : 'var(--en-primary-ink)',
                borderColor: copied ? 'var(--en-emerald-border)' : 'transparent',
              }}
            >
              {copied ? (
                <>
                  <Check size={14} strokeWidth={2.8} aria-hidden="true" />
                  已复制
                </>
              ) : (
                <>
                  <Copy size={14} aria-hidden="true" />
                  一键复制
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}
