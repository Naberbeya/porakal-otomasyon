// Akış düğümleri: Manual/Schedule tetikleyici, Set, If, Filter, Switch, Merge, Loop Over Items, Wait, NoOp, Stop and Error.
import { DateTime } from 'luxon';
import { NodeOperationError, type NodeImpl } from '../context';
import { evaluateFilter, type FilterOptions, type FilterParameter } from '../filter';
import type { Item } from '../types';
import { clone, deletePath, getPath, isObject, setPath, splitList } from './util';

const manualTrigger: NodeImpl = { execute: async () => [[{ json: {} }]] };
const executeWorkflowTrigger: NodeImpl = { execute: async (ctx) => [ctx.inputItems().length ? ctx.inputItems() : [{ json: {} }]] };

/** Elle çalıştırmada Schedule Trigger'ın ürettiği tek öğe (n8n alan adları). */
export function scheduleItem(now: DateTime = DateTime.now()) {
  return {
    json: {
      timestamp: now.toISO(), 'Readable date': now.toFormat('MMMM dd\'th\' yyyy, h:mm:ss a'), 'Readable time': now.toFormat('h:mm:ss a'),
      'Day of week': now.toFormat('cccc'), Year: now.toFormat('yyyy'), Month: now.toFormat('MMMM'), 'Day of month': now.toFormat('dd'),
      Hour: now.toFormat('HH'), Minute: now.toFormat('mm'), Second: now.toFormat('ss'), Timezone: `${now.zoneName} (UTC${now.toFormat('Z')})`,
    },
  };
}
const scheduleTrigger: NodeImpl = { execute: async () => [[scheduleItem()]] };

/** Webhook: çağrı içeriği tetikleyici öğe olarak dışarıdan verilir; verilmediyse henüz çağrı alınmamıştır. */
const webhook: NodeImpl = {
  execute: async () => { throw new NodeOperationError('No webhook call received yet', 'Use ‘Listen for test event’, then call the test URL shown on the node.'); },
};

/** Error Trigger: gerçek hata verisi hata iş akışı çalıştırılırken verilir; elle çalıştırmada n8n'in kendi örnek öğesi. */
const errorTrigger: NodeImpl = {
  execute: async (ctx) => [ctx.inputItems().length ? ctx.inputItems() : [{ json: { execution: { id: '231', error: { message: 'Example Error Message', stack: 'Stacktrace' }, lastNodeExecuted: 'Node With Error', mode: 'manual' }, workflow: { id: '1', name: 'Example Workflow' } } }]],
};

// ---- Set (Edit Fields) ----
type Assignment = { id?: string; name: string; value: unknown; type?: string };
const castValue = (name: string, value: unknown, type: string, lenient: boolean, i: number): unknown => {
  const bad = () => new NodeOperationError(`'${name}' expects a ${type} but we got ${typeof value === 'string' ? `'${value}'` : JSON.stringify(value)} [item ${i}]`, `To fix, change the type of the value or enable "Ignore Type Conversion Errors" in the options.`, i);
  try {
    switch (type) {
      case 'number': { if (typeof value === 'number') return value; const n = Number(value); if (value === '' || value === null || Number.isNaN(n)) throw bad(); return n; }
      case 'boolean': { if (typeof value === 'boolean') return value; const s = String(value).toLowerCase(); if (['true', '1'].includes(s)) return true; if (['false', '0'].includes(s)) return false; throw bad(); }
      case 'string': return typeof value === 'string' ? value : value === undefined || value === null ? value : isObject(value) || Array.isArray(value) ? JSON.stringify(value) : String(value);
      case 'array': { if (Array.isArray(value)) return value; if (typeof value === 'string') { const a = JSON.parse(value); if (Array.isArray(a)) return a; } throw bad(); }
      case 'object': { if (isObject(value)) return value; if (typeof value === 'string') { const o = JSON.parse(value); if (isObject(o)) return o; } throw bad(); }
      default: return value;
    }
  } catch (e) { if (lenient) return value; if (e instanceof NodeOperationError) throw e; throw bad(); }
};

