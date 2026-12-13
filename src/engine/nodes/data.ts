// Veri dönüştürme düğümleri: Limit, Sort, Remove Duplicates, Aggregate, Split Out, Summarize, Compare Datasets, Date & Time, Crypto.
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { NodeOperationError, type NodeImpl } from '../context';
import type { Item } from '../types';
import { clone, deletePath, getPath, isObject, setPath, splitList, stableStringify } from './util';

const limit: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems();
    const max = Number(ctx.param('maxItems', 0, 1));
    if (!(max >= 1)) throw new NodeOperationError('Max Items must be 1 or more');
    return [ctx.param<string>('keep', 0, 'firstItems') === 'lastItems' ? items.slice(-max) : items.slice(0, max)];
  },
};

const cmp = (a: unknown, b: unknown): number => {
  if (a === b) return 0;
  if (a === undefined || a === null) return 1;
  if (b === undefined || b === null) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base' });
};

const sort: NodeImpl = {
  execute: async (ctx) => {
    const items = [...ctx.inputItems()];
    const type = ctx.param<string>('type', 0, 'simple');
    if (type === 'random') {
      for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
      return [items];
    }
    if (type === 'code') {
      const code = String(ctx.param('code', 0, ''));
      const r = await ctx.runCode(`const items = $input.all(); items.sort((a, b) => { ${code}\n }); return items;`, 0);
      return [(r.value as Item[]) ?? []];
    }
    const dot = !ctx.param<boolean>('options.disableDotNotation', 0, false);
    const fields = ctx.param<{ sortField?: Array<{ fieldName: string; order: string }> }>('sortFieldsUi', 0, {}).sortField ?? [];
    if (!fields.length || fields.some((f) => !f.fieldName)) throw new NodeOperationError('No sorting specified', 'Add at least one field to sort by.');
    for (const f of fields) {
      if (!items.some((it) => getPath(it.json, f.fieldName, dot) !== undefined)) throw new NodeOperationError(`Couldn't find the field '${f.fieldName}' in the input data`, undefined);
    }
    // sort kararlıdır; son alandan ilke doğru sıralayarak çok alanlı sıralama elde edilir
    return [items.sort((x, y) => {
      for (const f of fields) {
        const c = cmp(getPath(x.json, f.fieldName, dot), getPath(y.json, f.fieldName, dot));
        if (c !== 0) return f.order === 'descending' ? -c : c;
      }
      return 0;
    })];
  },
};

const removeDuplicates: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems();
    const compare = ctx.param<string>('compare', 0, 'allFields');
    const dot = !ctx.param<boolean>('options.disableDotNotation', 0, false);
    const removeOther = ctx.param<boolean>('options.removeOtherFields', 0, false);
    const fields = splitList(ctx.param(compare === 'selectedFields' ? 'fieldsToCompare' : 'fieldsToExclude', 0, ''));
    if (compare !== 'allFields' && !fields.length) throw new NodeOperationError(`No fields specified`, 'Please add a field to compare on.');
    const seen = new Set<string>();
    const out: Item[] = [];
    for (const it of items) {
      let basis: unknown;
      if (compare === 'selectedFields') basis = fields.map((f) => getPath(it.json, f, dot) ?? null);
      else if (compare === 'allFieldsExcept') { const c = clone(it.json); fields.forEach((f) => deletePath(c, f, dot)); basis = c; }
      else basis = it.json;
      const key = stableStringify(basis);
      if (seen.has(key)) continue;
      seen.add(key);
      if (compare === 'selectedFields' && removeOther) { const j: Record<string, unknown> = {}; fields.forEach((f) => { const v = getPath(it.json, f, dot); if (v !== undefined) setPath(j, f, v, dot); }); out.push({ json: j, pairedItem: it.pairedItem }); }
      else out.push(it);
    }
    return [out];
  },
};

