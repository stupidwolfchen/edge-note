import type { CSSProperties } from 'react';
import type { NoteColorTone } from '../types';

export type TagColorKey = 'neutral' | 'coral' | 'amber' | 'emerald' | 'sky' | 'violet' | 'rose';
export type SceneKey = 'today' | 'inbox' | 'notes';

export interface TagPalette {
  key: TagColorKey;
  bg: string;
  text: string;
  border: string;
  dot: string;
  vivid: string;
}

export const TAG_COLOR_KEYS: readonly TagColorKey[] = ['neutral'] as const;

const NEUTRAL_TAG_PALETTE: TagPalette = {
  key: 'neutral',
  bg: 'var(--en-surface-subtle)',
  text: 'var(--en-text-secondary)',
  border: 'var(--en-border)',
  dot: 'var(--en-text-muted)',
  vivid: 'var(--en-text-secondary)',
};

/**
 * Calm neutral monochrome tag tokens to eliminate noisy rainbow tag soup.
 * All keys map to neutral surface/border/text tokens while keeping the
 * record shape backwards-compatible.
 */
export const TAG_PALETTES: Record<TagColorKey, TagPalette> = {
  neutral: NEUTRAL_TAG_PALETTE,
  coral: NEUTRAL_TAG_PALETTE,
  amber: NEUTRAL_TAG_PALETTE,
  emerald: NEUTRAL_TAG_PALETTE,
  sky: NEUTRAL_TAG_PALETTE,
  violet: NEUTRAL_TAG_PALETTE,
  rose: NEUTRAL_TAG_PALETTE,
};

export interface SceneMeta {
  key: SceneKey;
  label: string;
  subtitle: string;
  accentVar: string;
  vividVar: string;
  softVar: string;
  borderVar: string;
  textVar: string;
  bannerBgVar: string;
}

export const SCENE_META: Record<SceneKey, SceneMeta> = {
  today: {
    key: 'today',
    label: '今日',
    subtitle: '专注当下，一件一件轻轻划掉',
    accentVar: 'var(--en-scene)',
    vividVar: 'var(--en-scene-vivid)',
    softVar: 'var(--en-scene-soft)',
    borderVar: 'var(--en-scene-border)',
    textVar: 'var(--en-scene-text)',
    bannerBgVar: 'var(--en-scene-banner-bg)',
  },
  inbox: {
    key: 'inbox',
    label: '收集箱',
    subtitle: '随时落笔，晚点再从容安排',
    accentVar: 'var(--en-scene)',
    vividVar: 'var(--en-scene-vivid)',
    softVar: 'var(--en-scene-soft)',
    borderVar: 'var(--en-scene-border)',
    textVar: 'var(--en-scene-text)',
    bannerBgVar: 'var(--en-scene-banner-bg)',
  },
  notes: {
    key: 'notes',
    label: '便签',
    subtitle: '留住灵感片段，随时一键转待办',
    accentVar: 'var(--en-scene)',
    vividVar: 'var(--en-scene-vivid)',
    softVar: 'var(--en-scene-soft)',
    borderVar: 'var(--en-scene-border)',
    textVar: 'var(--en-scene-text)',
    bannerBgVar: 'var(--en-scene-banner-bg)',
  },
};

export interface NoteToneMeta {
  key: NoteColorTone;
  label: string;
  bgVar: string;
  borderVar: string;
  ribbonVar: string;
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
    ribbonVar: 'var(--en-note-paper-ribbon)',
    accentVar: 'var(--en-note-paper-accent)',
    inkVar: 'var(--en-note-paper-ink)',
    mutedVar: 'var(--en-note-paper-muted)',
    swatchVar: 'var(--en-note-paper-ribbon)',
  },
  sand: {
    key: 'sand',
    label: '蜜桃粉',
    bgVar: 'var(--en-note-sand-bg)',
    borderVar: 'var(--en-note-sand-border)',
    ribbonVar: 'var(--en-note-sand-ribbon)',
    accentVar: 'var(--en-note-sand-accent)',
    inkVar: 'var(--en-note-sand-ink)',
    mutedVar: 'var(--en-note-sand-muted)',
    swatchVar: 'var(--en-note-sand-ribbon)',
  },
  sage: {
    key: 'sage',
    label: '薄荷绿',
    bgVar: 'var(--en-note-sage-bg)',
    borderVar: 'var(--en-note-sage-border)',
    ribbonVar: 'var(--en-note-sage-ribbon)',
    accentVar: 'var(--en-note-sage-accent)',
    inkVar: 'var(--en-note-sage-ink)',
    mutedVar: 'var(--en-note-sage-muted)',
    swatchVar: 'var(--en-note-sage-ribbon)',
  },
  mist: {
    key: 'mist',
    label: '晴空蓝',
    bgVar: 'var(--en-note-mist-bg)',
    borderVar: 'var(--en-note-mist-border)',
    ribbonVar: 'var(--en-note-mist-ribbon)',
    accentVar: 'var(--en-note-mist-accent)',
    inkVar: 'var(--en-note-mist-ink)',
    mutedVar: 'var(--en-note-mist-muted)',
    swatchVar: 'var(--en-note-mist-ribbon)',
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

export function getTagColorKey(_tag: string): TagColorKey {
  return 'neutral';
}

export function getTagStyle(_tag: string): TagPalette {
  return NEUTRAL_TAG_PALETTE;
}

export function getTagCssVars(_tag: string): CSSProperties {
  return {
    backgroundColor: NEUTRAL_TAG_PALETTE.bg,
    color: NEUTRAL_TAG_PALETTE.text,
    borderColor: NEUTRAL_TAG_PALETTE.border,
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
