import { describe, it, expect } from 'vitest';
import { cellTone, cellTitle, formatRate, rateTone, formatAgo, formatTokens, shortModel, hoursTone } from './openclawPresentation';

describe('openclawPresentation', () => {
  it('maps day cells to tones', () => {
    expect(cellTone({ date: 'd', ok: 0, failed: 0 })).toBe('none');
    expect(cellTone({ date: 'd', ok: 2, failed: 0 })).toBe('ok');
    expect(cellTone({ date: 'd', ok: 1, failed: 1 })).toBe('mixed');
    expect(cellTone({ date: 'd', ok: 0, failed: 3 })).toBe('fail');
    expect(cellTitle({ date: '2026-10-27', ok: 0, failed: 0 })).toContain('无运行');
    expect(cellTitle({ date: '2026-10-27', ok: 2, failed: 1 })).toBe('2026-10-27：成功 2 · 失败 1');
  });

  it('formats rates and tones', () => {
    expect(formatRate(null)).toBe('—');
    expect(formatRate(0.654)).toBe('65%');
    expect(rateTone(0.95)).toBe('ok');
    expect(rateTone(0.8)).toBe('warn');
    expect(rateTone(0.5)).toBe('bad');
    expect(rateTone(null)).toBe('warn');
  });

  it('formats relative time both ways', () => {
    const now = 1_000_000_000_000;
    expect(formatAgo(now - 5 * 60_000, now)).toBe('5 分钟前');
    expect(formatAgo(now - 3 * 3_600_000, now)).toBe('3 小时前');
    expect(formatAgo(now + 2 * 86_400_000, now)).toBe('2 天后');
    expect(formatAgo(null, now)).toBe('—');
  });

  it('formats tokens, models and age tones', () => {
    expect(formatTokens(950)).toBe('950');
    expect(formatTokens(46_213)).toBe('46k');
    expect(formatTokens(2_500_000)).toBe('2.5M');
    expect(shortModel('minimax/MiniMax-M3')).toBe('MiniMax-M3');
    expect(shortModel(null)).toBe('默认');
    expect(hoursTone(1, 30, 40)).toBe('ok');
    expect(hoursTone(31, 30, 40)).toBe('warn');
    expect(hoursTone(50, 30, 40)).toBe('bad');
  });
});