const setNode: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems();
    const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      try {
        const mode = ctx.param<string>('mode', i, 'manual');
        const dot = ctx.param<boolean>('options.dotNotation', i, true);
        const lenient = ctx.param<boolean>('options.ignoreConversionErrors', i, false);
        const includeBinary = ctx.param<boolean>('options.includeBinary', i, true);
        const input = items[i];
        let json: Record<string, unknown> = {};
        if (ctx.param<boolean>('includeOtherFields', i, false)) {
          const include = ctx.param<string>('include', i, 'all');
          const src = clone(input.json);
          if (include === 'all') json = src;
          else if (include === 'selected') for (const f of splitList(ctx.param('includeFields', i, ''))) { const v = getPath(src, f, dot); if (v !== undefined) setPath(json, f, v, dot); }
          else { json = src; for (const f of splitList(ctx.param('excludeFields', i, ''))) deletePath(json, f, dot); }
        }
        if (mode === 'raw') {
          const raw = ctx.param<unknown>('jsonOutput', i, '{}');
          let parsed: unknown = raw;
          if (typeof raw === 'string') { try { parsed = JSON.parse(raw); } catch { throw new NodeOperationError(`The ‘JSON Output’ in item ${i} contains invalid JSON`, 'Check the JSON syntax.', i); } }
          if (!isObject(parsed)) throw new NodeOperationError(`The ‘JSON Output’ in item ${i} should be a JSON object`, undefined, i);
          Object.assign(json, parsed);
        } else {
          const assignments = ctx.param<{ assignments?: Assignment[] }>('assignments', i, {}).assignments ?? [];
          for (const a of assignments) {
            if (!a.name) continue;
            setPath(json, a.name, castValue(a.name, a.value, a.type ?? 'string', lenient, i), dot);
          }
        }
        const item: Item = { json, pairedItem: { item: i } };
        if (includeBinary && input.binary && ctx.param<boolean>('includeOtherFields', i, false)) item.binary = input.binary;
        out.push(item);
      } catch (e) {
        if (!ctx.continueOnFail()) throw e;
        out.push({ json: { error: (e as Error).message }, pairedItem: { item: i } });
      }
    }
    return [out];
  },
};

// ---- If / Filter / Switch ----
const filterOptions = (ctx: Parameters<NodeImpl['execute']>[0], i: number): FilterOptions => ({
  ignoreCase: ctx.param<boolean | undefined>('options.ignoreCase', i, undefined),
  looseTypeValidation: ctx.param<boolean | undefined>('options.looseTypeValidation', i, undefined),
});

const ifNode: NodeImpl = {
  execute: async (ctx) => {
    const t: Item[] = []; const f: Item[] = [];
    const items = ctx.inputItems();
    for (let i = 0; i < items.length; i++) {
      try {
        const ok = evaluateFilter(ctx.param<FilterParameter>('conditions', i), filterOptions(ctx, i), i);
        (ok ? t : f).push(items[i]);
      } catch (e) { if (!ctx.continueOnFail()) throw e; f.push({ json: { error: (e as Error).message }, pairedItem: { item: i } }); }
    }
    return [t, f];
  },
};

const filterNode: NodeImpl = {
  execute: async (ctx) => {
    const kept: Item[] = [];
    const items = ctx.inputItems();
    for (let i = 0; i < items.length; i++) {
      try { if (evaluateFilter(ctx.param<FilterParameter>('conditions', i), filterOptions(ctx, i), i)) kept.push(items[i]); }
      catch (e) { if (!ctx.continueOnFail()) throw e; kept.push({ json: { error: (e as Error).message }, pairedItem: { item: i } }); }
    }
    return [kept];
  },
};

const switchNode: NodeImpl = {
  execute: async (ctx) => {
    const mode = ctx.param<string>('mode', 0, 'rules');
    const items = ctx.inputItems();
    if (mode === 'expression') {
      const n = Number(ctx.param('numberOutputs', 0, 4));
      const outs: Item[][] = Array.from({ length: n }, () => []);
      items.forEach((it, i) => {
        const idx = Number(ctx.param('output', i));
        if (!Number.isInteger(idx) || idx < 0 || idx >= n) throw new NodeOperationError(`The ‘Output Index’ parameter is invalid`, `Output index ${idx} is out of range (0-${n - 1}) [item ${i}]`, i);
        outs[idx].push(it);
      });
      return outs;
    }
    const rawRules = ctx.rawParam('rules.values') as unknown[] | undefined ?? ctx.param<{ values?: unknown[] }>('rules', 0, {}).values ?? [];
    const fallbackExtra = ctx.param<string>('options.fallbackOutput', 0, 'none') === 'extra';
    const all = ctx.param<boolean>('options.allMatchingOutputs', 0, false);
    const outs: Item[][] = Array.from({ length: rawRules.length + (fallbackExtra ? 1 : 0) }, () => []);
    for (let i = 0; i < items.length; i++) {
      let matched = false;
      for (let r = 0; r < rawRules.length; r++) {
        const filter = ctx.param<FilterParameter>(`rules.values`, i) as unknown as Array<{ conditions: FilterParameter }>;
        const ok = evaluateFilter(filter[r].conditions, filterOptions(ctx, i), i);
        if (ok) { outs[r].push(items[i]); matched = true; if (!all) break; }
      }
      if (!matched && fallbackExtra) outs[outs.length - 1].push(items[i]);
    }
    return outs;
  },
};

