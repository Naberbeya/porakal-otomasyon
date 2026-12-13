// RFC 4180 uyumlu küçük CSV ayrıştırıcı/üretici (tırnaklı alan, çift tırnak kaçışı, alan içi satır sonu).
export function parseCsvRows(text: string, delimiter = ','): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, i = 0, any = false;
  const src = text.replace(/^﻿/, '');
  while (i < src.length) {
    const c = src[i];
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { field += '"'; i += 2; continue; } quoted = false; i++; continue; }
      field += c; i++; continue;
    }
    if (c === '"' && field === '') { quoted = true; any = true; i++; continue; }
    if (src.startsWith(delimiter, i)) { row.push(field); field = ''; any = true; i += delimiter.length; continue; }
    if (c === '\r' || c === '\n') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = ''; any = false; i++; continue;
    }
    field += c; any = true; i++;
  }
  if (quoted) throw new Error('Quoted field is not closed');
  if (any || field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export interface CsvReadOptions { delimiter?: string; headerRow?: boolean; fromLine?: number; skipEmptyLines?: boolean }
/** Başlık satırı varsa nesne dizisi; yoksa `0`,`1`,… anahtarlı nesneler (n8n davranışı). */
export function csvToObjects(text: string, o: CsvReadOptions = {}): Array<Record<string, string>> {
  let rows = parseCsvRows(text, o.delimiter ?? ',');
  if (o.fromLine && o.fromLine > 0) rows = rows.slice(o.fromLine);
  if (o.skipEmptyLines ?? true) rows = rows.filter((r) => !(r.length === 1 && r[0] === ''));
  if (!rows.length) return [];
  const headerRow = o.headerRow ?? true;
  const header = headerRow ? rows[0] : rows[0].map((_, i) => String(i));
  const body = headerRow ? rows.slice(1) : rows;
  return body.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ''])));
}

const cell = (v: unknown, d: string): string => {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return /["\r\n]/.test(s) || s.includes(d) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function objectsToCsv(rows: Array<Record<string, unknown>>, o: { delimiter?: string; header?: boolean } = {}): string {
  const d = o.delimiter ?? ',';
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  const lines = rows.map((r) => cols.map((c) => cell(r[c], d)).join(d));
  if (o.header ?? true) lines.unshift(cols.map((c) => cell(c, d)).join(d));
  return lines.join('\n');
}
