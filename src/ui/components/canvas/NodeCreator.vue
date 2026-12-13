<script setup lang="ts">
// n8n'deki gibi adım adım ekleme: kök liste → kategori ("Action in an app", "Data transformation"…) → uygulama → eylem. Arama düz sonuç listesi verir.
import { computed, nextTick, ref, watch } from 'vue';
import { faArrowRight, faChevronLeft, faMagnifyingGlass, faXmark, faBolt, faCircleNodes, faCode, faDiagramProject, faWandMagicSparkles, faWrench } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { NODE_TYPES, type NodeAction, type NodeTypeDescription } from '../../../nodes/registry';
import { iconFor } from './nodeIcons';
import { useWorkflowStore } from '../../stores/workflow';

const wf = useWorkflowStore();
const query = ref('');
const index = ref(0);
const input = ref<HTMLInputElement | null>(null);
const B = 'n8n-nodes-base.';

// Boş tuvalde "What triggers this workflow?", sonrasında "What happens next?" (gözlenen; SPEC §3)
const triggerMode = computed(() => wf.isEmpty);

interface View { id: string; title: string; subtitle?: string; node?: NodeTypeDescription }
const stack = ref<View[]>([]);
const view = computed(() => stack.value.at(-1) ?? null);

interface Entry { key: string; title: string; description: string; icon: string; color: string; arrow?: boolean; node?: NodeTypeDescription; action?: NodeAction; open?: View }
const byType = (t: string) => NODE_TYPES.find((n) => n.type === B + t)!;
const nodeEntry = (t: NodeTypeDescription, over?: { title?: string; description?: string }): Entry => ({
  key: t.type, title: over?.title ?? t.displayName, description: over?.description ?? t.description, icon: t.icon, color: t.color, node: t,
  ...(t.actions?.length ? { arrow: true } : {}),
});

/** Tetikleyici kök listesi (n8n sırası ve metinleri). */
const TRIGGER_TEXT: Record<string, { title: string; description: string }> = {
  manualTrigger: { title: 'Trigger manually', description: 'Runs the flow on clicking a button. Good for getting started quickly' },
  scheduleTrigger: { title: 'On a schedule', description: 'Runs the flow every day, hour, or custom interval' },
  webhook: { title: 'On webhook call', description: 'Runs the flow on receiving an HTTP request' },
  chatTrigger: { title: 'On chat message', description: 'Runs the flow when a user sends a chat message. For use with AI nodes' },
  executeWorkflowTrigger: { title: 'When executed by another workflow', description: 'Runs the flow when called by the Execute Workflow node from a different workflow' },
};
const APP_EVENT_ENTRY: Entry = { key: 'app-events', title: 'On app event', description: 'Runs the flow when something happens in an app like Telegram, Notion or Airtable', icon: 'bolt', color: 'var(--text-color)', arrow: true, open: { id: 'app-events', title: 'On app event' } };
const OTHER_TRIGGERS = ['errorTrigger', 'localFileTrigger'];
const APP_TRIGGERS = ['gmailTrigger', 'telegramTrigger'];
const CATEGORY: Record<string, { title: string; description: string; icon: string; members: (t: NodeTypeDescription) => boolean }> = {
  ai: { title: 'AI', description: 'Build autonomous agents, summarize or search documents, etc.', icon: 'wand', members: (t) => t.group === 'ai' && !t.aiOutput },
  app: { title: 'Action in an app', description: 'Do something in an app or service like Gmail, Telegram or Slack', icon: 'bolt', members: (t) => t.group === 'app' },
  transform: { title: 'Data transformation', description: 'Manipulate, filter or convert data', icon: 'nodes', members: (t) => t.group === 'transform' && !CORE.includes(t.type.slice(B.length)) },
  flow: { title: 'Flow', description: 'Branch, merge or loop the flow, etc.', icon: 'diagram', members: (t) => (t.group === 'flow' || FLOW_EXTRA.includes(t.type.slice(B.length))) && !CORE.includes(t.type.slice(B.length)) },
  core: { title: 'Core', description: 'Run code, make HTTP requests, set webhooks, etc.', icon: 'code', members: (t) => CORE.includes(t.type.slice(B.length)) },
  trigger: { title: 'Add another trigger', description: 'Triggers start your workflow. Workflows can have multiple triggers.', icon: 'bolt', members: (t) => t.group === 'trigger' },
};
const CORE = ['code', 'httpRequest', 'executeCommand', 'readWriteFile', 'convertToFile', 'extractFromFile', 'executeWorkflow', 'respondToWebhook'];
const FLOW_EXTRA = ['noOp', 'stopAndError'];
const CAT_ICON: Record<string, unknown> = { wand: faWandMagicSparkles, bolt: faBolt, nodes: faCircleNodes, diagram: faDiagramProject, code: faCode };

