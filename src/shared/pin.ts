import type { Item } from '../engine/types';
/** Pin verisi n8n'de [{json:{…}}] ya da düz nesne dizisi olabilir; ikisini de kabul eder (UI ve yürütücü ortak). */
export const normalizePin = (pin: unknown[]): Item[] => pin.map((p) => (p && typeof p === 'object' && 'json' in (p as object) ? (p as Item) : { json: p as Record<string, unknown> }));
