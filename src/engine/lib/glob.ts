// Dosya seçici kalıbı: `*`, `?`, `**` ve `{a,b}`. Kalıbın sabit ön eki (dizin) ayrı döner, taramayı daraltır.
export function globToRegExp(pattern: string): RegExp {
  let re = '', i = 0;
  while (i < pattern.length) {
    const c = pattern[i];
    if (c === '*') {
      if (pattern[i + 1] === '*') { re += '.*'; i += 2; if (pattern[i] === '/') i++; continue; }
      re += '[^/]*'; i++; continue;
    }
    if (c === '?') { re += '[^/]'; i++; continue; }
    if (c === '{') { const j = pattern.indexOf('}', i); if (j > 0) { re += '(?:' + pattern.slice(i + 1, j).split(',').map((x) => x.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|') + ')'; i = j + 1; continue; } }
    re += c.replace(/[.+^$()|[\]\\{}]/g, '\\$&'); i++;
  }
  return new RegExp('^' + re + '$');
}
export const hasGlob = (p: string) => /[*?{]/.test(p);
/** Kalıpta ilk özel karaktere kadar olan dizin (taramaya başlanacak yer). */
export function globBase(pattern: string): string {
  const idx = pattern.search(/[*?{]/);
  const head = idx < 0 ? pattern : pattern.slice(0, idx);
  const cut = head.lastIndexOf('/');
  return cut < 0 ? '.' : head.slice(0, cut) || '/';
}
