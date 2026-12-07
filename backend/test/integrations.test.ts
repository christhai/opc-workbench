import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { detectOpencli, integrationsInfo, platformsInfo } from '../src/integrations';
import { WorkLogService, WorkLogStore } from '../src/services/workLog';

const dirs: string[] = [];
function makeWorkLog(): WorkLogService {
  const d = mkdtempSync(join(tmpdir(), 'opc-integrations-'));
  dirs.push(d);
  return new WorkLogService(new WorkLogStore(join(d, 'w.sqlite')));
}
const noOpencli = async () => null;

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('platformsInfo', () => {
  it('marks everything unconfigured by default and bilibili/zhihu as planned', () => {
    const p = Object.fromEntries(platformsInfo({}).map((x) => [x.id, x.state]));
    expect(p).toEqual({ xhs: 'unconfigured', wechat: 'unconfigured', zsxq: 'unconfigured', bilibili: 'planned', zhihu: 'planned' });
  });

  it('reflects env configuration', () => {
    const p = Object.fromEntries(platformsInfo({ XHS_ACCOUNT_KEY: 'abc', WORKBENCH_CDP_URL: 'http://127.0.0.1:9222', ZSXQ_GROUP_ID: '123456' }).map((x) => [x.id, x.state]));
    expect(p.xhs).toBe('configured');
    expect(p.wechat).toBe('configured');
    expect(p.zsxq).toBe('configured');
  });

  it('needs both the browser and the account key for xiaohongshu', () => {
    const state = (env: NodeJS.ProcessEnv) => platformsInfo(env).find((x) => x.id === 'xhs')?.state;
    expect(state({ XHS_ACCOUNT_KEY: 'abc' })).toBe('unconfigured');
    expect(state({ WORKBENCH_CDP_URL: 'http://127.0.0.1:9222' })).toBe('unconfigured');
  });

  it('needs a group id for zsxq', () => {
    const p = Object.fromEntries(platformsInfo({ WORKBENCH_CDP_URL: 'http://127.0.0.1:9222' }).map((x) => [x.id, x.state]));
    expect(p.zsxq).toBe('unconfigured');
  });
});

describe('platform steps', () => {
  it('gives every platform its own connection steps, and the CDP platforms point at the shared Chrome setup', () => {
    const list = platformsInfo({});
    expect(list.every((p) => p.steps.length >= 3)).toBe(true);
    for (const id of ['xhs', 'wechat', 'zsxq']) expect(list.find((p) => p.id === id)?.steps[0]).toContain('WORKBENCH_CDP_URL');
  });

  it('never puts a secret value into the steps', () => {
    const text = JSON.stringify(platformsInfo({ ZSXQ_GROUP_ID: '987654321', XHS_ACCOUNT_KEY: 'abcabcabcabcabcabcabcabc', WORKBENCH_AGENT_TOKEN: 'tok' }));
    for (const v of ['987654321', 'abcabcabcabcabcabcabcabc', 'tok"']) expect(text).not.toContain(v);
  });
});

describe('integrationsInfo', () => {
  it('reports token presence without leaking it and the last agent write', async () => {
    const workLog = makeWorkLog();
    const none = await integrationsInfo({ workLog }, { WORKBENCH_AGENT_TOKEN: 'super-secret-token' }, noOpencli);
    expect(none.agents.tokenConfigured).toBe(true);
    expect(none.agents.lastWriteAt).toBeNull();
    expect(JSON.stringify(none)).not.toContain('super-secret-token');
    expect((await integrationsInfo({ workLog }, {}, noOpencli)).agents.tokenConfigured).toBe(false);

    workLog.store.add({ date: '2026-12-01', line: 'agent', type: '产品研发', hours: 1, note: 'x', outcome: null }, { source: 'agent' });
    expect((await integrationsInfo({ workLog }, {}, noOpencli)).agents.lastWriteAt).not.toBeNull();
  });

  it('lists the supported agent clients', async () => {
    expect((await integrationsInfo({ workLog: makeWorkLog() }, {}, noOpencli)).agents.clients.map((c) => c.id)).toEqual(['openclaw', 'claude-code', 'workbuddy', 'other']);
  });
});

describe('opencli supplement', () => {
  it('reports it as missing, with setup steps, when the command is unavailable', async () => {
    const info = await integrationsInfo({ workLog: makeWorkLog() }, {}, noOpencli);
    expect(info.supplements[0]).toMatchObject({ id: 'opencli', state: 'missing', version: null });
    expect(info.supplements[0].steps.length).toBeGreaterThanOrEqual(4);
  });

  it('reports the version when detected', async () => {
    const info = await integrationsInfo({ workLog: makeWorkLog() }, {}, async () => '2.0.3');
    expect(info.supplements[0]).toMatchObject({ state: 'installed', version: '2.0.3' });
  });

  it('never runs the command in demo mode', async () => {
    let called = false;
    await integrationsInfo({ workLog: makeWorkLog() }, { WORKBENCH_DEMO_MODE: 'true' }, async () => { called = true; return '1'; });
    expect(called).toBe(false);
  });

  it('detectOpencli returns null when the binary does not exist', async () => {
    expect(await detectOpencli({ OPENCLI_BIN: '/nonexistent/opencli-for-test' })).toBeNull();
  });
});