const aggregate: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems();
    const dot = !ctx.param<boolean>('options.disableDotNotation', 0, false);
    const paired = items.map((_, i) => ({ item: i }));
    const mode = ctx.param<string>('aggregate', 0, 'aggregateIndividualFields');
    if (mode === 'aggregateAllItemData') {
      const dest = String(ctx.param('destinationFieldName', 0, 'data'));
      const include = ctx.param<string>('include', 0, 'allFields');
      const list = items.map((it) => {
        if (include === 'specifiedFields') { const j: Record<string, unknown> = {}; splitList(ctx.param('fieldsToInclude', 0, '')).forEach((f) => { const v = getPath(it.json, f, dot); if (v !== undefined) setPath(j, f, v, dot); }); return j; }
        if (include === 'allFieldsExcept') { const j = clone(it.json); splitList(ctx.param('fieldsToExclude', 0, '')).forEach((f) => deletePath(j, f, dot)); return j; }
        return it.json;
      });
      return [[{ json: { [dest]: list }, pairedItem: paired }]];
    }
    const specs = ctx.param<{ fieldToAggregate?: Array<{ fieldToAggregate: string; renameField?: boolean; outputFieldName?: string }> }>('fieldsToAggregate', 0, {}).fieldToAggregate ?? [];
    if (!specs.length || specs.some((s) => !s.fieldToAggregate)) throw new NodeOperationError('No fields specified', 'Please add a field to aggregate.');
    const merge = ctx.param<boolean>('options.mergeLists', 0, false);
    const json: Record<string, unknown> = {};
    for (const s of specs) {
      const name = s.renameField && s.outputFieldName ? s.outputFieldName : s.fieldToAggregate;
      const values: unknown[] = [];
      for (const it of items) {
        const v = getPath(it.json, s.fieldToAggregate, dot);
        if (v === undefined) continue;
        if (merge && Array.isArray(v)) values.push(...v); else values.push(v);
      }
      setPath(json, name, values, dot);
    }
    return [[{ json, pairedItem: paired }]];
  },
};

const splitOut: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems();
    const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      const dot = !ctx.param<boolean>('options.disableDotNotation', i, false);
      const fields = splitList(ctx.param('fieldToSplitOut', i, ''));
      if (!fields.length) throw new NodeOperationError('No field specified', 'Please enter a field to split out.', i);
      const dests = splitList(ctx.param('options.destinationFieldName', i, ''));
      const arrays = fields.map((f) => {
        const v = getPath(items[i].json, f, dot);
        if (v === undefined) throw new NodeOperationError(`The field '${f}' wasn't found in any input item`, 'To split out a field, it must exist in the input item.', i);
        return Array.isArray(v) ? v : [v];
      });
      const include = ctx.param<string>('include', i, 'noOtherFields');
      const base: Record<string, unknown> = {};
      if (include === 'allOtherFields') Object.assign(base, clone(items[i].json));
      if (include === 'selectedOtherFields') splitList(ctx.param('fieldsToInclude', i, '')).forEach((f) => { const v = getPath(items[i].json, f, dot); if (v !== undefined) setPath(base, f, v, dot); });
      if (include === 'allOtherFields') fields.forEach((f) => deletePath(base, f, dot));
      const n = Math.max(...arrays.map((a) => a.length));
      for (let k = 0; k < n; k++) {
        const j = clone(base);
        fields.forEach((f, fi) => { if (k < arrays[fi].length) setPath(j, dests[fi] ?? f, arrays[fi][k], dot && !dests[fi]); });
        out.push({ json: j, pairedItem: { item: i }, ...(ctx.param<boolean>('options.includeBinary', i, false) && items[i].binary ? { binary: items[i].binary } : {}) });
      }
    }
    return [out];
  },
};

const summarize: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems();
    const dot = !ctx.param<boolean>('options.disableDotNotation', 0, false);
    const strict = !ctx.param<boolean>('options.continueIfFieldNotFound', 0, false);
    const specs = ctx.param<{ values?: Array<{ aggregation: string; field: string; includeEmpty?: boolean; separateBy?: string; customSeparator?: string }> }>('fieldsToSummarize', 0, {}).values ?? [];
    if (!specs.length) throw new NodeOperationError('No fields to summarize specified');
    const splitBy = splitList(ctx.param('fieldsToSplitBy', 0, ''));
    const groups = new Map<string, { split: Record<string, unknown>; items: Item[] }>();
    for (const it of items) {
      const vals = splitBy.map((f) => getPath(it.json, f, dot));
      const key = JSON.stringify(vals);
      if (!groups.has(key)) { const split: Record<string, unknown> = {}; splitBy.forEach((f, i) => setPath(split, f, vals[i], dot)); groups.set(key, { split, items: [] }); }
      groups.get(key)!.items.push(it);
    }
    if (!splitBy.length) groups.set('[]', { split: {}, items });
    const out: Item[] = [];
    for (const g of groups.values()) {
      const json: Record<string, unknown> = { ...g.split };
      for (const s of specs) {
        if (!s.field) throw new NodeOperationError('No field specified', 'Please add a field to summarize.');
        if (strict && !items.some((it) => getPath(it.json, s.field, dot) !== undefined)) throw new NodeOperationError(`The field '${s.field}' does not exist in any items`, 'Enable "Continue if Field Not Found" to skip it.');
        const present = g.items.map((it) => getPath(it.json, s.field, dot));
        const filled = present.filter((v) => v !== undefined && v !== null && v !== '');
        const nums = filled.map(Number).filter((n) => !Number.isNaN(n));
        const key = `${s.aggregation}_${s.field}`;
        let v: unknown;
        switch (s.aggregation) {
          case 'count': v = filled.length; break;
          case 'countUnique': v = new Set(filled.map((x) => stableStringify(x))).size; break;
          case 'sum': v = nums.reduce((a, b) => a + b, 0); break;
          case 'average': v = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null; break;
          case 'min': v = nums.length ? Math.min(...nums) : null; break;
          case 'max': v = nums.length ? Math.max(...nums) : null; break;
          case 'append': v = s.includeEmpty ? present : filled; break;
          case 'concatenate': { const sep = s.separateBy === 'other' ? s.customSeparator ?? '' : s.separateBy ?? ','; v = (s.includeEmpty ? present : filled).map((x) => (isObject(x) || Array.isArray(x) ? JSON.stringify(x) : String(x ?? ''))).join(sep); break; }
          default: throw new NodeOperationError(`Unknown aggregation '${s.aggregation}'`);
        }
        json[key] = v;
      }
      out.push({ json, pairedItem: g.items.map((it) => ({ item: items.indexOf(it) })) });
    }
    return [out];
  },
};

