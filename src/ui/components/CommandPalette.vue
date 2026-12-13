<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { faXmark, faMagnifyingGlass, faPlus, faDiagramProject, faWandMagicSparkles } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useAppStore } from '../stores/app';

type Entry = { id: string; section: string; kind: 'Workflows' | 'Actions'; label: string; icon: typeof faPlus; go: string };

const app = useAppStore();
const router = useRouter();
const query = ref('');
const tab = ref<'All' | 'Workflows' | 'Agents' | 'Projects' | 'Credentials' | 'Data Tables' | 'Actions'>('All');
const index = ref(0);
const input = ref<HTMLInputElement | null>(null);
const tabs = ['All', 'Workflows', 'Agents', 'Projects', 'Credentials', 'Data Tables', 'Actions'] as const;

const entries = computed<Entry[]>(() => [
  ...app.workflows.slice(0, 5).map((w) => ({ id: `wf-${w.id}`, section: 'Recent', kind: 'Workflows' as const, label: w.name, icon: faDiagramProject, go: `/workflow/${w.id}` })),
  { id: 'ai-open', section: 'n8n Assistant', kind: 'Actions', label: 'Open n8n Assistant', icon: faWandMagicSparkles, go: '/assistant' },
  { id: 'wf-new', section: 'Workflows', kind: 'Workflows', label: 'Create workflow in Personal', icon: faPlus, go: '/workflow/new' },
]);

const visible = computed(() => {
  const q = query.value.trim().toLowerCase();
  return entries.value.filter((e) => (tab.value === 'All' || e.kind === tab.value) && (!q || e.label.toLowerCase().includes(q)));
});
const sections = computed(() => {
  const out: Array<{ name: string; items: Array<Entry & { i: number }> }> = [];
  visible.value.forEach((e, i) => {
    let s = out.find((x) => x.name === e.section);
    if (!s) out.push((s = { name: e.section, items: [] }));
    s.items.push({ ...e, i });
  });
  return out;
});

watch(() => app.paletteOpen, async (open) => {
  if (!open) return;
  query.value = ''; tab.value = 'All'; index.value = 0;
  await nextTick();
  input.value?.focus();
});
watch([query, tab], () => { index.value = 0; });

function close() { app.paletteOpen = false; }
function run(e: Entry | undefined) {
  if (!e) return;
  close();
  void router.push(e.go);
}
function onKey(ev: KeyboardEvent) {
  if (ev.key === 'Escape') close();
  else if (ev.key === 'ArrowDown') { ev.preventDefault(); index.value = Math.min(index.value + 1, visible.value.length - 1); }
  else if (ev.key === 'ArrowUp') { ev.preventDefault(); index.value = Math.max(index.value - 1, 0); }
  else if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') {
    if (query.value) return;
    ev.preventDefault();
    const i = tabs.indexOf(tab.value) + (ev.key === 'ArrowRight' ? 1 : -1);
    tab.value = tabs[(i + tabs.length) % tabs.length];
  } else if (ev.key === 'Enter') run(visible.value[index.value]);
}
</script>

<template>
  <Transition name="fade">
    <div v-if="app.paletteOpen" class="overlay" data-test-id="command-bar" @mousedown.self="close" @keydown="onKey">
      <div class="panel" role="dialog" aria-label="Command palette">
        <div class="search">
          <input ref="input" v-model="query" class="field" placeholder="Type a command or search…" data-test-id="command-bar-input" />
          <button class="x" aria-label="Close" @click="close"><FontAwesomeIcon :icon="faXmark" /></button>
        </div>
        <div class="tabs">
          <button v-for="t in tabs" :key="t" class="tab" :class="{ on: tab === t }" @click="tab = t">{{ t }}</button>
        </div>
        <div class="results">
          <template v-if="sections.length">
            <div v-for="s in sections" :key="s.name" class="section">
              <div class="section-name">{{ s.name }}</div>
              <button v-for="e in s.items" :key="e.id" class="row" :class="{ on: e.i === index }" @mouseenter="index = e.i" @click="run(e)">
                <FontAwesomeIcon :icon="e.icon" class="row-ico" /><span>{{ e.label }}</span>
              </button>
            </div>
          </template>
          <p v-else class="none"><FontAwesomeIcon :icon="faMagnifyingGlass" /> No results</p>
        </div>
        <footer class="foot"><span>Close <kbd>Esc</kbd></span><span>Change type <kbd>←</kbd><kbd>→</kbd></span></footer>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; z-index: 50; background: oklch(0 0 0 / 0.55); display: flex; align-items: flex-start; justify-content: center; padding-top: 12vh; }
.panel { width: min(640px, calc(100vw - 48px)); max-height: 66vh; display: flex; flex-direction: column; background: var(--color--background--light-3); border: 1px solid var(--border-color--strong); border-radius: var(--radius--md); box-shadow: var(--shadow--xl); overflow: hidden; transform-origin: top center; animation: pop var(--duration--snappy) var(--easing--ease-out-quart); }
@keyframes pop { from { transform: scale(0.97) translateY(-6px); opacity: 0; } }
.search { display: flex; align-items: center; padding: var(--spacing--xs) var(--spacing--sm); border-bottom: var(--border); }
.field { flex: 1; background: transparent; border: 0; outline: none; font-size: var(--font-size--md); }
.x { width: 28px; height: 28px; border-radius: var(--radius--2xs); color: var(--text-color--subtle); }
.x:hover { background: var(--background--hover); }
.tabs { display: flex; gap: 2px; padding: var(--spacing--2xs) var(--spacing--sm); overflow-x: auto; }
.tab { height: 26px; padding: 0 var(--spacing--xs); border-radius: var(--radius--full); font-size: var(--font-size--xs); color: var(--text-color--subtle); transition: background-color var(--duration--snappy); }
.tab:hover { background: var(--background--hover); }
.tab.on { background: var(--background--active); color: var(--text-color); }
.results { flex: 1; overflow-y: auto; padding: 0 var(--spacing--2xs) var(--spacing--2xs); }
.section-name { padding: var(--spacing--xs) var(--spacing--xs) var(--spacing--4xs); font-size: var(--font-size--2xs); color: var(--text-color--subtler); }
.row { display: flex; align-items: center; gap: var(--spacing--xs); width: 100%; height: 34px; padding: 0 var(--spacing--xs); border-radius: var(--radius--2xs); font-size: var(--font-size--sm); text-align: left; }
.row.on { background: var(--background--active); }
.row-ico { width: 14px; color: var(--text-color--subtle); }
.none { padding: var(--spacing--lg); text-align: center; color: var(--text-color--subtler); font-size: var(--font-size--sm); }
.foot { display: flex; gap: var(--spacing--md); padding: var(--spacing--2xs) var(--spacing--sm); border-top: var(--border); font-size: var(--font-size--2xs); color: var(--text-color--subtler); }
kbd { margin-left: 4px; padding: 1px 5px; border-radius: var(--radius--4xs); background: var(--background--active); font-family: inherit; }
.fade-enter-active, .fade-leave-active { transition: opacity var(--duration--snappy); }
.fade-enter-from, .fade-leave-to { opacity: 0; }
</style>
