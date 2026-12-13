// Editördeki ifade önizlemesi: seçili düğümün ilk ataçıktısını girdi sayarak ifadeyi çözer (n8n'deki "Result" satırı).
import { Sandbox } from './sandbox';
import type { Connections } from '../shared/types';
import type { Item, RunData, SourceInfo } from './types';

export interface PreviewRequest {
  template: string; // başında "=" olmadan
  nodeName: string;
  nodes: Array<{ name: string; parameters: Record<string, unknown> }>;
  connections: Connections;
  runData: RunData;
  itemIndex?: number;
  workflow?: { id?: string; name?: string; active?: boolean };
  vars?: Record<string, string>;
}
export type PreviewResult = { ok: true; value: unknown; hasInput: boolean } | { ok: false; message: string; hasInput: boolean };

let shared: Sandbox | null = null;

export function previewExpression(r: PreviewRequest): PreviewResult {
  let input: Item[] = []; const sources: Array<SourceInfo | null> = [];
  for (const [from, types] of Object.entries(r.connections)) {
    const groups = types.main ?? [];
    for (let oi = 0; oi < groups.length; oi++) {
      if (!groups[oi]?.some((t) => t.node === r.nodeName) || sources.length) continue;
      const runs = r.runData[from];
      if (!runs?.length) continue;
      const last = runs.length - 1;
      input = (runs[last].data.main[oi] ?? []) as Item[];
      sources.push({ previousNode: from, previousNodeOutput: oi, previousNodeRun: last });
    }
  }
  const sb = (shared ??= new Sandbox(1000));
  const params: Record<string, Record<string, unknown>> = {};
  for (const n of r.nodes) params[n.name] = n.parameters;
  try {
    sb.setMeta({ workflow: r.workflow ?? {}, execution: { mode: 'test' }, vars: r.vars ?? {}, env: {} });
    sb.setRun(r.runData, params);
    sb.setNode({ name: r.nodeName, runIndex: 0, input, inputSources: sources, params: params[r.nodeName] ?? {} });
    return { ok: true, value: sb.evalTemplate(r.template, r.itemIndex ?? 0), hasInput: input.length > 0 };
  } catch (e) {
    return { ok: false, message: (e as Error).message, hasInput: input.length > 0 };
  }
}