const AI_TITLE = { ai_languageModel: 'Language Models', ai_memory: 'Memory', ai_tool: 'Tools' } as const;
const title = computed(() => {
  if (wf.creator.ai) return AI_TITLE[wf.creator.ai.kind];
  if (view.value) return view.value.title;
  return triggerMode.value ? 'What triggers this workflow?' : 'What happens next?';
});
const subtitle = computed(() => (view.value ? view.value.subtitle ?? '' : triggerMode.value ? 'A trigger is a step that starts your workflow' : ''));

const catEntry = (id: string): Entry => ({ key: `cat-${id}`, title: CATEGORY[id].title, description: CATEGORY[id].description, icon: CATEGORY[id].icon, color: 'var(--text-color)', arrow: true, open: { id, title: CATEGORY[id].title } });

function appActions(t: NodeTypeDescription, q = ''): Entry[] {
  return (t.actions ?? []).filter((a) => !q || a.name.toLowerCase().includes(q) || a.description.toLowerCase().includes(q)).map((a) => ({ key: `${t.type}:${a.name}`, title: a.name, description: a.description, icon: t.icon, color: t.color, node: a.nodeType ? byType(a.nodeType) : t, action: a }));
}

function score(t: NodeTypeDescription, q: string) {
  const name = t.displayName.toLowerCase();
  if (name.startsWith(q)) return 3;
  if (name.includes(q) || t.defaultName.toLowerCase().includes(q)) return 2;
  if ((t.aliases ?? []).some((a) => a.includes(q)) || t.description.toLowerCase().includes(q)) return 1;
  return 0;
}

const entries = computed<Entry[]>(() => {
  const q = query.value.trim().toLowerCase();
  if (wf.creator.ai) { // alt düğüm seçimi: düz liste
    const pool = NODE_TYPES.filter((t) => t.aiOutput === wf.creator.ai!.kind);
    return (q ? pool.filter((t) => score(t, q)) : pool).map((t) => nodeEntry(t));
  }
  if (view.value?.node) return appActions(view.value.node, q); // uygulama içi eylemler
  if (q) { // arama: tüm düğümler (tetikleyici modunda yalnız tetikleyiciler)
    const pool = NODE_TYPES.filter((t) => !t.aiOutput && (triggerMode.value ? t.group === 'trigger' : t.group !== 'trigger'));
    return pool.map((t) => ({ t, s: score(t, q) })).filter((x) => x.s).sort((a, b) => b.s - a.s).map((x) => nodeEntry(x.t));
  }
  if (view.value) { // kategori içi
    const id = view.value.id;
    if (id === 'other-triggers') return OTHER_TRIGGERS.map((t) => nodeEntry(byType(t)));
    if (id === 'app-events') return APP_TRIGGERS.map((t) => ({ ...nodeEntry(byType(t)), title: byType(t).displayName.replace(/ Trigger$/, '') }));
    const members = NODE_TYPES.filter((t) => !t.aiOutput && CATEGORY[id]?.members(t));
    return members.map((t) => nodeEntry(t));
  }
  if (triggerMode.value) {
    return [
      ...Object.keys(TRIGGER_TEXT).flatMap((t, i) => [nodeEntry(byType(t), TRIGGER_TEXT[t]), ...(i === 0 ? [APP_EVENT_ENTRY] : [])]), // n8n sırası: Trigger manually, On app event, On a schedule…
      { key: 'other-triggers', title: 'Other ways…', description: 'Runs the flow on workflow errors, file changes, etc.', icon: 'bolt', color: 'var(--text-color)', arrow: true, open: { id: 'other-triggers', title: 'Other ways…' } },
    ];
  }
  return ['ai', 'app', 'transform', 'flow', 'core', 'trigger'].map(catEntry);
});

