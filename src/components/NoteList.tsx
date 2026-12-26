import { useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  ArrowRightCircle,
  Check,
  Edit3,
  ImagePlus,
  Pin,
  Plus,
  Trash2,
} from 'lucide-react';
import { emptyNotesUrl } from '../assets/manifest';
import { getMockAssetDataUrl } from '../lib/api';
import {
  getNoteCardStyle,
  getNoteToneMeta,
  getTagCssVars,
  NOTE_TONE_ORDER,
} from '../lib/colors';
import { useImeGuard } from '../lib/ime';
import type { NoteColorTone, StickyNote, UpsertNoteInput } from '../types';
import { TearOffPinIcon } from './ColorIcons';

export interface NoteListProps {
  notes: StickyNote[];
  isFiltered?: boolean;
  onUpsertNote: (input: UpsertNoteInput) => void | Promise<void>;
  onDeleteNote: (noteId: string) => void | Promise<void>;
  onToggleSticky: (noteId: string) => void | Promise<void>;
  onPasteImage: (noteId: string, dataUrl?: string) => void | Promise<void>;
  onConvertLine: (note: StickyNote, lineText: string) => void | Promise<void>;
}

const IMAGE_LINE_RE = /^\s*!\[[^\]]*\]\(assets\/([^)]+)\)\s*$/;
const URL_SPLIT_RE = /(https?:\/\/[^\s<>]+)/g;

