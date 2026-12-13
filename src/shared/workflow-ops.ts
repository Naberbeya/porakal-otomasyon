// Saf iş akışı işlemleri (arayüzden bağımsız, test edilebilir). Biçim n8n dışa aktarımıyla uyumludur (SPEC §4).
import { getNodeType, STICKY_DESCRIPTION, STICKY_TYPE, type AiKind, type NodeTypeDescription } from '../nodes/registry';
import type { Connections, WorkflowNode } from './types';

export interface WorkflowDoc {
  name: string;
  nodes: WorkflowNode[];
  connections: Connections;
  settings: Record<string, unknown>;
  pinData: Record<string, unknown[]>;
}

export const NODE_SPACING_X = 224;
export const NODE_SPACING_Y = 112;

export const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
export const uuid = () => globalThis.crypto.randomUUID();

/** n8n adlandırması: "Edit Fields", "Edit Fields1", "Edit Fields2"… */
export function uniqueName(base: string, existing: Iterable<string>): string {
  const set = new Set(existing);
  if (!set.has(base)) return base;
  const stem = base.replace(/\d+$/, '');
  let i = 1;
  while (set.has(`${stem}${i}`)) i++;
  return `${stem}${i}`;
}

export function findNode(doc: WorkflowDoc, name: string) {
  return doc.nodes.find((n) => n.name === name);
}

/** Ana (main) girişe gelen bağlantılar; AI alt düğüm bağlantıları sayılmaz. */
export function incoming(doc: WorkflowDoc, name: string) {
  const res: Array<{ from: string; outputIndex: number; inputIndex: number }> = [];
  for (const [from, types] of Object.entries(doc.connections)) {
    for (const groups of [types.main ?? []]) {
      groups.forEach((targets, outputIndex) => targets?.forEach((t) => { if (t.node === name) res.push({ from, outputIndex, inputIndex: t.index }); }));
    }
  }
  return res;
}

/** Yeni düğüm konumu: kaynak varsa sağında (224 px), aynı kaynağın diğer çocukları varsa altında; yoksa [0,0]. */
export function nextPosition(doc: WorkflowDoc, sourceName?: string, outputIndex = 0): [number, number] {
  if (!doc.nodes.length) return [0, 0];
  const src = sourceName ? findNode(doc, sourceName) : undefined;
  if (src) {
    const kids = doc.connections[src.name]?.main?.[outputIndex]?.length ?? 0;
    return [src.position[0] + NODE_SPACING_X, src.position[1] + kids * NODE_SPACING_Y + outputIndex * 0];
  }
  const maxX = Math.max(...doc.nodes.map((n) => n.position[0]));
  const minY = Math.min(...doc.nodes.map((n) => n.position[1]));
  return [maxX + NODE_SPACING_X, minY];
}

/** `preset`: düğüm ekleme panelinde bir uygulamanın eylemi seçilince (ör. Gmail → "Get many messages") ad ve parametreler önceden verilir. */
export function createNode(t: NodeTypeDescription, position: [number, number], existingNames: Iterable<string>, preset?: { name?: string; parameters?: Record<string, unknown> }): WorkflowNode {
  return { id: uuid(), name: uniqueName(preset?.name || t.defaultName, existingNames), type: t.type, typeVersion: t.typeVersion, position, parameters: { ...(preset?.parameters ?? {}) } };
}

export function createSticky(position: [number, number], existingNames: Iterable<string>, size = { width: 240, height: 160 }): WorkflowNode {
  return {
    id: uuid(), name: uniqueName(STICKY_DESCRIPTION.defaultName, existingNames), type: STICKY_TYPE, typeVersion: 1, position,
    parameters: { content: "## I'm a note \n**Double click** to edit me. [Guide](https://docs.n8n.io/workflows/sticky-notes/)", height: size.height, width: size.width },
  };
}

/** AI alt düğüm bağlantısı: `from` alt düğüm (model/bellek/araç), `to` ana düğüm. n8n gibi tek girişli türlerde ikinci bağlantı reddedilir. */
function connectAi(doc: WorkflowDoc, from: string, to: string, kind: AiKind): boolean {
  const a = findNode(doc, from); const b = findNode(doc, to);
  if (!a || !b || a === b) return false;
  const slot = getNodeType(b.type)?.aiInputs?.find((i) => i.type === kind);
  if (getNodeType(a.type)?.aiOutput !== kind || !slot) return false;
  const groups = ((doc.connections[from] ??= {})[kind] ??= [[]]);
  const group = (groups[0] ??= []);
  if (group.some((t) => t.node === to)) return false;
  const existing = Object.entries(doc.connections).filter(([src, t]) => src !== from && (t[kind] ?? []).some((g) => g?.some((x) => x.node === to))).length;
  if (existing > 0 && !slot.multiple) return false;
  group.push({ node: to, type: kind, index: 0 });
  return true;
}

