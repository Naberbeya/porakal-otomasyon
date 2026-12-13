<script setup lang="ts">
// Düğüm verisi görünümü: Schema | Table | JSON (n8n NDV ile aynı üç görünüm).
import { computed, ref } from 'vue';
import { faChevronDown, faChevronRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import type { Item } from '../../../engine/types';
import CodeEditor from './CodeEditor.vue';

const props = defineProps<{ items: Item[]; mode: 'schema' | 'table' | 'json' | 'binary'; search: string }>();

// Binary: her öğenin ikili alanları; resimler önizlenir, "Download" kayıt penceresi açar
const binaries = computed(() => props.items.flatMap((it, i) => Object.entries(it.binary ?? {}).map(([key, b]) => ({ i, key, b }))));
const isImage = (m: string) => /^image\/(png|jpe?g|gif|webp)$/.test(m);
const download = (b: { data: string; fileName?: string }) => window.n8n.files.saveBinary(b.fileName ?? 'file', b.data);

const matches = (it: Item) => !props.search || JSON.stringify(it.json).toLowerCase().includes(props.search.toLowerCase());
const shown = computed(() => props.items.map((it, i) => ({ it, i })).filter(({ it }) => matches(it)));
const MAX_ROWS = 250;
const rows = computed(() => shown.value.slice(0, MAX_ROWS));
const cols = computed(() => { const s = new Set<string>(); for (const { it } of rows.value.slice(0, 100)) Object.keys(it.json).forEach((k) => s.add(k)); return [...s]; });
const cell = (v: unknown): string => {
  if (v === undefined) return '[undefined]';
  if (v === null) return '[null]';
  if (typeof v === 'string') return v;
  const s = JSON.stringify(v);
  return s.length > 160 ? s.slice(0, 160) + '…' : s;
};
const jsonText = computed(() => { const s = JSON.stringify(shown.value.map(({ it }) => it.json), null, 2); return s.length > 300000 ? s.slice(0, 300000) + '\n… (truncated)' : s; });

// Schema: ilk öğenin yapısı (n8n tüm öğelerin anahtarlarını birleştirir)
type Node = { key: string; type: string; preview: string; children: Node[] };
const typeOf = (v: unknown) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
function build(obj: unknown, depth = 0): Node[] {
  if (depth > 6 || obj === null || typeof obj !== 'object') return [];
  const entries = Array.isArray(obj) ? obj.slice(0, 20).map((v, i) => [`[${i}]`, v] as const) : Object.entries(obj as Record<string, unknown>);
  return entries.map(([key, v]) => ({ key, type: typeOf(v), preview: v !== null && typeof v === 'object' ? (Array.isArray(v) ? `[${v.length}]` : '') : String(v), children: build(v, depth + 1) }));
}
const schema = computed(() => {
  const merged: Record<string, unknown> = {};
  for (const { it } of shown.value.slice(0, 50)) for (const [k, v] of Object.entries(it.json)) if (!(k in merged)) merged[k] = v;
  return build(merged);
});
const collapsed = ref<Record<string, boolean>>({});
const flat = (nodes: Node[], path = '', depth = 0): Array<Node & { path: string; depth: number }> =>
  nodes.flatMap((n) => { const p = `${path}/${n.key}`; return [{ ...n, path: p, depth }, ...(collapsed.value[p] ? [] : flat(n.children, p, depth + 1))]; });
const TYPE_ICON: Record<string, string> = { string: 'Aa', number: '#', boolean: '◐', array: '[]', object: '{}', null: '∅' };
</script>

<template>
  <div class="dv" :data-test-id="`data-view-${mode}`">
    <p v-if="!shown.length" class="none">{{ search ? 'No matching items' : 'No data' }}</p>
    <div v-else-if="mode === 'table'" class="tbl-wrap">
      <table class="tbl" data-test-id="data-table">
        <thead><tr><th class="idx" /><th v-for="c in cols" :key="c">{{ c }}</th></tr></thead>
        <tbody>
          <tr v-for="{ it, i } in rows" :key="i"><td class="idx">{{ i }}</td><td v-for="c in cols" :key="c" :class="{ nul: it.json[c] === undefined || it.json[c] === null }">{{ cell(it.json[c]) }}</td></tr>
        </tbody>
      </table>
      <p v-if="shown.length > MAX_ROWS" class="more">Showing the first {{ MAX_ROWS }} of {{ shown.length }} items</p>
    </div>
    <ul v-else-if="mode === 'binary'" class="bins" data-test-id="data-binary">
      <li v-for="x in binaries" :key="x.i + x.key" class="bin" data-test-id="binary-card">
        <img v-if="isImage(x.b.mimeType) && x.b.data.length < 2_000_000" class="prev" :src="`data:${x.b.mimeType};base64,${x.b.data}`" :alt="x.b.fileName ?? x.key">
        <dl><dt>Item {{ x.i }} · {{ x.key }}</dt><dd><b>{{ x.b.fileName ?? '(no name)' }}</b></dd><dd>{{ x.b.mimeType }}<template v-if="x.b.fileSize"> · {{ x.b.fileSize }}</template></dd></dl>
        <button class="btn btn-outline" data-test-id="binary-download" @click="download(x.b)">Download</button>
      </li>
      <li v-if="!binaries.length" class="none">No binary data</li>
    </ul>
    <CodeEditor v-else-if="mode === 'json'" :model-value="jsonText" language="json" read-only test-id="data-json" />
    <ul v-else class="schema" data-test-id="data-schema">
      <li v-for="n in flat(schema)" :key="n.path" :style="{ paddingLeft: n.depth * 16 + 'px' }">
        <button v-if="n.children.length" class="tog" :aria-label="collapsed[n.path] ? 'Expand' : 'Collapse'" @click="collapsed[n.path] = !collapsed[n.path]"><FontAwesomeIcon :icon="collapsed[n.path] ? faChevronRight : faChevronDown" /></button><span v-else class="tog" />
        <span class="ti" :title="n.type">{{ TYPE_ICON[n.type] ?? '?' }}</span><span class="k">{{ n.key }}</span><span class="p">{{ n.preview }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.dv { min-height: 0; }
.none { padding: var(--spacing--lg); text-align: center; color: var(--text-color--subtler); font-size: var(--font-size--sm); }
.tbl-wrap { overflow: auto; max-height: 100%; }
.tbl { border-collapse: separate; border-spacing: 0; font-size: var(--font-size--sm); min-width: 100%; }
.tbl th, .tbl td { text-align: left; padding: 6px 10px; border-bottom: 1px solid var(--border-color); border-right: 1px solid var(--border-color); max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; }
.tbl th { position: sticky; top: 0; background: var(--color--background--light-3); font-weight: var(--font-weight--medium); z-index: 1; }
.tbl .idx { color: var(--text-color--subtler); width: 36px; }
.tbl td.nul { color: var(--text-color--subtler); font-style: italic; }
.more { padding: 8px 10px; font-size: var(--font-size--xs); color: var(--text-color--subtler); }
.schema { list-style: none; margin: 0; padding: 0; font-size: var(--font-size--sm); }
.schema li { display: flex; align-items: center; gap: 6px; min-height: 26px; }
.tog { width: 16px; font-size: 9px; color: var(--text-color--subtler); display: inline-flex; justify-content: center; }
.ti { min-width: 20px; height: 18px; padding: 0 3px; border-radius: 4px; background: var(--color--background--light-2); font-size: 10px; display: inline-flex; align-items: center; justify-content: center; color: var(--text-color--subtle); }
.k { font-weight: var(--font-weight--medium); }
.p { color: var(--text-color--subtle); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: text; }
.bins { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--spacing--2xs); }
.bin { display: flex; align-items: center; gap: var(--spacing--xs); padding: var(--spacing--xs); border: 1px solid var(--border-color); border-radius: var(--radius--xs); }
.bin dl { flex: 1; min-width: 0; margin: 0; font-size: var(--font-size--sm); } .bin dt { color: var(--text-color--subtler); font-size: var(--font-size--xs); } .bin dd { margin: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.prev { width: 56px; height: 56px; object-fit: cover; border-radius: var(--radius--2xs); }
</style>