function renderTextWithLinks(text: string, linkColor: string) {
  const parts = text.split(URL_SPLIT_RE);
  return parts.map((part, idx) => {
    if (/^https?:\/\//.test(part)) {
      return (
        <a
          key={`${part}-${idx}`}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-dotted underline-offset-2 hover:decoration-solid break-all"
          style={{ color: linkColor }}
        >
          {part}
        </a>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function resolveAttachmentSrc(filename: string): string | null {
  const mockUrl = getMockAssetDataUrl(filename);
  if (mockUrl) return mockUrl;
  return null;
}

export function NoteList({
  notes,
  isFiltered = false,
  onUpsertNote,
  onDeleteNote,
  onToggleSticky,
  onPasteImage,
  onConvertLine,
}: NoteListProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [convertedKeys, setConvertedKeys] = useState<Record<string, boolean>>({});
  const [uploadTargetId, setUploadTargetId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const ime = useImeGuard();

  const startEdit = (note: StickyNote) => {
    setEditingId(note.id);
    setDraftTitle(note.title);
    setDraftBody(note.body);
  };

  const saveEdit = async (note: StickyNote) => {
    await onUpsertNote({
      id: note.id,
      title: draftTitle.trim() || '无标题便签',
      body: draftBody,
    });
    setEditingId(null);
  };

  const handleEditKeyDown = (note: StickyNote, e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      if (ime.shouldIgnoreKeyEvent(e)) return;
      e.preventDefault();
      void saveEdit(note);
    } else if (e.key === 'Escape') {
      if (ime.shouldIgnoreKeyEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setEditingId(null);
    }
  };

  const triggerCreateTone = async (tone: NoteColorTone) => {
    await onUpsertNote({
      title: '新彩纸便签',
      body: '',
      colorTone: tone,
    });
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = uploadTargetId;
    e.target.value = '';
    if (!targetId) return;

    if (!file) {
      void onPasteImage(targetId);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : undefined;
      void onPasteImage(targetId, result);
    };
    reader.readAsDataURL(file);
  };

  const handleConvert = async (note: StickyNote, lineText: string, lineIdx: number) => {
    const key = `${note.id}:${lineIdx}:${lineText}`;
    await onConvertLine(note, lineText);
    setConvertedKeys((prev) => ({ ...prev, [key]: true }));
  };

  return (
    <div className="space-y-3">
      {/* Hidden browser file picker for demo image uploads */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={handleFileChange}
        aria-label="选择要粘贴到便签的图片"
      />

      {/* Quick create bar with 4 vibrant stationery color buttons */}
      <div className="flex items-center justify-between gap-2 rounded-xl border border-en-border bg-en-surface px-2.5 py-2 shadow-sm">
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-en-ink">
          <Plus size={14} className="text-en-violet-vivid" aria-hidden="true" />
          新建彩纸
        </span>
        <div className="flex items-center gap-1.5">
          {NOTE_TONE_ORDER.map((tone) => {
            const meta = getNoteToneMeta(tone);
            return (
              <button
                key={tone}
                type="button"
                onClick={() => void triggerCreateTone(tone)}
                aria-label={`新建${meta.label}便签`}
                title={`新建${meta.label}便签`}
                className="en-press inline-flex min-h-[24px] items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                style={{
                  backgroundColor: meta.bgVar,
                  borderColor: meta.borderVar,
                  color: meta.inkVar,
                }}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full border border-en-surface"
                  style={{ backgroundColor: meta.swatchVar, forcedColorAdjust: 'none' }}
                  aria-hidden="true"
                />
                {meta.label.slice(0, 2)}
              </button>
            );
          })}
        </div>
      </div>

      {notes.length === 0 ? (
        <div className="en-animate-pop-in flex flex-col items-center px-3 py-6 text-center">
          <div
            className="mb-3 w-full max-w-[230px] overflow-hidden rounded-2xl border p-1 shadow-card"
            style={{
              borderColor: 'var(--en-violet-border)',
              backgroundColor: 'var(--en-violet-soft)',
            }}
          >
            <img
              src={emptyNotesUrl}
              alt="拼贴的彩色便利贴与青绿色钢笔插画"
              className="aspect-[4/3] w-full rounded-xl object-cover dark:brightness-90 dark:contrast-105"
            />
          </div>
          <h3 className="text-sm font-bold text-en-ink">
            {isFiltered ? '没有匹配的彩纸便签' : '这里还没有彩纸便签'}
          </h3>
          <p className="mt-1 max-w-[240px] text-xs leading-relaxed text-en-muted">
            {isFiltered
              ? '试着清空筛选标签或换个关键词'
              : '点上方任意彩纸色块，随时记下灵感、链接和截图，还能一行转成待办'}
          </p>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="彩纸便签列表">
          {notes.map((note) => {
            const meta = getNoteToneMeta(note.colorTone);
            const cardStyle = getNoteCardStyle(note.colorTone);
            const isEditing = editingId === note.id;
            const lines = note.body.split('\n');
            const renderedAssets = new Set<string>();

            return (
              <li
                key={note.id}
                className="overflow-hidden rounded-2xl border shadow-card en-card-lift"
                style={{ ...cardStyle, borderWidth: '1.5px' }}
              >
                {/* Decorative washi tape header */}
                <div
                  className="en-washi-strip flex items-center justify-between gap-2 px-3 py-1"
                  style={{ backgroundColor: meta.accentVar }}
                >
                  {/* 4 tactile tone-switcher dots */}
                  <div className="flex items-center gap-1.5" role="group" aria-label="切换便签纸色">
                    {NOTE_TONE_ORDER.map((tone) => {
                      const dotMeta = getNoteToneMeta(tone);
                      const active = note.colorTone === tone;
                      return (
                        <button
                          key={tone}
                          type="button"
                          aria-pressed={active}
                          aria-label={`切换到${dotMeta.label}`}
                          onClick={() =>
                            void onUpsertNote({ id: note.id, colorTone: tone })
                          }
                          className={[
                            'en-press h-3.5 w-3.5 rounded-full border',
                            active
                              ? 'scale-125 ring-2 ring-en-surface'
                              : 'opacity-80 hover:opacity-100',
                          ].join(' ')}
                          style={{
                            backgroundColor: dotMeta.swatchVar,
                            borderColor: 'var(--en-surface)',
                            forcedColorAdjust: 'none',
                          }}
                        />
                      );
                    })}
                  </div>

                  {/* Card action icons */}
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      aria-pressed={note.pinnedInList}
                      aria-label={note.pinnedInList ? '取消置顶便签' : '置顶便签'}
                      title={note.pinnedInList ? '取消置顶' : '置顶'}
                      onClick={() =>
                        void onUpsertNote({
                          id: note.id,
                          pinnedInList: !note.pinnedInList,
                        })
                      }
                      className="en-press flex h-6 w-6 items-center justify-center rounded-full bg-en-surface/80 text-en-ink hover:bg-en-surface"
                    >
                      <Pin
                        size={12}
                        fill={note.pinnedInList ? 'currentColor' : 'none'}
                        aria-hidden="true"
                      />
                    </button>

                    <button
                      type="button"
                      aria-pressed={note.pinnedSticky}
                      aria-label={note.pinnedSticky ? '收回桌面贴纸' : '撕下贴到桌面'}
                      title={note.pinnedSticky ? '收回桌面贴纸' : '撕下贴到桌面'}
                      onClick={() => void onToggleSticky(note.id)}
                      className="en-press flex h-6 w-6 items-center justify-center rounded-full bg-en-surface/85 hover:bg-en-surface"
                    >
                      <TearOffPinIcon size={15} />
                    </button>

                    <button
                      type="button"
                      aria-label="插入图片附件"
                      title="插入图片"
                      onClick={() => {
                        setUploadTargetId(note.id);
                        if (fileInputRef.current) {
                          fileInputRef.current.click();
                        } else {
                          void onPasteImage(note.id);
                        }
                      }}
                      className="en-press flex h-6 w-6 items-center justify-center rounded-full bg-en-surface/80 text-en-ink hover:bg-en-surface"
                    >
                      <ImagePlus size={12} aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      aria-label={isEditing ? '完成编辑便签' : '编辑便签'}
                      title={isEditing ? '保存' : '编辑'}
                      onClick={() => (isEditing ? void saveEdit(note) : startEdit(note))}
                      className="en-press flex h-6 w-6 items-center justify-center rounded-full bg-en-surface/80 text-en-ink hover:bg-en-surface"
                    >
                      {isEditing ? (
                        <Check size={12} strokeWidth={2.8} aria-hidden="true" />
                      ) : (
                        <Edit3 size={12} aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      aria-label={`删除便签「${note.title}」`}
                      title="删除"
                      onClick={() => void onDeleteNote(note.id)}
                      className="en-press flex h-6 w-6 items-center justify-center rounded-full bg-en-surface/80 text-en-rose hover:bg-en-surface"
                    >
                      <Trash2 size={12} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                {/* Note Body */}
                <div className="space-y-2 p-3">
                  {isEditing ? (
                    <div className="space-y-2">
                      <label htmlFor={`note-title-${note.id}`} className="sr-only">
                        便签标题
                      </label>
                      <input
                        id={`note-title-${note.id}`}
                        type="text"
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        onKeyDown={(e) => handleEditKeyDown(note, e)}
                        {...ime.guardHandlers}
                        className="w-full rounded-lg border bg-en-surface/85 px-2.5 py-1.5 text-sm font-bold text-en-ink focus:outline-none focus:ring-2 focus:ring-en-primary-vivid"
                        style={{ borderColor: meta.borderVar }}
                      />
                      <label htmlFor={`note-body-${note.id}`} className="sr-only">
                        便签正文
                      </label>
                      <textarea
                        id={`note-body-${note.id}`}
                        rows={4}
                        value={draftBody}
                        onChange={(e) => setDraftBody(e.target.value)}
                        {...ime.guardHandlers}
                        placeholder="写下正文，每一行都可以一键转为待办…"
                        className="w-full resize-y rounded-lg border bg-en-surface/85 px-2.5 py-1.5 text-xs leading-relaxed text-en-ink focus:outline-none focus:ring-2 focus:ring-en-primary-vivid"
                        style={{ borderColor: meta.borderVar }}
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="rounded-lg border bg-en-surface/70 px-2.5 py-1 text-xs font-semibold text-en-ink-2"
                          style={{ borderColor: meta.borderVar }}
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveEdit(note)}
                          className="en-press rounded-lg px-2.5 py-1 text-xs font-bold"
                          style={{
                            backgroundColor: 'var(--en-primary)',
                            color: 'var(--en-primary-ink)',
                          }}
                        >
                          保存便签
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <h3
                          className="text-sm font-bold leading-snug"
                          style={{ color: meta.inkVar }}
                        >
                          {note.pinnedInList ? (
                            <span
                              className="mr-1.5 inline-flex items-center rounded-full bg-en-surface/75 px-1.5 py-0.5 text-[9.5px] font-bold"
                              style={{ color: meta.inkVar }}
                            >
                              置顶
                            </span>
                          ) : null}
                          {note.title || '无标题便签'}
                        </h3>
                      </div>

                      {note.tags.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {note.tags.map((tag) => (
                            <span
                              key={tag}
                              className="inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none"
                              style={getTagCssVars(tag)}
                            >
                              #{tag}
                            </span>
                          ))}
                        </div>
                      ) : null}

                      {/* Line-by-line body with inline images, links & one-click → 待办 */}
                      <div className="space-y-1.5">
                        {lines.map((rawLine, lineIdx) => {
                          const trimmed = rawLine.trim();
                          if (!trimmed) return null;

                          const imgMatch = IMAGE_LINE_RE.exec(trimmed);
                          if (imgMatch) {
                            const filename = imgMatch[1];
                            renderedAssets.add(filename);
                            const src = resolveAttachmentSrc(filename);
                            return (
                              <div
                                key={`${note.id}-img-${lineIdx}`}
                                className="overflow-hidden rounded-xl border bg-en-surface/80 p-1"
                                style={{ borderColor: meta.borderVar }}
                              >
                                {src ? (
                                  <img
                                    src={src}
                                    alt={`便签图片附件 ${filename}`}
                                    className="max-h-40 w-full rounded-lg object-cover"
                                  />
                                ) : (
                                  <div
                                    className="flex items-center justify-center rounded-lg py-4 text-[11px]"
                                    style={{ color: meta.mutedVar }}
                                  >
                                    图片附件：{filename}
                                  </div>
                                )}
                              </div>
                            );
                          }

                          const cleanLine = trimmed.replace(/^[-*•]\s+/, '');
                          const convKey = `${note.id}:${lineIdx}:${cleanLine}`;
                          const converted = Boolean(convertedKeys[convKey]);

                          return (
                            <div
                              key={`${note.id}-line-${lineIdx}`}
                              className="group/line flex items-start justify-between gap-2 rounded-lg px-1 py-0.5 transition-colors hover:bg-en-surface/45"
                            >
                              <p
                                className="min-w-0 flex-1 break-words text-xs leading-relaxed"
                                style={{ color: meta.inkVar }}
                              >
                                {renderTextWithLinks(trimmed, meta.inkVar)}
                              </p>

                              {converted ? (
                                <span
                                  className="shrink-0 inline-flex items-center gap-0.5 rounded-full border px-1.5 py-0.5 text-[10px] font-bold leading-none"
                                  style={{
                                    backgroundColor: 'var(--en-emerald-soft)',
                                    color: 'var(--en-emerald)',
                                    borderColor: 'var(--en-emerald-border)',
                                  }}
                                >
                                  ↗ 已转
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleConvert(note, cleanLine, lineIdx)
                                  }
                                  aria-label={`将「${cleanLine}」转为今日待办`}
                                  className="en-press shrink-0 inline-flex items-center gap-0.5 rounded-full border bg-en-surface/80 px-1.5 py-0.5 text-[10px] font-semibold opacity-80 hover:opacity-100"
                                  style={{
                                    borderColor: meta.borderVar,
                                    color: meta.inkVar,
                                  }}
                                >
                                  <ArrowRightCircle size={10} aria-hidden="true" />
                                  待办
                                </button>
                              )}
                            </div>
                          );
                        })}

                        {/* Render any attachment not already embedded via markdown */}
                        {note.attachments
                          .filter((name) => !renderedAssets.has(name))
                          .map((filename) => {
                            const src = resolveAttachmentSrc(filename);
                            return (
                              <div
                                key={`${note.id}-att-${filename}`}
                                className="overflow-hidden rounded-xl border bg-en-surface/80 p-1"
                                style={{ borderColor: meta.borderVar }}
                              >
                                {src ? (
                                  <img
                                    src={src}
                                    alt={`便签图片附件 ${filename}`}
                                    className="max-h-40 w-full rounded-lg object-cover"
                                  />
                                ) : (
                                  <div
                                    className="flex items-center justify-center rounded-lg py-3 text-[11px]"
                                    style={{ color: meta.mutedVar }}
                                  >
                                    附件：{filename}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                      </div>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
