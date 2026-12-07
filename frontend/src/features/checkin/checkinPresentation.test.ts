import { describe, it, expect } from 'vitest';
import { addDaysKey, dateTitle, heatTone, minutesLabel, progressText, recordedText } from './checkinPresentation';

describe('checkinPresentation', () => {
  it('moves dates across month boundaries', () => {
    expect(addDaysKey('2026-10-28', -1)).toBe('2026-10-27');
    expect(addDaysKey('2026-11-01', -1)).toBe('2026-10-31');
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('titles days relative to today', () => {
    expect(dateTitle('2026-10-28', '2026-10-28')).toBe('今天 · 10月28日 周三');
    expect(dateTitle('2026-10-27', '2026-10-28')).toBe('昨天 · 10月27日 周二');
    expect(dateTitle('2026-10-20', '2026-10-28')).toBe('10月20日 周二');
  });

  it('classifies heat and formats minutes', () => {
    expect(heatTone(0, 6)).toBe('none');
    expect(heatTone(3, 6)).toBe('part');
    expect(heatTone(6, 6)).toBe('full');
    expect(heatTone(0, 0)).toBe('none');
    expect(minutesLabel(0)).toBe('不计时');
    expect(minutesLabel(30)).toBe('30 分钟');
    expect(minutesLabel(60)).toBe('1 小时');
    expect(minutesLabel(90)).toBe('1 小时 30 分');
  });

  it('describes progress and what was recorded', () => {
    expect(progressText(3, 6, 90)).toBe('已完成 3 / 6 · 已记入 1 小时 30 分');
    expect(progressText(0, 6, 0)).toBe('已完成 0 / 6 · 已记入 0 分钟');
    expect(progressText(6, 6, 150)).toContain('全部完成');
    expect(recordedText({ checked: false, recordedMinutes: 0, automated: false })).toBe('');
    expect(recordedText({ checked: true, recordedMinutes: 30, automated: false })).toBe('已记入工作量 30 分钟');
    expect(recordedText({ checked: true, recordedMinutes: 0, automated: true })).toContain('自动化');
    expect(recordedText({ checked: true, recordedMinutes: 0, automated: false })).toBe('已完成（未计时）');
  });
});
