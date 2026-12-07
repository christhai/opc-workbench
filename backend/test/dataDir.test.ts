import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { resolveDataDir } from '../src/config/dataDir';

const src = '/app/backend/src';

describe('resolveDataDir', () => {
  it('uses data/ for real mode', () => {
    expect(resolveDataDir({}, src)).toBe(join('/app/backend', 'data'));
    expect(resolveDataDir({ WORKBENCH_DEMO_MODE: 'false' }, src)).toBe(join('/app/backend', 'data'));
  });

  it('keeps demo data away from the real database', () => {
    expect(resolveDataDir({ WORKBENCH_DEMO_MODE: 'true' }, src)).toBe(join('/app/backend', 'data', 'demo'));
  });

  it('lets WORKBENCH_DATA_DIR win in both modes', () => {
    expect(resolveDataDir({ WORKBENCH_DATA_DIR: '/private/x', WORKBENCH_DEMO_MODE: 'true' }, src)).toBe('/private/x');
    expect(resolveDataDir({ WORKBENCH_DATA_DIR: '  ' }, src)).toBe(join('/app/backend', 'data'));
  });
});