const compareDatasets: NodeImpl = {
  execute: async (ctx) => {
    const [a = [], b = []] = ctx.allInputs().map((x) => x ?? []);
    const dot = !ctx.param<boolean>('options.disableDotNotation', 0, false);
    const pairs = ctx.param<{ values?: Array<{ field1: string; field2: string }> }>('mergeByFields', 0, {}).values ?? [];
    if (!pairs.length || pairs.some((p) => !p.field1 || !p.field2)) throw new NodeOperationError('You need to define at least one pair of fields to match on');
    const skip = new Set(splitList(ctx.param('options.skipFields', 0, '')));
    const resolve = ctx.param<string>('resolve', 0, 'includeBoth');
    const keyA = (it: Item) => JSON.stringify(pairs.map((p) => getPath(it.json, p.field1, dot) ?? null));
    const keyB = (it: Item) => JSON.stringify(pairs.map((p) => getPath(it.json, p.field2, dot) ?? null));
    const mapB = new Map<string, number>(); b.forEach((it, j) => { const k = keyB(it); if (!mapB.has(k)) mapB.set(k, j); });
    const usedB = new Set<number>();
    const inA: Item[] = []; const same: Item[] = []; const diff: Item[] = []; const inB: Item[] = [];
    a.forEach((ia, i) => {
      const j = mapB.get(keyA(ia));
      if (j === undefined) { inA.push({ ...ia, pairedItem: { item: i, input: 0 } }); return; }
      usedB.add(j);
      const ib = b[j];
      const keys = [...new Set([...Object.keys(ia.json), ...Object.keys(ib.json)])].filter((k) => !skip.has(k));
      const changed = keys.filter((k) => stableStringify(ia.json[k]) !== stableStringify(ib.json[k]));
      if (!changed.length) { same.push({ json: ia.json, pairedItem: [{ item: i, input: 0 }, { item: j, input: 1 }] }); return; }
      const keysObj: Record<string, unknown> = {}; pairs.forEach((p) => { keysObj[p.field1] = getPath(ia.json, p.field1, dot); });
      const differentObj: Record<string, unknown> = {};
      for (const k of changed) differentObj[k] = resolve === 'preferInput1' ? ia.json[k] : resolve === 'preferInput2' ? ib.json[k] : { inputA: ia.json[k], inputB: ib.json[k] };
      diff.push({ json: { keys: keysObj, same: Object.fromEntries(keys.filter((k) => !changed.includes(k)).map((k) => [k, ia.json[k]])), different: differentObj }, pairedItem: [{ item: i, input: 0 }, { item: j, input: 1 }] });
    });
    b.forEach((ib, j) => { if (!usedB.has(j)) inB.push({ ...ib, pairedItem: { item: j, input: 1 } }); });
    return [inA, same, diff, inB];
  },
};

