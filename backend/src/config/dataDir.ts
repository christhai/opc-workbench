import { join } from 'node:path';

/**
 * 数据目录：显式设置 WORKBENCH_DATA_DIR 时用它；
 * 演示模式下默认用 data/demo，这样虚构数据永远不会写进真实数据库，之后切到正式模式也不会看到假数据。
 */
export function resolveDataDir(env: NodeJS.ProcessEnv, srcDir: string): string {
  const explicit = env.WORKBENCH_DATA_DIR?.trim();
  if (explicit) return explicit;
  return join(srcDir, '..', 'data', env.WORKBENCH_DEMO_MODE === 'true' ? 'demo' : '');
}
