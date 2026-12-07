import { describe, expect, it } from 'vitest';
import { buildNavGroups } from '../components/navConfig';
import { enabledPlugins, type PluginsInfo } from './index';

const info = (enabled: string[]): PluginsInfo => ({ enabled, available: [], demo: false });

describe('automation hub', () => {
  it('is hidden when no assistant plugin is enabled', () => {
    expect(enabledPlugins(info([])).map((p) => p.id)).toEqual([]);
  });

  it.each([['openclaw'], ['workbuddy'], ['claude-code']])('shows one 自动化 entry when %s is enabled', (id) => {
    const plugins = enabledPlugins(info([id]));
    const groups = buildNavGroups(plugins);
    expect(groups.filter((g) => g.label === '自动化')).toHaveLength(1);
    expect(groups.some((g) => g.label.includes('OpenClaw'))).toBe(false);
  });

  it('keeps a single nav entry with several assistants and keeps the legacy /openclaw route registered', () => {
    const plugins = enabledPlugins(info(['openclaw', 'workbuddy', 'claude-code']));
    expect(buildNavGroups(plugins).filter((g) => g.label === '自动化')).toHaveLength(1);
    expect(plugins.map((p) => p.route).sort()).toEqual(['/automation', '/openclaw']);
  });
});