// ---- Date & Time ----
const toDT = (v: unknown, what = 'Date'): DateTime => {
  const d = DateTime.isDateTime(v) ? v : typeof v === 'number' ? DateTime.fromMillis(v) : DateTime.fromISO(String(v), { setZone: true });
  if (!d.isValid) { const f = DateTime.fromJSDate(new Date(String(v))); if (f.isValid) return f; throw new NodeOperationError(`Invalid ${what.toLowerCase()} format`, `'${String(v)}' could not be parsed as a date.`); }
  return d;
};
const dateTime: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems().length ? ctx.inputItems() : [{ json: {} }];
    const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      const action = ctx.param<string>('action', i, 'format');
      const json = clone(items[i].json);
      const dest = String(ctx.param(action === 'getCurrentDate' ? 'outputFieldName' : 'outputFieldNameGeneric', i, action === 'getCurrentDate' ? 'currentDate' : 'data'));
      let value: unknown;
      switch (action) {
        case 'getCurrentDate': { const n = DateTime.now(); value = ctx.param<boolean>('includeTime', i, true) ? n.toISO() : n.startOf('day').toISO(); break; }
        case 'add': case 'subtract': { const d = toDT(ctx.param('date', i)); const dur = { [ctx.param<string>('timeUnit', i, 'days')]: Number(ctx.param('duration', i, 0)) }; value = (action === 'add' ? d.plus(dur) : d.minus(dur)).toISO(); break; }
        case 'format': { const f = ctx.param<string>('format', i, 'yyyy-MM-dd'); value = toDT(ctx.param('date', i)).toFormat(f === 'custom' ? String(ctx.param('customFormat', i, '')) : f); break; }
        case 'extractDate': { const d = toDT(ctx.param('date', i)); const part = ctx.param<string>('part', i, 'month'); value = part === 'week' ? d.weekNumber : d.get(part as 'year'); break; }
        case 'getTimeBetweenDates': {
          const s = toDT(ctx.param('startDate', i), 'Start date'); const e = toDT(ctx.param('endDate', i), 'End date');
          const units = ctx.param<string[]>('units', i, ['day']); const diff = e.diff(s, units as never);
          value = Object.fromEntries(units.map((u) => [u, diff.get((u + 's') as 'days')]));
          break;
        }
        case 'roundDate': { const d = toDT(ctx.param('date', i)); const u = ctx.param<string>('toNearest', i, 'month') as 'month'; value = (ctx.param<string>('mode', i, 'roundDown') === 'roundUp' ? d.endOf(u).plus({ milliseconds: 1 }) : d.startOf(u)).toISO(); break; }
        default: throw new NodeOperationError(`The action '${action}' is not supported`);
      }
      if (action === 'getTimeBetweenDates') json[dest] = value; else setPath(json, dest, value);
      out.push({ json, pairedItem: { item: i } });
    }
    return [out];
  },
};

// ---- Crypto ----
const crypto: NodeImpl = {
  execute: async (ctx) => {
    const items = ctx.inputItems();
    const out: Item[] = [];
    for (let i = 0; i < items.length; i++) {
      const action = ctx.param<string>('action', i, 'hash');
      const prop = String(ctx.param('dataPropertyName', i, 'data'));
      const json = clone(items[i].json);
      if (action === 'generate') {
        const enc = ctx.param<string>('encodingGenerate', i, 'uuid');
        const len = Number(ctx.param('stringLength', i, 32));
        setPath(json, prop, enc === 'uuid' ? randomUUID() : enc === 'ascii' ? Array.from(randomBytes(len), (b) => String.fromCharCode(33 + (b % 94))).join('') : randomBytes(len).toString(enc as BufferEncoding).slice(0, enc === 'hex' ? len : undefined));
      } else {
        const algo = ctx.param<string>('type', i, 'SHA256').toLowerCase();
        const value = String(ctx.param('value', i, ''));
        const encoding = ctx.param<'hex' | 'base64'>('encoding', i, 'hex');
        const h = action === 'hmac' ? createHmac(algo, String(ctx.param('secret', i, ''))) : createHash(algo);
        setPath(json, prop, h.update(value).digest(encoding));
      }
      out.push({ json, pairedItem: { item: i } });
    }
    return [out];
  },
};

export const dataImpls: Record<string, NodeImpl> = {
  'n8n-nodes-base.limit': limit,
  'n8n-nodes-base.sort': sort,
  'n8n-nodes-base.removeDuplicates': removeDuplicates,
  'n8n-nodes-base.aggregate': aggregate,
  'n8n-nodes-base.splitOut': splitOut,
  'n8n-nodes-base.summarize': summarize,
  'n8n-nodes-base.compareDatasets': compareDatasets,
  'n8n-nodes-base.dateTime': dateTime,
  'n8n-nodes-base.crypto': crypto,
};
