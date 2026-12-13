// Luxon'un global derlemesini sandbox bağlamına yüklenebilir bir dizge olarak üretir (dosya okuma yolu paketleme biçiminden bağımsız olsun diye).
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const dir = path.dirname(require.resolve('luxon/package.json'));
const src = readFileSync(path.join(dir, 'build/global/luxon.js'), 'utf8').replace(/\/\/# sourceMappingURL=.*$/m, '');
const boot = readFileSync(path.join(import.meta.dirname, '../src/engine/sandbox-bootstrap.js'), 'utf8');
writeFileSync(
  path.join(import.meta.dirname, '../src/engine/luxon-src.ts'),
  `// Otomatik üretilir (scripts/gen-sandbox.mjs); düzenleme.\nexport const LUXON_SOURCE: string = ${JSON.stringify(src)};\nexport const BOOTSTRAP_SOURCE: string = ${JSON.stringify(boot)};\n`,
);
console.log('luxon-src.ts üretildi', (src.length / 1024).toFixed(0), 'KB');
