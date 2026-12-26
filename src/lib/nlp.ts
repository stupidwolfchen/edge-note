import type { RecurrenceRule, TaskPriority } from '../types';

export type NlpTokenKind = 'date' | 'time' | 'recurrence' | 'tag' | 'priority';

export interface NlpToken {
  id: string;
  kind: NlpTokenKind;
  raw: string;
  label: string;
  start: number;
  end: number;
  ignored: boolean;
  value: string | RecurrenceRule | TaskPriority;
}

export interface ParsedTaskInput {
  rawText: string;
  cleanTitle: string;
  scheduledDate: string | null;
  dueTime: string | null;
  priority: TaskPriority;
  tags: string[];
  recurrence: RecurrenceRule | null;
  /** Active (non-ignored) extracted tokens */
  tokens: NlpToken[];
  /** All extracted tokens including dismissed ones so UI can offer restore */
  allTokens: NlpToken[];
}

export interface ParseTaskOptions {
  baseDateYmd?: string;
  ignoredTokenIds?: Iterable<string>;
}

const WEEKDAY_MAP: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};

const EN_WEEKDAY_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const WEEKDAY_CN = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getLocalTodayYmd(now: Date = new Date()): string {
  return formatYmd(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function parseYmd(ymd: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  return { year, month, day };
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const parsed = parseYmd(ymd);
  if (!parsed) return ymd;
  const dt = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + deltaDays));
  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function getWeekdayFromYmd(ymd: string): number {
  const parsed = parseYmd(ymd);
  if (!parsed) return 0;
  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
}

export function compareYmd(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function formatRecurrenceLabel(rule: RecurrenceRule): string {
  switch (rule.freq) {
    case 'daily':
      return '每天';
    case 'weekdays':
      return '工作日';
    case 'weekly': {
      const days = [...new Set(rule.weekdays ?? [])]
        .filter((d) => d >= 0 && d <= 6)
        .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      if (days.length === 0) return '每周';
      if (days.length === 1) return `每${WEEKDAY_CN[days[0]]}`;
      return `每周${days.map((d) => WEEKDAY_CN[d].slice(1)).join('、')}`;
    }
    case 'monthly': {
      const dom = rule.dayOfMonth ?? 1;
      return dom >= 31 ? '每月月末' : `每月${dom}日`;
    }
  }
}

/**
 * Mirrors edgenote-core's recurrence calculation, clamping monthly days
 * to the end of shorter months (e.g., Jan 31 -> Feb 28/29).
 */
export function nextOccurrenceDate(
  baseYmd: string,
  rule: RecurrenceRule,
  todayYmd: string
): string {
  const anchor = compareYmd(baseYmd, todayYmd) >= 0 ? baseYmd : todayYmd;

  if (rule.freq === 'daily') {
    return addDaysYmd(anchor, 1);
  }

  if (rule.freq === 'weekdays') {
    let candidate = addDaysYmd(anchor, 1);
    while (true) {
      const dow = getWeekdayFromYmd(candidate);
      if (dow >= 1 && dow <= 5) return candidate;
      candidate = addDaysYmd(candidate, 1);
    }
  }

  if (rule.freq === 'weekly') {
    const validDays =
      rule.weekdays && rule.weekdays.length > 0
        ? new Set(rule.weekdays.filter((d) => d >= 0 && d <= 6))
        : new Set([getWeekdayFromYmd(baseYmd)]);
    for (let offset = 1; offset <= 7; offset += 1) {
      const candidate = addDaysYmd(anchor, offset);
      if (validDays.has(getWeekdayFromYmd(candidate))) {
        return candidate;
      }
    }
    return addDaysYmd(anchor, 7);
  }

  // monthly
  const parsed = parseYmd(anchor) ?? parseYmd(todayYmd)!;
  const targetDom = Math.min(Math.max(rule.dayOfMonth ?? parsed.day, 1), 31);
  let nextYear = parsed.year;
  let nextMonth = parsed.month + 1;
  if (nextMonth > 12) {
    nextMonth = 1;
    nextYear += 1;
  }
  const clampedDay = Math.min(targetDom, daysInMonth(nextYear, nextMonth));
  return formatYmd(nextYear, nextMonth, clampedDay);
}

function formatDateChipLabel(targetYmd: string, baseYmd: string): string {
  if (targetYmd === baseYmd) return '今天';
  if (targetYmd === addDaysYmd(baseYmd, 1)) return '明天';
  if (targetYmd === addDaysYmd(baseYmd, 2)) return '后天';
  const parsed = parseYmd(targetYmd);
  if (!parsed) return targetYmd;
  const dow = getWeekdayFromYmd(targetYmd);
  return `${parsed.month}/${parsed.day} ${WEEKDAY_CN[dow]}`;
}

function resolveNextWeekWeekday(baseYmd: string, targetDow: number): string {
  const todayDow = getWeekdayFromYmd(baseYmd);
  const isoToday = (todayDow + 6) % 7; // Mon=0..Sun=6
  const isoTarget = (targetDow + 6) % 7;
  const daysToNextMonday = 7 - isoToday;
  return addDaysYmd(baseYmd, daysToNextMonday + isoTarget);
}

function resolveUpcomingWeekday(baseYmd: string, targetDow: number): string {
  const todayDow = getWeekdayFromYmd(baseYmd);
  const diff = (targetDow - todayDow + 7) % 7;
  return addDaysYmd(baseYmd, diff);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function applyChinesePeriod(hour: number, period: string | undefined): number {
  if (!period) return hour;
  if (period === '下午' || period === '傍晚' || period === '晚上' || period === '夜间') {
    if (hour >= 1 && hour <= 11) return hour + 12;
    if (hour === 12 && (period === '晚上' || period === '夜间')) return 0;
  }
  if (period === '中午' && hour >= 1 && hour <= 4) {
    return hour + 12;
  }
  if ((period === '上午' || period === '早上' || period === '早晨' || period === '凌晨') && hour === 12) {
    return 0;
  }
  return hour;
}

interface Span {
  start: number;
  end: number;
}

function overlaps(spans: Span[], start: number, end: number): boolean {
  return spans.some((s) => start < s.end && end > s.start);
}

function parseWeekdayChars(raw: string): number[] {
  const days: number[] = [];
  for (const ch of raw) {
    const dow = WEEKDAY_MAP[ch];
    if (typeof dow === 'number' && !days.includes(dow)) {
      days.push(dow);
    }
  }
  return days;
}

function makeTokenId(kind: NlpTokenKind, raw: string, start: number): string {
  return `${kind}:${raw}:${start}`;
}

export function parseTaskInput(
  rawText: string,
  options: ParseTaskOptions = {}
): ParsedTaskInput {
  const baseDateYmd = options.baseDateYmd ?? getLocalTodayYmd();
  const ignoredSet = new Set(options.ignoredTokenIds ?? []);
  const occupied: Span[] = [];
  const candidates: Omit<NlpToken, 'ignored'>[] = [];

  const claim = (
    kind: NlpTokenKind,
    start: number,
    end: number,
    raw: string,
    label: string,
    value: NlpToken['value']
  ) => {
    if (overlaps(occupied, start, end)) return false;
    occupied.push({ start, end });
    candidates.push({
      id: makeTokenId(kind, raw, start),
      kind,
      raw,
      label,
      start,
      end,
      value,
    });
    return true;
  };

  // 1. Priority (!重要 / !急 / !紧急 / !高 / !high / !urgent / !p1 / !!)
  const priorityRe = /(?<![A-Za-z0-9])(!(?:重要|紧急|急|高|high|urgent|p1)|!!)(?![A-Za-z0-9])/gi;
  for (const m of rawText.matchAll(priorityRe)) {
    const raw = m[1];
    const start = m.index ?? 0;
    claim('priority', start, start + raw.length, raw, '重要', 'high');
    break;
  }

  // 2. Tags (#标签, avoid fragment identifiers inside URLs)
  const tagRe = /(?:^|[\s,，;；])(#([\p{L}\p{N}_\-/]+))/gu;
  for (const m of rawText.matchAll(tagRe)) {
    const full = m[0];
    const raw = m[1];
    const tag = m[2];
    const start = (m.index ?? 0) + (full.length - raw.length);
    claim('tag', start, start + raw.length, raw, `#${tag}`, tag);
  }

  // 3. Recurrence (MUST run before date so 每周一 is not also parsed as 周一)
  const monthlyEndRe = /每月最后一天/g;
  for (const m of rawText.matchAll(monthlyEndRe)) {
    const raw = m[0];
    const start = m.index ?? 0;
    const rule: RecurrenceRule = { freq: 'monthly', dayOfMonth: 31 };
    claim('recurrence', start, start + raw.length, raw, formatRecurrenceLabel(rule), rule);
  }

  const monthlyRe = /每月\s*(\d{1,2})\s*[日号]/g;
  for (const m of rawText.matchAll(monthlyRe)) {
    const day = Number(m[1]);
    if (day >= 1 && day <= 31) {
      const raw = m[0];
      const start = m.index ?? 0;
      const rule: RecurrenceRule = { freq: 'monthly', dayOfMonth: day };
      claim('recurrence', start, start + raw.length, raw, formatRecurrenceLabel(rule), rule);
    }
  }

  const weeklyMultiRe = /每(?:周|星期|礼拜)([一二三四五六日天](?:[、,，/和与及\s]*[一二三四五六日天])*)/g;
  for (const m of rawText.matchAll(weeklyMultiRe)) {
    const weekdays = parseWeekdayChars(m[1]);
    if (weekdays.length > 0) {
      const raw = m[0];
      const start = m.index ?? 0;
      const rule: RecurrenceRule = { freq: 'weekly', weekdays };
      claim('recurrence', start, start + raw.length, raw, formatRecurrenceLabel(rule), rule);
    }
  }

  const weekdayRecRe = /(?:(?:每个?)?工作日|\bweekdays?\b|\bevery\s+weekday\b)/gi;
  for (const m of rawText.matchAll(weekdayRecRe)) {
    const raw = m[0];
    const start = m.index ?? 0;
    const rule: RecurrenceRule = { freq: 'weekdays', weekdays: [1, 2, 3, 4, 5] };
    claim('recurrence', start, start + raw.length, raw, formatRecurrenceLabel(rule), rule);
  }

  const dailyRe = /(?:每天|每日|\bdaily\b|\bevery\s+day\b|\beveryday\b)/gi;
  for (const m of rawText.matchAll(dailyRe)) {
    const raw = m[0];
    const start = m.index ?? 0;
    const rule: RecurrenceRule = { freq: 'daily' };
    claim('recurrence', start, start + raw.length, raw, formatRecurrenceLabel(rule), rule);
  }

  const simpleMonthlyEnRe = /\b(?:monthly|every\s+month)\b/gi;
  for (const m of rawText.matchAll(simpleMonthlyEnRe)) {
    const base = parseYmd(baseDateYmd);
    const raw = m[0];
    const start = m.index ?? 0;
    const rule: RecurrenceRule = { freq: 'monthly', dayOfMonth: base?.day ?? 1 };
    claim('recurrence', start, start + raw.length, raw, formatRecurrenceLabel(rule), rule);
  }

  const simpleWeeklyEnRe = /\b(?:weekly|every\s+week)\b/gi;
  for (const m of rawText.matchAll(simpleWeeklyEnRe)) {
    const raw = m[0];
    const start = m.index ?? 0;
    const rule: RecurrenceRule = { freq: 'weekly', weekdays: [getWeekdayFromYmd(baseDateYmd)] };
    claim('recurrence', start, start + raw.length, raw, formatRecurrenceLabel(rule), rule);
  }

  // 4. Dates
  const ymdRe = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g;
  for (const m of rawText.matchAll(ymdRe)) {
    const candidate = formatYmd(Number(m[1]), Number(m[2]), Number(m[3]));
    if (parseYmd(candidate)) {
      const raw = m[0];
      const start = m.index ?? 0;
      claim('date', start, start + raw.length, raw, formatDateChipLabel(candidate, baseDateYmd), candidate);
    }
  }

  const cnMonthDayRe = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g;
  for (const m of rawText.matchAll(cnMonthDayRe)) {
    const base = parseYmd(baseDateYmd)!;
    const month = Number(m[1]);
    const day = Number(m[2]);
    let year = base.year;
    if (month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)) {
      let candidate = formatYmd(year, month, day);
      if (compareYmd(candidate, baseDateYmd) < 0) {
        year += 1;
        if (day <= daysInMonth(year, month)) {
          candidate = formatYmd(year, month, day);
        }
      }
      const raw = m[0];
      const start = m.index ?? 0;
      claim('date', start, start + raw.length, raw, formatDateChipLabel(candidate, baseDateYmd), candidate);
    }
  }

  const nextWeekCnRe = /下(?:个)?(?:周|星期|礼拜)([一二三四五六日天])/g;
  for (const m of rawText.matchAll(nextWeekCnRe)) {
    const dow = WEEKDAY_MAP[m[1]];
    if (typeof dow === 'number') {
      const target = resolveNextWeekWeekday(baseDateYmd, dow);
      const raw = m[0];
      const start = m.index ?? 0;
      claim('date', start, start + raw.length, raw, formatDateChipLabel(target, baseDateYmd), target);
    }
  }

  const nextWeekEnRe = /\bnext\s+(sun(?:day)?|mon(?:day)?|tues?(?:day)?|wed(?:nesday)?|thur?s?(?:day)?|fri(?:day)?|sat(?:urday)?)\b/gi;
  for (const m of rawText.matchAll(nextWeekEnRe)) {
    const dow = EN_WEEKDAY_MAP[m[1].toLowerCase()];
    if (typeof dow === 'number') {
      const target = resolveNextWeekWeekday(baseDateYmd, dow);
      const raw = m[0];
      const start = m.index ?? 0;
      claim('date', start, start + raw.length, raw, formatDateChipLabel(target, baseDateYmd), target);
    }
  }

  const thisWeekCnRe = /(?:本周|这周|周|星期|礼拜)([一二三四五六日天])/g;
  for (const m of rawText.matchAll(thisWeekCnRe)) {
    const dow = WEEKDAY_MAP[m[1]];
    if (typeof dow === 'number') {
      const target = resolveUpcomingWeekday(baseDateYmd, dow);
      const raw = m[0];
      const start = m.index ?? 0;
      claim('date', start, start + raw.length, raw, formatDateChipLabel(target, baseDateYmd), target);
    }
  }

  const relativeDates: Array<{ re: RegExp; offset: number }> = [
    { re: /大后天/g, offset: 3 },
    { re: /后天|後天/g, offset: 2 },
    { re: /明天|明日|\btomorrow\b|\btmr\b/gi, offset: 1 },
    { re: /今天|今日|\btoday\b/gi, offset: 0 },
  ];
  for (const { re, offset } of relativeDates) {
    for (const m of rawText.matchAll(re)) {
      const target = addDaysYmd(baseDateYmd, offset);
      const raw = m[0];
      const start = m.index ?? 0;
      claim('date', start, start + raw.length, raw, formatDateChipLabel(target, baseDateYmd), target);
    }
  }

  // 5. Times
  const cnTimeColonRe = /(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜间)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/g;
  for (const m of rawText.matchAll(cnTimeColonRe)) {
    const period = m[1];
    let hour = Number(m[2]);
    const minute = Number(m[3]);
    if (minute >= 0 && minute <= 59 && hour >= 0 && hour <= 23) {
      hour = applyChinesePeriod(hour, period);
      if (hour >= 0 && hour <= 23) {
        const hhmm = `${pad2(hour)}:${pad2(minute)}`;
        const raw = m[0].trim();
        const rawOffset = m[0].indexOf(raw);
        const start = (m.index ?? 0) + rawOffset;
        claim('time', start, start + raw.length, raw, hhmm, hhmm);
      }
    }
  }

  const cnTimePointRe = /(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜间)?\s*(\d{1,2})\s*点\s*(半|(\d{1,2})\s*分?)?/g;
  for (const m of rawText.matchAll(cnTimePointRe)) {
    const period = m[1];
    let hour = Number(m[2]);
    const minute = m[3] === '半' ? 30 : m[4] ? Number(m[4]) : 0;
    if (minute >= 0 && minute <= 59 && hour >= 0 && hour <= 23) {
      hour = applyChinesePeriod(hour, period);
      if (hour >= 0 && hour <= 23) {
        const hhmm = `${pad2(hour)}:${pad2(minute)}`;
        const raw = m[0].trim();
        const rawOffset = m[0].indexOf(raw);
        const start = (m.index ?? 0) + rawOffset;
        claim('time', start, start + raw.length, raw, hhmm, hhmm);
      }
    }
  }

  const enTimeRe = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/gi;
  for (const m of rawText.matchAll(enTimeRe)) {
    let hour = Number(m[1]);
    const minute = m[2] ? Number(m[2]) : 0;
    const meridiem = m[3].toLowerCase();
    if (hour >= 1 && hour <= 12 && minute >= 0 && minute <= 59) {
      if (meridiem === 'pm' && hour !== 12) hour += 12;
      if (meridiem === 'am' && hour === 12) hour = 0;
      const hhmm = `${pad2(hour)}:${pad2(minute)}`;
      const raw = m[0];
      const start = m.index ?? 0;
      claim('time', start, start + raw.length, raw, hhmm, hhmm);
    }
  }

  // Sort tokens by appearance order
  candidates.sort((a, b) => a.start - b.start);

  const allTokens: NlpToken[] = candidates.map((token) => ({
    ...token,
    ignored: ignoredSet.has(token.id),
  }));

  let scheduledDate: string | null = null;
  let dueTime: string | null = null;
  let priority: TaskPriority = 'normal';
  let recurrence: RecurrenceRule | null = null;
  const tags: string[] = [];
  const activeTokens: NlpToken[] = [];

  for (const token of allTokens) {
    if (token.ignored) continue;
    activeTokens.push(token);
    switch (token.kind) {
      case 'date':
        if (scheduledDate === null) scheduledDate = token.value as string;
        break;
      case 'time':
        if (dueTime === null) dueTime = token.value as string;
        break;
      case 'priority':
        priority = 'high';
        break;
      case 'recurrence':
        if (recurrence === null) recurrence = token.value as RecurrenceRule;
        break;
      case 'tag': {
        const tag = token.value as string;
        if (!tags.includes(tag)) tags.push(tag);
        break;
      }
    }
  }

  // Strip active (non-ignored) token spans to produce cleanTitle
  const stripSpans = activeTokens
    .map((t) => ({ start: t.start, end: t.end }))
    .sort((a, b) => b.start - a.start);
  let title = rawText;
  for (const span of stripSpans) {
    title = `${title.slice(0, span.start)} ${title.slice(span.end)}`;
  }
  const cleanTitle = title.replace(/\s+/g, ' ').replace(/^[,，、;；\s]+|[,，、;；\s]+$/g, '').trim();

  return {
    rawText,
    cleanTitle: cleanTitle || rawText.trim(),
    scheduledDate,
    dueTime,
    priority,
    tags,
    recurrence,
    tokens: activeTokens,
    allTokens,
  };
}
