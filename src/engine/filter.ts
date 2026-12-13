// Filter / If / Switch ortak koşul motoru. Biçim n8n'in "filter" parametresiyle aynıdır (leftValue, rightValue, operator{type,operation}).
import { DateTime } from 'luxon';
import { NodeOperationError } from './context';

export type FilterType = 'string' | 'number' | 'boolean' | 'dateTime' | 'array' | 'object';
export interface FilterCondition { id?: string; leftValue: unknown; rightValue: unknown; operator: { type: FilterType; operation: string; rightType?: string } }
export interface FilterParameter {
  options?: { caseSensitive?: boolean; leftValue?: string; typeValidation?: 'strict' | 'loose'; version?: number };
  conditions: FilterCondition[];
  combinator: 'and' | 'or';
}
export interface FilterOptions { ignoreCase?: boolean; looseTypeValidation?: boolean }

/** Sağ değeri gerekmeyen işlemler (arayüzde tek değerli). */
export const SINGLE_VALUE_OPERATIONS = new Set(['exists', 'notExists', 'empty', 'notEmpty', 'true', 'false']);

const typeName = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v);

function toDate(v: unknown): DateTime | null {
  let d: DateTime;
  if (DateTime.isDateTime(v)) d = v;
  else if (v instanceof Date) d = DateTime.fromJSDate(v);
  else if (typeof v === 'string') { d = DateTime.fromISO(v, { setZone: true }); if (!d.isValid) d = DateTime.fromJSDate(new Date(v)); }
  else if (typeof v === 'number') d = DateTime.fromMillis(v);
  else return null;
  return d.isValid ? d : null;
}

/** Değeri koşul türüne çevirir. Katı kipte tür uyuşmazlığı hata verir (n8n iletisiyle). */
function cast(value: unknown, type: FilterType, strict: boolean, where: string): unknown {
  if (value === undefined || value === null) return value;
  const wrong = () => new NodeOperationError(`Wrong type: '${typeof value === 'object' ? JSON.stringify(value) : String(value)}' is ${typeName(value) === 'object' ? 'an object' : /^[aeiou]/.test(typeName(value)) ? 'an ' + typeName(value) : 'a ' + typeName(value)} but was expecting ${/^[aeiou]/.test(type) ? 'an' : 'a'} ${type} ${where}`);
  switch (type) {
    case 'string': if (typeof value === 'string') return value; if (strict) throw wrong(); return String(value);
    case 'number': if (typeof value === 'number') return value; if (strict) throw wrong(); { const n = Number(value); if (value === '' || Number.isNaN(n)) throw wrong(); return n; }
    case 'boolean':
      if (typeof value === 'boolean') return value;
      if (strict) throw wrong();
      if (value === 'true' || value === 1 || value === '1') return true;
      if (value === 'false' || value === 0 || value === '0') return false;
      throw wrong();
    case 'dateTime': { const d = toDate(value); if (!d) throw wrong(); return d; }
    case 'array': if (Array.isArray(value)) return value; if (!strict && typeof value === 'string') { try { const a = JSON.parse(value); if (Array.isArray(a)) return a; } catch { /* aşağıda hata */ } } throw wrong();
    case 'object': if (typeof value === 'object' && !Array.isArray(value)) return value; if (!strict && typeof value === 'string') { try { const o = JSON.parse(value); if (o && typeof o === 'object' && !Array.isArray(o)) return o; } catch { /* aşağıda hata */ } } throw wrong();
  }
}

