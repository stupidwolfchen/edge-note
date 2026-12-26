import { describe, expect, it } from 'vitest';
import {
  getNoteCardStyle,
  getNoteToneMeta,
  getTagColorKey,
  getTagCssVars,
  getTagStyle,
  hashTag,
  NOTE_TONE_META,
  TAG_COLOR_KEYS,
} from './colors';

describe('tag color hashing', () => {
  it('maps the same tag deterministically and ignores leading # and case', () => {
    expect(hashTag('#Work')).toBe(hashTag('work'));
    expect(hashTag('  #工作 ')).toBe(hashTag('工作'));
    expect(getTagColorKey('#工作')).toBe(getTagColorKey('工作'));
    expect(getTagStyle('#设计').key).toBe(getTagStyle('设计').key);
  });

  it('distributes tags across the 6 token-backed palettes without hardcoded hex', () => {
    const sampleTags = [
      '工作',
      '生活',
      '设计',
      '读书',
      '灵感',
      '复盘',
      '同步',
      '下厨',
      '社交',
      '习惯',
      'finance',
      'travel',
    ];
    const used = new Set(sampleTags.map((t) => getTagColorKey(t)));
    expect(used.size).toBeGreaterThanOrEqual(4);

    for (const key of used) {
      expect(TAG_COLOR_KEYS).toContain(key);
    }

    const cssVars = getTagCssVars('工作');
    expect(String(cssVars.backgroundColor)).toMatch(/^var\(--en-/);
    expect(String(cssVars.color)).toMatch(/^var\(--en-/);
    expect(String(cssVars.borderColor)).toMatch(/^var\(--en-/);
  });
});

describe('note tone metadata', () => {
  it('provides all 4 stationery tones backed by CSS custom properties', () => {
    for (const tone of ['paper', 'sage', 'sand', 'mist'] as const) {
      const meta = getNoteToneMeta(tone);
      expect(meta).toEqual(NOTE_TONE_META[tone]);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.bgVar).toMatch(/^var\(--en-note-/);
      expect(meta.borderVar).toMatch(/^var\(--en-note-/);
      expect(meta.accentVar).toMatch(/^var\(--en-note-/);
      const cardStyle = getNoteCardStyle(tone);
      expect(cardStyle.backgroundColor).toBe(meta.bgVar);
      expect(cardStyle.borderColor).toBe(meta.borderVar);
    }
  });
});
