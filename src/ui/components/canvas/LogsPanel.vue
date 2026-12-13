<script setup lang="ts">
// n8n'deki alt "Logs" paneli: son çalıştırmanın düğüm sırası (durum, süre), seçilen çalıştırmanın çıktısı (Table/JSON); çift tıklama NDV'yi açar.
import { computed, ref, watch } from 'vue';
import { faCheck, faChevronDown, faChevronUp, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import DataView from '../ndv/DataView.vue';
import { useWorkflowStore } from '../../stores/workflow';

const wf = useWorkflowStore();
const open = defineModel<boolean>('open', { default: false });
const selected = ref<string | null>(null);
const mode = ref<'table' | 'json'>('table');

const rows = computed(() => Object.entries(wf.runData)
  .flatMap(([name, tasks]) => tasks.map((t, run) => ({ key: `${name}#${run}`, name, run, t })))
  .sort((a, b) => a.t.executionIndex - b.t.executionIndex));
const current = computed(() => rows.value.find((r) => r.key === selected.value) ?? rows.value.at(-1) ?? null);
const items = computed(() => current.value?.t.data.main?.[0] ?? []);
watch(() => rows.value.length, (n, o) => { if (n < (o ?? 0) || n === 0) selected.value = null; });

const dur = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`);
const total = computed(() => rows.value.reduce((s, r) => s + r.t.executionTime, 0));
const failed = computed(() => rows.value.some((r) => r.t.executionStatus === 'error'));
const counts = (r: (typeof rows.value)[number]) => r.t.data.main.map((o) => (o ?? []).length).join(' / ');
</script>

<template>
  <footer class="logs" :class="{ open }" data-test-id="logs-panel">
    <button class="bar" data-test-id="logs-toggle" :aria-expanded="open" @click="open = !open">
      <span class="label">Logs</span>
      <span v-if="rows.length" class="summary" :class="{ bad: failed }" data-test-id="logs-summary">{{ failed ? 'Error' : 'Success' }} in {{ dur(total) }}</span>
      <FontAwesomeIcon :icon="open ? faChevronDown : faChevronUp" class="chev" />
    </button>
    <slot />
    <div v-if="open" class="body" data-test-id="logs-body">
      <p v-if="!rows.length" class="empty" data-test-id="logs-empty">Nothing to show yet. Execute the workflow to see its log here.</p>
      <template v-else>
        <ul class="tree" data-test-id="logs-tree">
          <li v-for="r in rows" :key="r.key" class="row" :class="{ on: current?.key === r.key, err: r.t.executionStatus === 'error' }" data-test-id="logs-row" :data-node-name="r.name" @click="selected = r.key" @dblclick="wf.openNdv(r.name)">
            <FontAwesomeIcon :icon="r.t.executionStatus === 'error' ? faXmark : faCheck" class="st" />
            <span class="nm">{{ r.name }}</span>
            <span class="meta">{{ r.t.executionStatus === 'error' ? 'Error' : 'Success' }} in {{ dur(r.t.executionTime) }}</span>
            <span class="n">{{ counts(r) }}</span>
          </li>
        </ul>
        <section class="out" data-test-id="logs-output">
          <header class="oh">
            <span class="ot">Output <span v-if="current" class="oc">{{ items.length }} {{ items.length === 1 ? 'item' : 'items' }}</span></span>
            <span class="seg"><button :class="{ on: mode === 'table' }" data-test-id="logs-mode-table" @click="mode = 'table'">Table</button><button :class="{ on: mode === 'json' }" data-test-id="logs-mode-json" @click="mode = 'json'">JSON</button></span>
          </header>
          <div v-if="current?.t.error" class="error" data-test-id="logs-error"><strong>{{ current.t.error.message }}</strong><span v-if="current.t.error.description">{{ current.t.error.description }}</span></div>
          <div v-else class="data"><DataView :items="items" :mode="mode" search="" /></div>
        </section>
      </template>
    </div>
  </footer>
</template>

<style scoped>
.logs { position: absolute; z-index: 4; left: 0; right: 0; bottom: 0; display: flex; flex-direction: column; background: var(--color--background--light-3); border-top: var(--border); font-size: var(--font-size--xs); }
.logs.open { height: var(--logs-h); box-shadow: var(--shadow--lg); }
.bar { flex: none; display: flex; align-items: center; gap: var(--spacing--xs); height: 32px; padding: 0 var(--spacing--sm); text-align: left; font-size: var(--font-size--xs); font-weight: var(--font-weight--medium); }
.bar:hover { background: var(--background--hover); }
.summary { color: var(--color--green-600, #1f8f4e); font-weight: var(--font-weight--regular); }
.summary.bad { color: var(--color--red-500, #e5484d); }
.chev { margin-left: auto; margin-right: 150px; color: var(--text-color--subtle); }
.body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(240px, 36%) 1fr; border-top: var(--border); }
.empty { grid-column: 1 / -1; padding: var(--spacing--lg); color: var(--text-color--subtle); font-size: var(--font-size--sm); }
.tree { overflow-y: auto; border-right: var(--border); padding: var(--spacing--3xs); }
.row { display: grid; grid-template-columns: 16px 1fr auto auto; align-items: center; gap: var(--spacing--2xs); padding: 7px var(--spacing--xs); border-radius: var(--radius--2xs); cursor: pointer; font-size: var(--font-size--sm); }
.row:hover { background: var(--background--hover); }
.row.on { background: color-mix(in oklch, var(--color--pink-500) 14%, transparent); }
.st { color: var(--color--green-600, #1f8f4e); }
.row.err .st { color: var(--color--red-500, #e5484d); }
.nm { font-weight: var(--font-weight--medium); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.meta { color: var(--text-color--subtle); font-size: var(--font-size--xs); }
.n { color: var(--text-color--subtler); font-size: var(--font-size--xs); min-width: 20px; text-align: right; }
.out { display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.oh { flex: none; display: flex; align-items: center; justify-content: space-between; padding: var(--spacing--2xs) var(--spacing--sm); border-bottom: var(--border); }
.ot { font-weight: var(--font-weight--medium); font-size: var(--font-size--sm); }
.oc { margin-left: var(--spacing--2xs); color: var(--text-color--subtle); font-weight: var(--font-weight--regular); font-size: var(--font-size--xs); }
.seg { display: inline-flex; padding: 2px; border: var(--border); border-radius: var(--radius--xs); }
.seg button { padding: 2px 10px; border-radius: var(--radius--3xs, 4px); font-size: var(--font-size--xs); color: var(--text-color--subtle); }
.seg button.on { background: var(--background--hover); color: var(--text-color); font-weight: var(--font-weight--medium); }
.data { flex: 1; min-height: 0; overflow: auto; padding: var(--spacing--2xs) var(--spacing--sm); }
.error { display: flex; flex-direction: column; gap: 4px; padding: var(--spacing--sm); color: var(--color--red-500, #e5484d); font-size: var(--font-size--sm); }
.error span { color: var(--text-color--subtle); }
</style>