// ---- Merge ----
type Clash = 'preferInput1' | 'preferInput2' | 'addSuffix';
const mergeJson = (a: Record<string, unknown>, b: Record<string, unknown>, clash: Clash): Record<string, unknown> => {
  if (clash === 'preferInput1') return { ...b, ...a };
  if (clash === 'addSuffix') {
    const out: Record<string, unknown> = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (k in a && k in b) { out[`${k}1`] = a[k]; out[`${k}2`] = b[k]; } else out[k] = k in a ? a[k] : b[k];
    }
    return out;
  }
  return { ...a, ...b };
};

const mergeNode: NodeImpl = {
  execute: async (ctx) => {
    const [in1 = [], in2 = []] = ctx.allInputs().map((x) => x ?? []);
    const mode = ctx.param<string>('mode', 0, 'append');
    if (mode === 'append') return [[...in1.map((it, i) => ({ ...it, pairedItem: { item: i, input: 0 } })), ...in2.map((it, i) => ({ ...it, pairedItem: { item: i, input: 1 } }))]];
    if (mode === 'chooseBranch') {
      const which = ctx.param<string>('output', 0, 'input1');
      return [which === 'empty' ? [{ json: {} }] : which === 'input2' ? in2 : in1];
    }
    const clash = ctx.param<Clash>('options.clashHandling', 0, 'preferInput2');
    const dot = !ctx.param<boolean>('options.disableDotNotation', 0, false);
    const unpaired = ctx.param<boolean>('options.includeUnpaired', 0, false);
    const combineBy = ctx.param<string>('combineBy', 0, 'combineByFields');
    const pair = (a: Item, b: Item, ai: number, bi: number): Item => ({ json: mergeJson(a.json, b.json, clash), binary: { ...a.binary, ...b.binary }, pairedItem: [{ item: ai, input: 0 }, { item: bi, input: 1 }] });
    const strip = (it: Item): Item => (it.binary && !Object.keys(it.binary).length ? { json: it.json, pairedItem: it.pairedItem } : it);

    if (combineBy === 'combineByPosition') {
      const n = Math.min(in1.length, in2.length);
      const out = Array.from({ length: n }, (_, i) => strip(pair(in1[i], in2[i], i, i)));
      if (unpaired) out.push(...in1.slice(n).map((it, k) => ({ ...it, pairedItem: { item: n + k, input: 0 } })), ...in2.slice(n).map((it, k) => ({ ...it, pairedItem: { item: n + k, input: 1 } })));
      return [out];
    }
    if (combineBy === 'combineAll') {
      const out: Item[] = [];
      in1.forEach((a, i) => in2.forEach((b, j) => out.push(strip(pair(a, b, i, j)))));
      return [out];
    }
    // Eşleşen alanlara göre
    const fields = splitList(ctx.param('fieldsToMatchString', 0, ''));
    if (!fields.length) throw new NodeOperationError('You need to define at least one pair of fields in "Fields to Match" to match on', undefined, 0);
    const keyOf = (it: Item) => JSON.stringify(fields.map((f) => getPath(it.json, f, dot) ?? null));
    const idx2 = new Map<string, number[]>(); in2.forEach((it, j) => { const k = keyOf(it); (idx2.get(k) ?? idx2.set(k, []).get(k)!).push(j); });
    const idx1 = new Map<string, number[]>(); in1.forEach((it, i) => { const k = keyOf(it); (idx1.get(k) ?? idx1.set(k, []).get(k)!).push(i); });
    const joinMode = ctx.param<string>('joinMode', 0, 'keepMatches');
    const multiple = ctx.param<string>('options.multipleMatches', 0, 'all');
    const out: Item[] = [];
    const matches = (list: number[] | undefined) => (list ? (multiple === 'first' ? list.slice(0, 1) : list) : []);
    if (joinMode === 'keepMatches' || joinMode === 'enrichInput1') {
      in1.forEach((a, i) => {
        const m = matches(idx2.get(keyOf(a)));
        if (m.length) m.forEach((j) => out.push(strip(pair(a, in2[j], i, j))));
        else if (joinMode === 'enrichInput1') out.push({ ...a, pairedItem: { item: i, input: 0 } });
      });
    } else if (joinMode === 'enrichInput2') {
      in2.forEach((b, j) => {
        const m = matches(idx1.get(keyOf(b)));
        if (m.length) m.forEach((i) => out.push(strip(pair(in1[i], b, i, j))));
        else out.push({ ...b, pairedItem: { item: j, input: 1 } });
      });
    } else {
      const from = ctx.param<string>('outputDataFrom', 0, 'both');
      if (from !== 'input2') in1.forEach((a, i) => { if (!idx2.has(keyOf(a))) out.push({ ...a, pairedItem: { item: i, input: 0 } }); });
      if (from !== 'input1') in2.forEach((b, j) => { if (!idx1.has(keyOf(b))) out.push({ ...b, pairedItem: { item: j, input: 1 } }); });
    }
    return [out];
  },
};

