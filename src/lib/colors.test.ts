import { describe, expect, it } from 'vitest';
import {
  getNoteCardStyle,
  getNoteToneMeta,
  getTagColorKey,
  getTagCssVars,
  getTagStyle,
  hashTag,
  NOTE_TONE_META,
  SCENE_META,
  TAG_COLOR_KEYS,
} from './colors';

describe('tag styling (modern neutral monochrome)', () => {
  it('keeps hashTag deterministic while normalizing leading # and case', () => {
    expect(hashTag('#Work')).toBe(hashTag('work'));
    expect(hashTag('  #工作 ')).toBe(hashTag('工作'));
  });

  it('returns calm neutral token-backed styles for all tags to prevent rainbow tag soup', () => {
    expect(TAG_COLOR_KEYS).toEqual(['neutral']);
    for (const tag of ['工作', '生活', '设计', '读书', '灵感', 'finance']) {
      expect(getTagColorKey(tag)).toBe('neutral');
      const style = getTagStyle(tag);
      expect(style.key).toBe('neutral');
      expect(style.bg).toBe('var(--en-surface-subtle)');
      expect(style.text).toBe('var(--en-text-secondary)');
      expect(style.border).toBe('var(--en-border)');
      const cssVars = getTagCssVars(tag);
      expect(cssVars.backgroundColor).toBe('var(--en-surface-subtle)');
      expect(cssVars.color).toBe('var(--en-text-secondary)');
      expect(cssVars.borderColor).toBe('var(--en-border)');
    }
  });
});

describe('note tone metadata and scene meta', () => {
  it('provides all 4 modern vivid stationery tones with solid ribbon tokens', () => {
    for (const tone of ['paper', 'sage', 'sand', 'mist'] as const) {
      const meta = getNoteToneMeta(tone);
      expect(meta).toEqual(NOTE_TONE_META[tone]);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.bgVar).toMatch(/^var\(--en-note-/);
      expect(meta.borderVar).toMatch(/^var\(--en-note-/);
      expect(meta.ribbonVar).toMatch(/^var\(--en-note-.*-ribbon\)$/);
      const cardStyle = getNoteCardStyle(tone);
      expect(cardStyle.backgroundColor).toBe(meta.bgVar);
      expect(cardStyle.borderColor).toBe(meta.borderVar);
    }
  });

  it('exposes SCENE_META for today, inbox, and notes', () => {
    expect(SCENE_META.today.label).toBe('今日');
    expect(SCENE_META.inbox.label).toBe('收集箱');
    expect(SCENE_META.notes.label).toBe('便签');
    expect(SCENE_META.today.bannerBgVar).toBe('var(--en-scene-banner-bg)');
  });
});
