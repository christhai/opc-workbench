/**
 * Product lines — the single backend registry of what this one-person company sells/operates.
 * The frontend keeps a matching registry in `frontend/src/features/products/productStrategy.ts`;
 * tests keep the two in sync. To add a line see docs/ADD-A-PRODUCT-LINE.md.
 */

export interface ProductLineDef {
  id: string;
  name: string;
  short: string;
  blurb: string;
}

export const PRODUCT_LINES = [
  { id: 'content', name: '公众号业务', short: '公众号业务', blurb: '写内容、发文章、运营私域社群；同时是其他产品线的主要流量来源' },
  { id: 'xhs', name: '小红书业务', short: '小红书业务', blurb: '小红书账号运营：笔记发布、涨粉、引流到公众号或产品' },
  { id: 'demo', name: '示例产品', short: '示例产品', blurb: '示例：演示如何挂接你自己的网站 / 订阅类产品，可改名或删除' },
] as const;

export type LineId = (typeof PRODUCT_LINES)[number]['id'];
export const LINE_IDS: LineId[] = PRODUCT_LINES.map((l) => l.id);

/** Bucket for Notion tasks that do not belong to any product line (unmapped Catalog values land here — never dropped). */
export const OTHER_PRODUCT = 'other' as const;
export type ProductId = LineId | typeof OTHER_PRODUCT;
export const PRODUCT_IDS: ProductId[] = [...LINE_IDS, OTHER_PRODUCT];

export const PRODUCT_LABEL: Record<ProductId, string> = {
  content: '公众号业务',
  xhs: '小红书业务',
  demo: '示例产品',
  other: '未归类',
};

// ---------------------------------------------------------------- Notion task Catalog → product

export const DEFAULT_CATALOG_MAP: Record<string, ProductId> = {
  公众号业务: 'content',
  小红书业务: 'xhs',
  示例产品: 'demo',
};

/**
 * Catalog → product mapping. Defaults to the generic line names above; override or extend with
 * env `NOTION_CATALOG_MAP` (JSON object, e.g. {"我的博客":"content","示例产品":"demo"}).
 * Unknown Catalog values are not an error — tasks land in the 'other' bucket.
 */
export function catalogMapFromEnv(env: NodeJS.ProcessEnv = process.env): Record<string, ProductId> {
  const map: Record<string, ProductId> = { ...DEFAULT_CATALOG_MAP };
  const raw = env.NOTION_CATALOG_MAP?.trim();
  if (raw) {
    try {
      const j = JSON.parse(raw) as Record<string, unknown>;
      for (const [k, v] of Object.entries(j)) {
        if ((PRODUCT_IDS as readonly string[]).includes(String(v))) map[k] = v as ProductId;
      }
    } catch {
      /* malformed JSON: keep defaults */
    }
  }
  return map;
}

export function productOfCatalog(catalog: string | null | undefined, map: Record<string, ProductId> = catalogMapFromEnv()): ProductId {
  if (catalog && map[catalog]) return map[catalog];
  return OTHER_PRODUCT;
}

// ---------------------------------------------------------------- work-log lines (product lines + non-product kinds of work)

export const WORK_LINES = [...LINE_IDS, 'infra', 'agent', 'other'] as const;
export type WorkLine = (typeof WORK_LINES)[number];

export const WORK_LINE_LABEL: Record<WorkLine, string> = {
  content: '公众号业务',
  xhs: '小红书业务',
  demo: '示例产品',
  infra: '自动化与工具',
  agent: 'AI 学习与实践',
  other: '其他',
};

/** Old databases may still contain retired line ids; they read as `demo` instead of crashing. */
export function normalizeLine(v: unknown): WorkLine {
  const s = String(v ?? '').trim();
  return (WORK_LINES as readonly string[]).includes(s) ? (s as WorkLine) : 'demo';
}