// ---- Loop Over Items ----
const splitInBatches: NodeImpl = {
  execute: async (ctx) => {
    const c = ctx.context as { items?: Item[]; processed?: Item[]; noItemsLeft?: boolean; currentRunIndex?: number };
    const input = ctx.inputItems();
    const size = Math.max(1, Number(ctx.param('batchSize', 0, 1)) || 1);
    if (c.items === undefined || ctx.param<boolean>('options.reset', 0, false)) {
      c.items = [...input]; c.processed = []; c.noItemsLeft = false; c.currentRunIndex = 0;
    } else {
      c.processed!.push(...input); // döngü gövdesinden dönen sonuçlar
      c.currentRunIndex = (c.currentRunIndex ?? 0) + 1;
    }
    const batch = c.items.splice(0, size);
    if (!batch.length) {
      const done = c.processed!;
      c.noItemsLeft = true;
      delete c.items;
      return [done, null];
    }
    c.noItemsLeft = c.items.length === 0;
    return [null, batch];
  },
};

// ---- Wait ----
const waitNode: NodeImpl = {
  execute: async (ctx) => {
    const resume = ctx.param<string>('resume', 0, 'timeInterval');
    let ms = 0;
    if (resume === 'specificTime') {
      const d = DateTime.fromISO(String(ctx.param('dateTime', 0, '')), { setZone: true });
      if (!d.isValid) throw new NodeOperationError('Invalid date format', 'The date provided for "Date and Time" could not be parsed.');
      ms = Math.max(0, d.toMillis() - Date.now());
    } else {
      const unit = ctx.param<string>('unit', 0, 'hours');
      const amount = Number(ctx.param('amount', 0, 1));
      ms = amount * ({ seconds: 1000, minutes: 60000, hours: 3600000, days: 86400000 } as Record<string, number>)[unit];
    }
    if (ms > 0) await ctx.sleep(ms);
    return [ctx.inputItems()];
  },
};

const noOp: NodeImpl = { execute: async (ctx) => [ctx.inputItems()] };

const stopAndError: NodeImpl = {
  execute: async (ctx) => {
    if (ctx.param<string>('errorType', 0, 'errorMessage') === 'errorObject') {
      const raw = ctx.param<unknown>('errorObject', 0, '');
      let obj: unknown = raw;
      if (typeof raw === 'string') { try { obj = JSON.parse(raw); } catch { throw new NodeOperationError('Error object is not valid JSON'); } }
      const o = isObject(obj) ? obj : {};
      throw new NodeOperationError(String(o.message ?? o.description ?? 'An error occurred'), JSON.stringify(o));
    }
    throw new NodeOperationError(String(ctx.param('errorMessage', 0, '') || 'An error occurred!'));
  },
};

export const flowImpls: Record<string, NodeImpl> = {
  'n8n-nodes-base.manualTrigger': manualTrigger,
  'n8n-nodes-base.executeWorkflowTrigger': executeWorkflowTrigger,
  'n8n-nodes-base.scheduleTrigger': scheduleTrigger,
  'n8n-nodes-base.webhook': webhook,
  'n8n-nodes-base.errorTrigger': errorTrigger,
  'n8n-nodes-base.set': setNode,
  'n8n-nodes-base.if': ifNode,
  'n8n-nodes-base.filter': filterNode,
  'n8n-nodes-base.switch': switchNode,
  'n8n-nodes-base.merge': mergeNode,
  'n8n-nodes-base.splitInBatches': splitInBatches,
  'n8n-nodes-base.wait': waitNode,
  'n8n-nodes-base.noOp': noOp,
  'n8n-nodes-base.stopAndError': stopAndError,
};