export function connect(doc: WorkflowDoc, from: string, to: string, outputIndex = 0, inputIndex = 0, kind: 'main' | AiKind = 'main'): boolean {
  if (kind !== 'main') return connectAi(doc, from, to, kind);
  const a = findNode(doc, from); const b = findNode(doc, to);
  if (!a || !b || a === b) return false;
  const tb = getNodeType(b.type);
  if (tb && tb.inputs === 0) return false; // tetikleyiciye bağlanılmaz
  if (b.type === STICKY_TYPE || a.type === STICKY_TYPE) return false;
  const ta = getNodeType(a.type);
  if (ta && outputIndex >= ta.outputs.length) return false;
  if (tb && inputIndex >= tb.inputs) return false;
  const main = ((doc.connections[from] ??= {}).main ??= []);
  while (main.length <= outputIndex) main.push([]);
  const group = (main[outputIndex] ??= []);
  if (group.some((t) => t.node === to && t.index === inputIndex)) return false;
  group.push({ node: to, type: 'main', index: inputIndex });
  return true;
}

export function disconnect(doc: WorkflowDoc, from: string, to: string, outputIndex = 0, inputIndex = 0, kind: 'main' | AiKind = 'main') {
  const group = doc.connections[from]?.[kind]?.[outputIndex];
  if (!group) return;
  const next = group.filter((t) => !(t.node === to && t.index === inputIndex));
  doc.connections[from][kind][outputIndex] = next;
  pruneConnections(doc);
}

/** Boş çıkış gruplarını ve boş kayıtları temizler (n8n dışa aktarımı gibi). */
export function pruneConnections(doc: WorkflowDoc) {
  for (const [from, types] of Object.entries(doc.connections)) {
    for (const [kind, groups] of Object.entries(types)) {
      while (groups.length && (!groups[groups.length - 1] || groups[groups.length - 1]!.length === 0)) groups.pop();
      if (!groups.length) delete types[kind];
    }
    if (!Object.keys(types).length) delete doc.connections[from];
  }
}

/** Düğümü siler; tek girişi ve tek çıkış hedefi varsa n8n gibi çevresindeki bağlantıyı onarır. */
export function removeNode(doc: WorkflowDoc, name: string, bridge = true) {
  const ins = incoming(doc, name);
  const outs = (doc.connections[name]?.main ?? []).flatMap((g, oi) => (g ?? []).map((t) => ({ ...t, outputIndex: oi })));
  doc.nodes = doc.nodes.filter((n) => n.name !== name);
  delete doc.connections[name];
  for (const types of Object.values(doc.connections)) {
    for (const groups of Object.values(types)) {
      groups.forEach((g, i) => { groups[i] = (g ?? []).filter((t) => t.node !== name); });
    }
  }
  delete doc.pinData[name];
  if (bridge && ins.length === 1 && outs.length === 1) connect(doc, ins[0].from, outs[0].node, ins[0].outputIndex, outs[0].index);
  pruneConnections(doc);
}

export function renameNode(doc: WorkflowDoc, oldName: string, requested: string): string {
  const base = requested.trim() || oldName;
  if (base === oldName) return oldName;
  const name = uniqueName(base, doc.nodes.filter((n) => n.name !== oldName).map((n) => n.name));
  const node = findNode(doc, oldName);
  if (!node) return oldName;
  node.name = name;
  if (doc.connections[oldName]) { doc.connections[name] = doc.connections[oldName]; delete doc.connections[oldName]; }
  for (const types of Object.values(doc.connections)) for (const groups of Object.values(types)) for (const g of groups) g?.forEach((t) => { if (t.node === oldName) t.node = name; });
  if (doc.pinData[oldName]) { doc.pinData[name] = doc.pinData[oldName]; delete doc.pinData[oldName]; }
  return name;
}