const iconOf = (e: Entry) => (e.node ? iconFor(e.icon) : (CAT_ICON[e.icon] ?? faWrench) as never);

watch(() => wf.creator.open, async (open) => {
  if (!open) return;
  query.value = ''; index.value = 0; stack.value = [];
  await nextTick(); input.value?.focus();
});
watch([query, stack], () => { index.value = 0; }, { deep: true });

function choose(e: Entry) {
  if (e.open) { stack.value.push(e.open); query.value = ''; return; }
  if (e.action && e.node) { void (e.action.nodeType ? wf.addNode(e.node) : wf.addNode(e.node, { name: e.action.name, parameters: e.action.parameters })); return; }
  if (e.node?.actions?.length && !wf.creator.ai) { stack.value.push({ id: e.node.type, title: e.node.displayName, subtitle: 'Actions', node: e.node }); query.value = ''; return; }
  if (e.node) void wf.addNode(e.node);
}
function back() { stack.value.pop(); query.value = ''; void nextTick(() => input.value?.focus()); }

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') { e.stopPropagation(); wf.closeCreator(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); index.value = Math.min(index.value + 1, entries.value.length - 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); index.value = Math.max(index.value - 1, 0); }
  else if (e.key === 'ArrowLeft' && !query.value && stack.value.length) { e.preventDefault(); back(); }
  else if (e.key === 'Enter') { const en = entries.value[index.value]; if (en) choose(en); }
}

/** Eylem listesinde grup başlıkları (ör. "Message actions"). */
const sections = computed(() => {
  const out: Array<{ name: string; items: Array<{ e: Entry; i: number }> }> = [];
  entries.value.forEach((e, i) => {
    const name = e.action?.section ?? '';
    let sec = out.find((x) => x.name === name);
    if (!sec) out.push((sec = { name, items: [] }));
    sec.items.push({ e, i });
  });
  return out;
});
</script>

<template>
  <Transition name="slide">
    <aside v-if="wf.creator.open" class="creator" data-test-id="node-creator" @keydown="onKey">
      <header class="head">
        <button v-if="stack.length" class="x back" aria-label="Back" data-test-id="node-creator-back" @click="back"><FontAwesomeIcon :icon="faChevronLeft" /></button>
        <div class="titles">
          <h2 class="title" data-test-id="node-creator-title">
            <FontAwesomeIcon v-if="view?.node" :icon="iconFor(view.node.icon)" class="appico" :style="{ color: view.node.color }" />{{ title }}
          </h2>
          <p v-if="subtitle" class="sub">{{ subtitle }}</p>
        </div>
        <button class="x" aria-label="Close" data-test-id="node-creator-close" @click="wf.closeCreator()"><FontAwesomeIcon :icon="faXmark" /></button>
      </header>
      <label class="search"><FontAwesomeIcon :icon="faMagnifyingGlass" /><input ref="input" v-model="query" placeholder="Search nodes..." data-test-id="node-creator-search-bar" /></label>
      <div class="list" data-test-id="node-creator-list">
        <template v-if="entries.length">
          <section v-for="s in sections" :key="s.name">
            <h3 v-if="s.name" class="section">{{ s.name }}</h3>
            <button v-for="{ e, i } in s.items" :key="e.key" class="item" :class="{ on: i === index }" data-test-id="node-creator-item" :data-node-type="e.node?.type" :data-entry="e.key" @mouseenter="index = i" @click="choose(e)">
              <FontAwesomeIcon :icon="iconOf(e)" class="ico" :style="{ color: e.color }" />
              <span class="text"><span class="n">{{ e.title }}</span><span class="d">{{ e.description }}</span></span>
              <FontAwesomeIcon v-if="e.arrow" :icon="faArrowRight" class="go" />
            </button>
          </section>
        </template>
        <p v-else class="none">No nodes found</p>
      </div>
    </aside>
  </Transition>
