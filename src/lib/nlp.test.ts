import { describe, expect, it } from 'vitest';
import {
  addDaysYmd,
  formatRecurrenceLabel,
  nextOccurrenceDate,
  parseTaskInput,
} from './nlp';

const BASE = '2026-12-26'; // Saturday

describe('parseTaskInput', () => {
  it('parses Chinese date, period time, tag, and priority', () => {
    const parsed = parseTaskInput('明天 下午3点半 准备产品评审 #工作 !重要', {
      baseDateYmd: BASE,
    });
    expect(parsed.cleanTitle).toBe('准备产品评审');
    expect(parsed.scheduledDate).toBe('2026-12-27');
    expect(parsed.dueTime).toBe('15:30');
    expect(parsed.tags).toEqual(['工作']);
    expect(parsed.priority).toBe('high');
    expect(parsed.recurrence).toBeNull();
    expect(parsed.tokens).toHaveLength(4);
  });

  it('parses 后天, 下周一, 周X, and English tomorrow', () => {
    expect(parseTaskInput('后天 拿快递', { baseDateYmd: BASE }).scheduledDate).toBe('2026-12-28');
    // Base is Saturday Dec 26, 2026 -> next week Monday is Dec 28, 2026
    expect(parseTaskInput('下周一 开周会', { baseDateYmd: BASE }).scheduledDate).toBe('2026-12-28');
    // Base is Wednesday Dec 23, 2026 -> next week Monday is Dec 28, 2026
    expect(parseTaskInput('下周一 开周会', { baseDateYmd: '2026-12-23' }).scheduledDate).toBe(
      '2026-12-28'
    );
    expect(parseTaskInput('周三 牙医', { baseDateYmd: BASE }).scheduledDate).toBe('2026-12-30');
    expect(parseTaskInput('Ship deck tomorrow 15:00 !high #release', { baseDateYmd: BASE })).toMatchObject({
      cleanTitle: 'Ship deck',
      scheduledDate: '2026-12-27',
      dueTime: '15:00',
      priority: 'high',
      tags: ['release'],
    });
  });

  it('parses 24-hour times, Chinese point times, and English am/pm', () => {
    expect(parseTaskInput('15:00 同步', { baseDateYmd: BASE }).dueTime).toBe('15:00');
    expect(parseTaskInput('上午9点15分 晨会', { baseDateYmd: BASE }).dueTime).toBe('09:15');
    expect(parseTaskInput('晚上8点 跑步', { baseDateYmd: BASE }).dueTime).toBe('20:00');
    expect(parseTaskInput('Call at 9:30am', { baseDateYmd: BASE }).dueTime).toBe('09:30');
    expect(parseTaskInput('Demo 3pm', { baseDateYmd: BASE }).dueTime).toBe('15:00');
    expect(parseTaskInput('无效时间 25:99 检查', { baseDateYmd: BASE }).dueTime).toBeNull();
  });

  it('parses all four recurrence rules without conflicting with weekday dates', () => {
    const daily = parseTaskInput('每天 21:00 写复盘', { baseDateYmd: BASE });
    expect(daily.recurrence).toEqual({ freq: 'daily' });
    expect(daily.dueTime).toBe('21:00');
    expect(daily.scheduledDate).toBeNull();

    const weekdays = parseTaskInput('工作日 检查邮件', { baseDateYmd: BASE });
    expect(weekdays.recurrence).toEqual({ freq: 'weekdays', weekdays: [1, 2, 3, 4, 5] });

    const weekly = parseTaskInput('每周一 写周报 #工作', { baseDateYmd: BASE });
    expect(weekly.recurrence).toEqual({ freq: 'weekly', weekdays: [1] });
    expect(weekly.scheduledDate).toBeNull();
    expect(weekly.tags).toEqual(['工作']);

    const weeklyMulti = parseTaskInput('每周一三五 健身', { baseDateYmd: BASE });
    expect(weeklyMulti.recurrence).toEqual({ freq: 'weekly', weekdays: [1, 3, 5] });
    expect(formatRecurrenceLabel(weeklyMulti.recurrence!)).toBe('每周一、三、五');

    const monthly = parseTaskInput('每月15日 交信用卡账单', { baseDateYmd: BASE });
    expect(monthly.recurrence).toEqual({ freq: 'monthly', dayOfMonth: 15 });
    expect(formatRecurrenceLabel(monthly.recurrence!)).toBe('每月15日');

    const monthEnd = parseTaskInput('每月最后一天 结算', { baseDateYmd: BASE });
    expect(monthEnd.recurrence).toEqual({ freq: 'monthly', dayOfMonth: 31 });
    expect(formatRecurrenceLabel(monthEnd.recurrence!)).toBe('每月月末');
  });

  it('supports per-token dismiss via ignoredTokenIds', () => {
    const initial = parseTaskInput('明天 15:00 写文档 #产品 !急', { baseDateYmd: BASE });
    const dateToken = initial.allTokens.find((t) => t.kind === 'date')!;
    const priToken = initial.allTokens.find((t) => t.kind === 'priority')!;

    const dismissed = parseTaskInput('明天 15:00 写文档 #产品 !急', {
      baseDateYmd: BASE,
      ignoredTokenIds: [dateToken.id, priToken.id],
    });

    expect(dismissed.scheduledDate).toBeNull();
    expect(dismissed.priority).toBe('normal');
    expect(dismissed.dueTime).toBe('15:00');
    expect(dismissed.tags).toEqual(['产品']);
    expect(dismissed.cleanTitle).toContain('明天');
    expect(dismissed.cleanTitle).toContain('!急');
    expect(dismissed.tokens).toHaveLength(2);
    expect(dismissed.allTokens.filter((t) => t.ignored)).toHaveLength(2);
  });

  it('handles URL fragments without treating them as tags', () => {
    const parsed = parseTaskInput('查看 https://tauri.app/v2/#start #开发', {
      baseDateYmd: BASE,
    });
    expect(parsed.tags).toEqual(['开发']);
  });
});

describe('nextOccurrenceDate', () => {
  it('advances daily, weekdays, weekly, and clamps monthly end-of-month dates', () => {
    expect(addDaysYmd('2026-12-31', 1)).toBe('2027-01-01');
    expect(nextOccurrenceDate('2026-12-26', { freq: 'daily' }, '2026-12-26')).toBe('2026-12-27');
    // Saturday -> Monday
    expect(nextOccurrenceDate('2026-12-26', { freq: 'weekdays' }, '2026-12-26')).toBe('2026-12-28');
    // Friday -> Monday
    expect(nextOccurrenceDate('2026-12-25', { freq: 'weekdays' }, '2026-12-25')).toBe('2026-12-28');
    // Weekly Mon/Wed/Fri from Sat Dec 26 -> Mon Dec 28
    expect(
      nextOccurrenceDate('2026-12-26', { freq: 'weekly', weekdays: [1, 3, 5] }, '2026-12-26')
    ).toBe('2026-12-28');
    // Monthly Jan 31 -> Feb 28 (non-leap 2027)
    expect(
      nextOccurrenceDate('2027-01-31', { freq: 'monthly', dayOfMonth: 31 }, '2027-01-31')
    ).toBe('2027-02-28');
    // Monthly Jan 31 -> Feb 29 (leap 2028)
    expect(
      nextOccurrenceDate('2028-01-31', { freq: 'monthly', dayOfMonth: 31 }, '2028-01-31')
    ).toBe('2028-02-29');
  });
});
