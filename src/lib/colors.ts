import type { CSSProperties } from 'react';
import type { NoteColorTone } from '../types';

export type TagColorKey = 'coral' | 'amber' | 'emerald' | 'sky' | 'violet' | 'rose';

export interface TagPalette {
  key: TagColorKey;
  bg: string;
  text: string;
  border: string;
  dot: string;
  vivid: string;
}

export const TAG_COLOR_KEYS: readonly TagColorKey[] = [
  'coral',
  'amber',
  'emerald',
  'sky',
  'violet',
  'rose',
] as const;

/**
 * Token-backed stationery tag palettes.
 * Never hardcode light/dark hex values in components.
 */
export const TAG_PALETTES: Record<TagColorKey, TagPalette> = {
  coral: {
    key: 'coral',
    bg: 'var(--en-tag-coral-soft)',
    text: 'var(--en-tag-coral-text)',
    border: 'var(--en-tag-coral-border)',
    dot: 'var(--en-tag-coral-vivid)',
    vivid: 'var(--en-tag-coral-vivid)',
  },
  amber: {
    key: 'amber',
    bg: 'var(--en-amber-soft)',
    text: 'var(--en-amber)',
    border: 'var(--en-amber-border)',
    dot: 'var(--en-amber-vivid)',
    vivid: 'var(--en-amber-vivid)',
  },
  emerald: {
    key: 'emerald',
    bg: 'var(--en-emerald-soft)',
    text: 'var(--en-emerald)',
    border: 'var(--en-emerald-border)',
    dot: 'var(--en-emerald-vivid)',
    vivid: 'var(--en-emerald-vivid)',
  },
  sky: {
    key: 'sky',
    bg: 'var(--en-sky-soft)',
    text: 'var(--en-sky)',
    border: 'var(--en-sky-border)',
    dot: 'var(--en-sky-vivid)',
    vivid: 'var(--en-sky-vivid)',
  },
  violet: {
    key: 'violet',
    bg: 'var(--en-violet-soft)',
    text: 'var(--en-violet)',
    border: 'var(--en-violet-border)',
    dot: 'var(--en-violet-vivid)',
    vivid: 'var(--en-violet-vivid)',
  },
  rose: {
    key: 'rose',
    bg: 'var(--en-rose-soft)',
    text: 'var(--en-rose)',
    border: 'var(--en-rose-border)',
    dot: 'var(--en-rose-vivid)',
    vivid: 'var(--en-rose-vivid)',
  },
};

export interface NoteToneMeta {
  key: NoteColorTone;
  label: string;
  bgVar: string;
  borderVar: string;
  accentVar: string;
  inkVar: string;
  mutedVar: string;
  swatchVar: string;
}

export const NOTE_TONE_ORDER: readonly NoteColorTone[] = [
  'paper',
  'sand',
  'sage',
  'mist',
] as const;

export const NOTE_TONE_META: Record<NoteColorTone, NoteToneMeta> = {
  paper: {
    key: 'paper',
    label: '奶油黄',
    bgVar: 'var(--en-note-paper-bg)',
    borderVar: 'var(--en-note-paper-border)',
    accentVar: 'var(--en-note-paper-accent)',
    inkVar: 'var(--en-note-paper-ink)',
    mutedVar: 'var(--en-note-paper-muted)',
    swatchVar: 'var(--en-note-paper-accent)',
  },
  sage: {
    key: 'sage',
    label: '薄荷绿',
    bgVar: 'var(--en-note-sage-bg)',
    borderVar: 'var(--en-note-sage-border)',
    accentVar: 'var(--en-note-sage-accent)',
    inkVar: 'var(--en-note-sage-ink)',
    mutedVar: 'var(--en-note-sage-muted)',
    swatchVar: 'var(--en-note-sage-accent)',
  },
  sand: {
    key: 'sand',
    label: '蜜桃粉',
    bgVar: 'var(--en-note-sand-bg)',
    borderVar: 'var(--en-note-sand-border)',
    accentVar: 'var(--en-note-sand-accent)',
    inkVar: 'var(--en-note-sand-ink)',
    mutedVar: 'var(--en-note-sand-muted)',
    swatchVar: 'var(--en-note-sand-accent)',
  },
  mist: {
    key: 'mist',
    label: '晴空蓝',
    bgVar: 'var(--en-note-mist-bg)',
    borderVar: 'var(--en-note-mist-border)',
    accentVar: 'var(--en-note-mist-accent)',
    inkVar: 'var(--en-note-mist-ink)',
    mutedVar: 'var(--en-note-mist-muted)',
    swatchVar: 'var(--en-note-mist-accent)',
  },
};

export function normalizeTagName(tag: string): string {
  return tag.trim().replace(/^#+/, '').toLowerCase();
}

/**
 * Deterministic FNV-1a 32-bit hash over UTF-16 code units.
 */
export function hashTag(tag: string): number {
  const normalized = normalizeTagName(tag);
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function getTagColorKey(tag: string): TagColorKey {
  const index = hashTag(tag) % TAG_COLOR_KEYS.length;
  return TAG_COLOR_KEYS[index];
}

export function getTagStyle(tag: string): TagPalette {
  return TAG_PALETTES[getTagColorKey(tag)];
}

export function getTagCssVars(tag: string): CSSProperties {
  const palette = getTagStyle(tag);
  return {
    backgroundColor: palette.bg,
    color: palette.text,
    borderColor: palette.border,
  };
}

export function getNoteToneMeta(tone: NoteColorTone): NoteToneMeta {
  return NOTE_TONE_META[tone] ?? NOTE_TONE_META.paper;
}

export function getNoteCardStyle(tone: NoteColorTone): CSSProperties {
  const meta = getNoteToneMeta(tone);
  return {
    backgroundColor: meta.bgVar,
    borderColor: meta.borderVar,
    color: meta.inkVar,
  };
}