</template>

<style scoped>
.creator { position: absolute; z-index: 20; top: 0; right: 0; bottom: 0; width: min(420px, 100%); display: flex; flex-direction: column; background: var(--color--background--light-3); border-left: var(--border); box-shadow: var(--shadow--xl); }
.head { display: flex; justify-content: space-between; padding: var(--spacing--md) var(--spacing--md) var(--spacing--xs); }
.title { font-size: var(--font-size--lg); font-weight: var(--font-weight--medium); line-height: 1.25; }
.titles { flex: 1; min-width: 0; }
.back { margin-right: var(--spacing--2xs); }
.appico { margin-right: var(--spacing--2xs); }
.go { margin-left: auto; align-self: center; color: var(--text-color--subtle); font-size: var(--font-size--sm); }
.sub { margin-top: var(--spacing--3xs); font-size: var(--font-size--sm); color: var(--text-color--subtle); }
.x { width: 28px; height: 28px; border-radius: var(--radius--2xs); color: var(--text-color--subtle); }
.x:hover { background: var(--background--hover); }
.search { display: flex; align-items: center; gap: var(--spacing--2xs); height: 40px; margin: var(--spacing--xs) var(--spacing--md); padding: 0 var(--spacing--xs); border: 1px solid var(--border-color--strong); border-radius: var(--radius--xs); color: var(--text-color--subtler); transition: border-color var(--duration--snappy), box-shadow var(--duration--snappy); }
.search:focus-within { border-color: var(--color--pink-500); box-shadow: 0 0 0 3px color-mix(in oklch, var(--color--pink-500) 25%, transparent); color: var(--text-color--subtle); }
.search input { flex: 1; background: transparent; border: 0; outline: none; font-size: var(--font-size--sm); color: var(--text-color); }
.list { flex: 1; overflow-y: auto; padding: var(--spacing--2xs) var(--spacing--xs) var(--spacing--md); }
.section { margin: var(--spacing--sm) var(--spacing--xs) var(--spacing--2xs); font-size: var(--font-size--2xs); font-weight: var(--font-weight--medium); color: var(--text-color--subtler); text-transform: uppercase; letter-spacing: 0.04em; }
.item { display: flex; align-items: flex-start; gap: var(--spacing--xs); width: 100%; padding: var(--spacing--xs); border-radius: var(--radius--xs); text-align: left; border-left: 2px solid transparent; transition: background-color var(--duration--snappy); }
.item.on { background: var(--background--hover); border-left-color: var(--text-color); }
.ico { width: 22px; font-size: 20px; margin-top: 2px; }
.text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.n { font-size: var(--font-size--sm); font-weight: var(--font-weight--medium); }
.d { font-size: var(--font-size--xs); color: var(--text-color--subtle); line-height: 1.35; }
.none { padding: var(--spacing--xl); text-align: center; color: var(--text-color--subtler); font-size: var(--font-size--sm); }
.slide-enter-active, .slide-leave-active { transition: transform var(--duration--snappy) var(--easing--ease-out-quart), opacity var(--duration--snappy); }
.slide-enter-from, .slide-leave-to { transform: translateX(24px); opacity: 0; }
</style>
