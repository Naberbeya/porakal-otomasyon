// ref/tokens.json (n8n Cloud CSS'inden çıkarılmış jetonlar) → src/ui/styles/tokens.css
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const t = JSON.parse(await readFile(path.join(root, 'ref/tokens.json'), 'utf8'));
const block = (sel, vars) =>
  `${sel}{\n${Object.entries(vars).map(([k, v]) => `  ${k}:${v};`).join('\n')}\n}\n`;
const css =
  '/* Otomatik üretildi: scripts/gen-tokens.mjs ← ref/tokens.json. Elle düzenleme. */\n' +
  block(':root', t.root) +
  block('[data-theme=light]', t.light) +
  block('[data-theme=dark]', t.dark) +
  '@media (prefers-color-scheme: dark){\n' + block('body:not([data-theme])', t.dark) + '}\n';
await writeFile(path.join(root, 'src/ui/styles/tokens.css'), css);
console.log(`tokens.css: root ${Object.keys(t.root).length}, light ${Object.keys(t.light).length}, dark ${Object.keys(t.dark).length}`);
