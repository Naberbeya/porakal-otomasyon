import { describe, expect, it } from 'vitest';
import { cronMatches, nextRun, parseCron, pollCronsOf, ruleToCron, schedulesOf } from './schedule';

const at = (s: string) => new Date(s);

describe('ruleToCron', () => {
  it('n8n kural → cron', () => {
    expect(ruleToCron({ field: 'seconds', secondsInterval: 10 })).toBe('*/10 * * * * *');
    expect(ruleToCron({ field: 'minutes', minutesInterval: 5 })).toBe('0 */5 * * * *');
    expect(ruleToCron({ field: 'hours', hoursInterval: 2, triggerAtMinute: 15 })).toBe('0 15 */2 * * *');
    expect(ruleToCron({ field: 'days', daysInterval: 1, triggerAtHour: 9, triggerAtMinute: 30 })).toBe('0 30 9 */1 * *');
    expect(ruleToCron({ field: 'weeks', triggerAtDay: [1, 3], triggerAtHour: 8 })).toBe('0 0 8 * * 1,3');
    expect(ruleToCron({ field: 'months', triggerAtDayOfMonth: 15, monthsInterval: 2 })).toBe('0 0 0 15 */2 *');
    expect(ruleToCron({ field: 'cronExpression', expression: ' 0 15 * * 1-5 ' })).toBe('0 15 * * 1-5');
  });
  it('varsayılan kural günde bir (gece yarısı)', () => { expect(schedulesOf({})).toEqual(['0 0 0 */1 * *']); });
  it('geçersiz cron hata verir', () => {
    expect(() => schedulesOf({ rule: { interval: [{ field: 'cronExpression', expression: 'bozuk' }] } })).toThrow(/Invalid cron/);
    expect(() => parseCron('61 * * * * *')).toThrow(/out of range/);
  });
});

describe('cron eşleştirme', () => {
  it('5 alanlı ifade saniye 0 sayılır', () => {
    const c = parseCron('15 9 * * *');
    expect(cronMatches(c, at('2026-10-28T09:15:00'))).toBe(true);
    expect(cronMatches(c, at('2026-10-28T09:15:01'))).toBe(false);
  });
  it('aralık, liste, adım ve gün adları', () => {
    const c = parseCron('0 0 12 * * mon-fri');
    expect(cronMatches(c, at('2026-10-28T12:00:00'))).toBe(true);  // Çarşamba
    expect(cronMatches(c, at('2026-10-31T12:00:00'))).toBe(false); // Cumartesi
    expect(cronMatches(parseCron('*/20 * * * * *'), at('2026-10-28T10:00:40'))).toBe(true);
  });
  it('7 de pazar', () => { expect(cronMatches(parseCron('0 0 0 * * 7'), at('2026-11-01T00:00:00'))).toBe(true); });
  it('ay günü ve hafta günü ikisi de kısıtlıysa biri yeter', () => {
    const c = parseCron('0 0 0 1 * 1');
    expect(cronMatches(c, at('2026-10-26T00:00:00'))).toBe(true);  // Pazartesi
    expect(cronMatches(c, at('2026-11-01T00:00:00'))).toBe(true);  // ayın 1'i
    expect(cronMatches(c, at('2026-10-28T00:00:00'))).toBe(false);
  });
});

describe('nextRun', () => {
  it('sonraki tetiklenme zamanını bulur', () => {
    expect(nextRun('0 */5 * * * *', at('2026-10-28T10:02:30'))).toEqual(at('2026-10-28T10:05:00'));
    expect(nextRun('0 30 9 * * *', at('2026-10-28T10:00:00'))).toEqual(at('2026-10-29T09:30:00'));
  });
});

describe('Gmail Trigger Poll Times', () => {
  it('n8n modlarını cron\'a çevirir (varsayılan: her dakika)', () => {
    expect(pollCronsOf({})).toEqual(['0 * * * * *']);
    const crons = pollCronsOf({ pollTimes: { item: [
      { mode: 'everyHour', minute: 15 }, { mode: 'everyDay', hour: 9, minute: 30 }, { mode: 'everyWeek', weekday: '5', hour: 8, minute: 0 },
      { mode: 'everyMonth', dayOfMonth: 3, hour: 7, minute: 5 }, { mode: 'everyX', value: 10, unit: 'minutes' }, { mode: 'everyX', value: 3, unit: 'hours' }, { mode: 'custom', cronExpression: '0 0 12 * * mon-fri' },
    ] } });
    expect(crons).toEqual(['0 15 * * * *', '0 30 9 * * *', '0 0 8 * * 5', '0 5 7 3 * *', '0 */10 * * * *', '0 0 */3 * * *', '0 0 12 * * mon-fri']);
  });
  it('geçersiz mod veya cron hata verir', () => {
    expect(() => pollCronsOf({ pollTimes: { item: [{ mode: 'bilinmeyen' }] } })).toThrow('Unknown poll mode');
    expect(() => pollCronsOf({ pollTimes: { item: [{ mode: 'custom', cronExpression: 'yanlis' }] } })).toThrow();
  });
});
