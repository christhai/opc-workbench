import { describe, it, expect } from 'vitest';
import { agentLabel, agoText, changeDetail, driftText, formatDate, latestChangeLine, recency, versionLabel } from './skillsPresentation';

const DAY = 86_400_000;
const now = new Date(2026, 10, 4, 12, 0).getTime();

describe('skills presentation', () => {
  it('labels versions and agents', () => {
    expect(versionLabel({ version: '1.2.0' })).toBe('v1.2.0');
    expect(versionLabel({ version: 'v3' })).toBe('v3');
    expect(versionLabel({ version: null })).toBe('未标版本');
    expect([agentLabel('ops'), agentLabel('writer'), agentLabel('main'), agentLabel('x')]).toEqual(['ops', 'writer', 'main', 'x']);
  });

  it('formats dates and relative age', () => {
    expect(formatDate(new Date(2026, 10, 3, 9, 5).getTime())).toBe('11-03 09:05');
    expect(agoText(now - 3 * 3_600_000, now)).toBe('3 小时前');
    expect(agoText(now - 1000, now)).toBe('刚刚');
    expect(agoText(now - 5 * DAY, now)).toBe('5 天前');
    expect(agoText(now - 120 * DAY, now)).toBe('4 个月前');
    expect([recency(now - 2 * DAY, now), recency(now - 20 * DAY, now), recency(now - 90 * DAY, now)]).toEqual(['new', 'recent', 'old']);
  });

  it('says what changed recently: change record first, then recently modified files, otherwise nothing', () => {
    const change = { at: now - DAY, agent: 'ops', fromRev: 'a', toRev: 'b', added: ['x/new.js'], modified: ['run.sh'], removed: ['old.py'], summary: '改了 3 个文件（新增 1、修改 1、删除 1）：new.js、run.sh、old.py' };
    expect(latestChangeLine({ changes: [change], recentFiles: [] }, now)).toBe('11-03 12:00　改了 3 个文件（新增 1、修改 1、删除 1）：new.js、run.sh、old.py');
    const files = ['a.js', 'dir/b.py', 'c.sh', 'd.md', 'e.txt'].map((path, i) => ({ path, at: now - (i + 1) * 3_600_000, agent: 'ops' }));
    expect(latestChangeLine({ changes: [], recentFiles: files }, now)).toBe('11-04 11:00　改过 5 个文件：a.js、b.py、c.sh、d.md 等');
    expect(latestChangeLine({ changes: [], recentFiles: [] }, now)).toBe('近两周没有改动');
    expect(latestChangeLine({ changes: [{ ...change, at: now - 40 * DAY }], recentFiles: [] }, now)).toBe('近两周没有改动');
    expect(changeDetail(change)).toEqual(['＋ x/new.js', '～ run.sh', '－ old.py']);
  });

  it('explains copy drift', () => {
    expect(driftText({ drift: null })).toBeNull();
    expect(driftText({ drift: { newerAgent: 'ops', differentFiles: 3 } })).toBe('副本不一致：ops 里的较新，有 3 个文件不同');
  });
});