// --- Pano: n8n'in kopyala/yapıştır biçimi {nodes, connections, pinData} ---
export function serializeSelection(doc: WorkflowDoc, names: string[]): string {
  const set = new Set(names);
  const nodes = doc.nodes.filter((n) => set.has(n.name)).map((n) => clone(n));
  const connections: Connections = {};
  for (const [from, types] of Object.entries(doc.connections)) {
    if (!set.has(from)) continue;
    for (const [kind, groups] of Object.entries(types)) {
      const filtered = groups.map((g) => (g ?? []).filter((t) => set.has(t.node)).map((t) => ({ ...t })));
      if (filtered.some((g) => g.length)) ((connections[from] ??= {})[kind] = filtered);
    }
  }
  const pinData: Record<string, unknown[]> = {};
  for (const n of names) if (doc.pinData[n]) pinData[n] = clone(doc.pinData[n]);
  return JSON.stringify({ nodes, connections, pinData }, null, 2);
}

export type ParsedClipboard = { nodes: WorkflowNode[]; connections: Connections; pinData: Record<string, unknown[]> };

export function parseClipboard(text: string): ParsedClipboard | null {
  let data: unknown;
  try { data = JSON.parse(text); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  if (!Array.isArray(d.nodes) || d.nodes.length === 0) return null;
  const ok = d.nodes.every((n) => n && typeof n === 'object' && typeof (n as WorkflowNode).name === 'string' && typeof (n as WorkflowNode).type === 'string' && Array.isArray((n as WorkflowNode).position));
  if (!ok) return null;
  return { nodes: clone(d.nodes as WorkflowNode[]), connections: (d.connections as Connections) ?? {}, pinData: (d.pinData as Record<string, unknown[]>) ?? {} };
}

/** Yapıştırır: yeni kimlikler, benzersiz adlar, bağlantı yeniden eşleme, konum kaydırma. Eklenen düğüm adlarını döndürür. */
export function pasteInto(doc: WorkflowDoc, clip: ParsedClipboard, at?: [number, number]): string[] {
  const names = new Set(doc.nodes.map((n) => n.name));
  const map = new Map<string, string>();
  const minX = Math.min(...clip.nodes.map((n) => n.position[0]));
  const minY = Math.min(...clip.nodes.map((n) => n.position[1]));
  const dx = at ? at[0] - minX : doc.nodes.length ? 40 : 0;
  const dy = at ? at[1] - minY : doc.nodes.length ? 40 : 0;
  const added: string[] = [];
  for (const n of clip.nodes) {
    const name = uniqueName(n.name, names);
    names.add(name); map.set(n.name, name);
    doc.nodes.push({ ...clone(n), id: uuid(), name, position: [n.position[0] + dx, n.position[1] + dy] });
    added.push(name);
  }
  for (const [from, types] of Object.entries(clip.connections)) {
    if (!map.has(from)) continue;
    for (const [kind, groups] of Object.entries(types)) {
      const mapped = groups.map((g) => (g ?? []).filter((t) => map.has(t.node)).map((t) => ({ ...t, node: map.get(t.node)! })));
      ((doc.connections[map.get(from)!] ??= {})[kind] = mapped);
    }
  }
  for (const [n, data] of Object.entries(clip.pinData)) if (map.has(n)) doc.pinData[map.get(n)!] = clone(data);
  pruneConnections(doc);
  return added;
}

/** Düzenle (Tidy up): tetikleyicilerden başlayarak sütunlara dizer. */
export function tidyUp(doc: WorkflowDoc) {
  const real = doc.nodes.filter((n) => n.type !== STICKY_TYPE);
  const depth = new Map<string, number>();
  const roots = real.filter((n) => incoming(doc, n.name).length === 0);
  const queue = roots.map((r) => (depth.set(r.name, 0), r.name));
  while (queue.length) {
    const cur = queue.shift()!;
    for (const g of doc.connections[cur]?.main ?? []) for (const t of g ?? []) {
      const d = (depth.get(cur) ?? 0) + 1;
      if (!depth.has(t.node) || depth.get(t.node)! < d && d < real.length) { depth.set(t.node, d); queue.push(t.node); }
    }
  }
  const cols = new Map<number, WorkflowNode[]>();
  for (const n of real) { const d = depth.get(n.name) ?? 0; (cols.get(d) ?? cols.set(d, []).get(d)!).push(n); }
  for (const [d, list] of cols) list.forEach((n, i) => { n.position = [d * NODE_SPACING_X, i * NODE_SPACING_Y]; });
}

/** Sunucu kaydı/dışa aktarma için n8n biçimi. */
export function toExport(doc: WorkflowDoc) {
  return { name: doc.name, nodes: doc.nodes, connections: doc.connections, pinData: doc.pinData, settings: doc.settings, meta: { templateCredsSetupCompleted: true } };
}
