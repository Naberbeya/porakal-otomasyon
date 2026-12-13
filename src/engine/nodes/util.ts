import { NodeOperationError } from '../context';
import type { Item } from '../types';

export const clone = <T,>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

/** "a.b.c" yolu; dotNotation=false ise anahtar olduğu gibi. */
export function getPath(obj: unknown, path: string, dot = true): unknown {
  if (!dot) return (obj as Record<string, unknown> | undefined)?.[path];
  return path.split('.').reduce<unknown>((o, k) => (o !== null && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), obj);
}
export function setPath(obj: Record<string, unknown>, path: string, value: unknown, dot = true): void {
  if (!dot) { obj[path] = value; return; }
  const keys = path.split('.');
  let cur = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const k = keys[i];
    if (cur[k] === null || typeof cur[k] !== 'object') cur[k] = {};
    cur = cur[k] as Record<string, unknown>;
  }
  cur[keys[keys.length - 1]] = value;
}
export function deletePath(obj: Record<string, unknown>, path: string, dot = true): void {
  if (!dot) { delete obj[path]; return; }
  const keys = path.split('.');
  let cur: unknown = obj;
  for (let i = 0; i < keys.length - 1; i++) { cur = (cur as Record<string, unknown> | undefined)?.[keys[i]]; if (cur === null || typeof cur !== 'object') return; }
  delete (cur as Record<string, unknown>)[keys[keys.length - 1]];
}

export const splitList = (s: unknown): string[] => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** Anahtarları sıralı, kararlı JSON (kopya karşılaştırması için). */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v as object).sort().map((k) => JSON.stringify(k) + ':' + stableStringify((v as Record<string, unknown>)[k])).join(',') + '}';
  return JSON.stringify(v) ?? 'undefined';
}

export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Code/Set gibi düğümlerin döndürdüğü değeri öğe dizisine çevirir; json yoksa nesneyi sarar. */
export function toItems(value: unknown, mode: 'all' | 'each', who = 'Code'): Item[] {
  const bad = () => new NodeOperationError(`Code doesn't return items properly`, mode === 'all' ? 'Please return an array of objects, one for each item you would like to output.' : 'An object is expected.');
  const wrapOne = (x: unknown): Item => {
    if (!isObject(x)) throw bad();
    if ('json' in x) {
      if (!isObject(x.json)) throw new NodeOperationError(`A 'json' property isn't an object`, `In the returned data, every key named 'json' must point to an object.`);
      return x as unknown as Item;
    }
    return { json: x };
  };
  void who;
  if (value === null || value === undefined) return [];
  if (mode === 'each') return [wrapOne(value)];
  if (!Array.isArray(value)) { if (isObject(value)) return [wrapOne(value)]; throw bad(); }
  return value.filter((x) => x !== null && x !== undefined).map(wrapOne);
}