function compare(op: string, l: unknown, r: unknown, type: FilterType, ci: boolean): boolean {
  const s = (x: unknown) => (ci && typeof x === 'string' ? x.toLowerCase() : x);
  switch (op) {
    case 'exists': return l !== undefined && l !== null;
    case 'notExists': return l === undefined || l === null;
    case 'empty': return type === 'array' ? !l || (l as unknown[]).length === 0 : type === 'object' ? !l || Object.keys(l as object).length === 0 : l === undefined || l === null || l === '';
    case 'notEmpty': return !compare('empty', l, r, type, ci);
    case 'true': return l === true;
    case 'false': return l === false;
    case 'equals': return type === 'dateTime' ? (l as DateTime)?.toMillis() === (r as DateTime)?.toMillis() : type === 'object' || type === 'array' ? JSON.stringify(l) === JSON.stringify(r) : s(l) === s(r);
    case 'notEquals': return !compare('equals', l, r, type, ci);
    case 'contains': return type === 'array' ? (l as unknown[] ?? []).some((x) => JSON.stringify(x) === JSON.stringify(r) || x === r) : String(s(l) ?? '').includes(String(s(r) ?? ''));
    case 'notContains': return !compare('contains', l, r, type, ci);
    case 'startsWith': return String(s(l) ?? '').startsWith(String(s(r) ?? ''));
    case 'notStartsWith': return !compare('startsWith', l, r, type, ci);
    case 'endsWith': return String(s(l) ?? '').endsWith(String(s(r) ?? ''));
    case 'notEndsWith': return !compare('endsWith', l, r, type, ci);
    case 'regex': { const m = String(r).match(/^\/(.*)\/([gimsuy]*)$/s); const re = m ? new RegExp(m[1], m[2]) : new RegExp(String(r)); return re.test(String(l ?? '')); }
    case 'notRegex': return !compare('regex', l, r, type, ci);
    case 'gt': case 'after': return type === 'dateTime' ? (l as DateTime).toMillis() > (r as DateTime).toMillis() : (l as number) > (r as number);
    case 'lt': case 'before': return type === 'dateTime' ? (l as DateTime).toMillis() < (r as DateTime).toMillis() : (l as number) < (r as number);
    case 'gte': case 'afterOrEquals': return type === 'dateTime' ? (l as DateTime).toMillis() >= (r as DateTime).toMillis() : (l as number) >= (r as number);
    case 'lte': case 'beforeOrEquals': return type === 'dateTime' ? (l as DateTime).toMillis() <= (r as DateTime).toMillis() : (l as number) <= (r as number);
    case 'lengthEquals': return (l as unknown[]).length === Number(r);
    case 'lengthNotEquals': return (l as unknown[]).length !== Number(r);
    case 'lengthGt': return (l as unknown[]).length > Number(r);
    case 'lengthLt': return (l as unknown[]).length < Number(r);
    case 'lengthGte': return (l as unknown[]).length >= Number(r);
    case 'lengthLte': return (l as unknown[]).length <= Number(r);
  }
  throw new NodeOperationError(`The operator '${op}' is not supported for type '${type}'`);
}

/** Koşullar zaten çözülmüş (ifadeleri değerlendirilmiş) gelir. */
export function evaluateFilter(filter: FilterParameter, options: FilterOptions, itemIndex: number): boolean {
  const conds = filter?.conditions ?? [];
  if (!conds.length) return true;
  const strict = !(options.looseTypeValidation ?? false) && (filter.options?.typeValidation ?? 'strict') === 'strict';
  const ci = options.ignoreCase ?? (filter.options?.caseSensitive === false);
  const results: boolean[] = [];
  for (let i = 0; i < conds.length; i++) {
    const c = conds[i];
    const { type, operation } = c.operator;
    const where = `[condition ${i}, item ${itemIndex}]`;
    const single = SINGLE_VALUE_OPERATIONS.has(operation);
    // exists/notExists değerin türünü sınamaz
    const l = operation === 'exists' || operation === 'notExists' ? c.leftValue : cast(c.leftValue, type, strict, where);
    const rType: FilterType = type === 'array' && /^length/.test(operation) ? 'number' : type === 'array' && /contains/i.test(operation) ? ('string' as FilterType) : type;
    const r = single ? undefined : type === 'array' ? c.rightValue : cast(c.rightValue, rType, strict, where);
    const ok = compare(operation, l, r, type, ci);
    if (filter.combinator === 'or' && ok) return true;
    if (filter.combinator !== 'or' && !ok) return false;
    results.push(ok);
  }
  return filter.combinator === 'or' ? false : true;
}
