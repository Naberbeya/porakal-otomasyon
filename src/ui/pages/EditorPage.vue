<script setup lang="ts">
import ChatPanel from '../components/canvas/ChatPanel.vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { VueFlow, useVueFlow, MarkerType, type Node, type Edge, type Connection } from '@vue-flow/core';
import { Background } from '@vue-flow/background';
import { MiniMap } from '@vue-flow/minimap';
import '@vue-flow/core/dist/style.css';
import {
  faPlus, faWandMagicSparkles, faEllipsis, faChevronDown, faDiagramProject, faMagnifyingGlass, faNoteSticky,
  faExpand, faTableColumns, faMagnifyingGlassPlus, faMagnifyingGlassMinus, faBroom, faCircleCheck, faCircleXmark, faCircleInfo, faFlask, faStop, faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import CanvasNode from '../components/canvas/CanvasNode.vue';
import StickyNode from '../components/canvas/StickyNode.vue';
import NodeCreator from '../components/canvas/NodeCreator.vue';
import LogsPanel from '../components/canvas/LogsPanel.vue';
import NodeView from '../components/ndv/NodeView.vue';
import WorkflowSettings from '../components/WorkflowSettings.vue';
import { STICKY_TYPE } from '../../nodes/registry';
import { toExport } from '../../shared/workflow-ops';
import type { ExecutionListItem } from '../../shared/types';
import { useAppStore } from '../stores/app';
import { useWorkflowStore } from '../stores/workflow';

const props = defineProps<{ workflowId?: string }>();
const app = useAppStore();
const wf = useWorkflowStore();
const route = useRoute();
const router = useRouter();
const { fitView, zoomIn, zoomOut, getSelectedNodes, project, vueFlowRef, viewport } = useVueFlow();

const menuOpen = ref(false);
const pubMenu = ref(false);
const settingsOpen = ref(false);
// Yayınlı ve kayıtlı değişiklik yoksa "Published"; yayınlıyken değişiklik varsa yeniden "Publish"
const isCurrent = computed(() => wf.published && !wf.hasUnpublishedChanges);
const notice = ref('');
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
const tell = (m: string) => { notice.value = m; clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { notice.value = ''; }, 3200); };

async function open() {
  const ok = await wf.load(props.workflowId ?? null);
  if (!ok) { await router.replace('/home/workflows'); return; }
  if (wf.doc.nodes.length) setTimeout(() => fitView({ padding: 0.3, maxZoom: 1 }), 50);
  // Genel bakıştaki Executions listesinden gelindiyse ilgili kaydı salt-okunur aç
  const wanted = Number(route.query.execution);
  if (wanted && wf.id) { await setView('executions'); const hit = execs.value.find((x) => x.id === wanted); if (hit) await openExec(hit); }
}
onMounted(() => { void open(); window.addEventListener('keydown', onKey); });
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); void wf.flush(); });
watch(() => props.workflowId, () => { void open(); });
// İlk düğüm eklenince iş akışı oluşur; adres /workflow/new → /workflow/<id> olur (n8n davranışı).
watch(() => wf.id, (id) => { if (id && route.path !== `/workflow/${id}`) void router.replace(`/workflow/${id}`); });

// Yeni düğüm görünür alanın dışına düşerse tuval ona göre kaydırılır (n8n davranışı); sağdaki araç şeridi ve alttaki düğmeler hesaba katılır.
watch(() => wf.doc.nodes.length, (now, before) => {
  if (!wf.loaded || now <= before || now < 2) return;
  const added = wf.doc.nodes[wf.doc.nodes.length - 1];
  const rect = vueFlowRef.value?.getBoundingClientRect();
  if (!rect) return;
  const z = viewport.value.zoom;
  const x = added.position[0] * z + viewport.value.x; const y = added.position[1] * z + viewport.value.y;
  const outside = x < 40 || y < 80 || x + 96 * z > rect.width - 100 || y + 140 * z > rect.height - 110;
  if (outside) setTimeout(() => fitView({ padding: 0.3, maxZoom: 1, duration: 250 }), 30);
});

// --- Vue Flow verisi, tek kaynak: store.doc ---
const nodes = computed<Node[]>(() => wf.doc.nodes.map((n) => {
  const isSticky = n.type === STICKY_TYPE;
  return {
    id: n.id,
    type: isSticky ? 'sticky' : 'n8n',
    position: { x: n.position[0], y: n.position[1] },
    selected: wf.selected.includes(n.name),
    zIndex: isSticky ? -1 : 0,
    data: isSticky
      ? { name: n.name, content: String(n.parameters.content ?? ''), width: Number(n.parameters.width ?? 240), height: Number(n.parameters.height ?? 160), color: n.parameters.color as number | undefined }
      : { name: n.name, type: n.type, disabled: n.disabled },
  };
}));
const edges = computed<Edge[]>(() => {
  const byName = new Map(wf.doc.nodes.map((n) => [n.name, n.id]));
  const out: Edge[] = [];
  for (const [from, types] of Object.entries(wf.doc.connections)) {
    for (const [kind, groups] of Object.entries(types)) {
      if (kind === 'main') continue;
      (groups ?? []).forEach((group) => (group ?? []).forEach((t) => {
        const s = byName.get(from); const d = byName.get(t.node);
        if (s && d) out.push({ id: `${from}|${kind}|${t.node}`, source: s, target: d, sourceHandle: `outputs/${kind}/0`, targetHandle: `inputs/${kind}/${t.index}`, class: 'ai', data: { from, to: t.node, oi: 0, ii: t.index, kind } });
      }));
    }
    (types.main ?? []).forEach((group, oi) => (group ?? []).forEach((t) => {
      const s = byName.get(from); const d = byName.get(t.node);
      if (!s || !d) return;
      const n = wf.edgeItems(from, oi);
      out.push({ id: `${from}|${oi}|${t.node}|${t.index}`, source: s, target: d, sourceHandle: `outputs/main/${oi}`, targetHandle: `inputs/main/${t.index}`, markerEnd: MarkerType.ArrowClosed, class: n !== null ? 'ran' : '', label: n !== null ? `${n} ${n === 1 ? 'item' : 'items'}` : undefined, data: { from, to: t.node, oi, ii: t.index } });
    }));
  }
  return out;
});
const nameOf = (id: string) => wf.doc.nodes.find((n) => n.id === id)?.name;
const idx = (h: string | null | undefined) => Number((h ?? '').split('/').pop() ?? 0) || 0;

function onConnect(c: Connection) {
  const a = nameOf(c.source); const b = nameOf(c.target);
  const kind = (c.sourceHandle ?? '').split('/')[1] ?? 'main';
  if (a && b) void wf.connectNodes(a, b, idx(c.sourceHandle), idx(c.targetHandle), kind as 'main');
}
function onDragStop(e: { nodes: Array<{ id: string; position: { x: number; y: number } }> }) {
  const moves = e.nodes.flatMap((n) => { const name = nameOf(n.id); return name ? [{ name, position: [n.position.x, n.position.y] as [number, number] }] : []; });
  if (moves.length) void wf.moveNodes(moves);
}
const selectedEdge = ref<Edge | null>(null);
watch(getSelectedNodes, (sel) => { wf.selected = sel.map((n) => nameOf(n.id)).filter((n): n is string => !!n); });
function paneClick() { pubMenu.value = false; wf.closeCreator(); selectedEdge.value = null; menuOpen.value = false; }

// --- Executions görünümü: sol listede geçmiş çalıştırmalar, tıklayınca salt-okunur anlık görüntü ---
const view = ref<'editor' | 'executions'>('editor');
const execs = ref<ExecutionListItem[]>([]);
async function loadExecs() { execs.value = wf.id ? await window.n8n.executions.list({ workflowId: wf.id, limit: 200 }) : []; }
async function setView(v: 'editor' | 'executions') {
  if (v === view.value) return;
  view.value = v;
  if (v === 'executions') await loadExecs(); else wf.leaveExecution();
  setTimeout(() => fitView({ padding: 0.3, maxZoom: 1 }), 30);
}
async function openExec(e: ExecutionListItem) { if (await wf.viewExecution(e.id)) setTimeout(() => fitView({ padding: 0.3, maxZoom: 1 }), 30); }
async function copyToEditor() { await wf.copyViewedToEditor(); view.value = 'editor'; }
async function deleteExec(e: ExecutionListItem) {
  await window.n8n.executions.remove([e.id]);
  if (wf.viewing?.id === e.id) wf.leaveExecution();
  await loadExecs();
}
watch(() => wf.running, (r) => { if (!r && view.value === 'executions') void loadExecs(); });
watch(() => wf.id, () => { view.value = 'editor'; });
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const dur = (ms: number | null) => (ms === null ? '' : ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);
const STATUS_LABEL: Record<string, string> = { success: 'Success', error: 'Error', running: 'Running', canceled: 'Canceled', waiting: 'Waiting' };

// --- Klavye (n8n kısayolları) ---
function onKey(e: KeyboardEvent) {
  const el = e.target as HTMLElement;
  if (wf.ndvNode) return;
  if (wf.readOnly && !['1', '+', '=', '-', 'enter', 'escape'].includes(e.key.toLowerCase())) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable) return;
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key.toLowerCase();
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? wf.redo() : wf.undo(); }
  else if (mod && k === 'y') { e.preventDefault(); wf.redo(); }
  else if (mod && k === 'c') { wf.copy(); }
  else if (mod && k === 'x') { e.preventDefault(); void wf.cut(); }
  else if (mod && k === 'v') { e.preventDefault(); void pasteAtCenter(); }
  else if (mod && k === 'd') { e.preventDefault(); void wf.duplicate(); }
  else if (mod && k === 'a') { e.preventDefault(); wf.selectAll(); }
  else if (!mod && (k === 'backspace' || k === 'delete')) {
    if (selectedEdge.value) { const d = selectedEdge.value.data; void wf.disconnectNodes(d.from, d.to, d.oi, d.ii, d.kind); selectedEdge.value = null; }
    else void wf.deleteSelected();
  }
  else if (!mod && k === 'tab') { e.preventDefault(); wf.openCreator(wf.selected.length === 1 ? wf.selected[0] : undefined); }
  else if (!mod && e.shiftKey && k === 's') { void wf.addSticky(); }
  else if (!mod && k === 'd' && wf.selected.length) { void wf.toggleDisabled([...wf.selected]); }
  else if (!mod && k === '1') { void fitView({ padding: 0.3, maxZoom: 1 }); }
  else if (!mod && (k === '+' || k === '=')) { void zoomIn(); }
  else if (!mod && k === '-') { void zoomOut(); }
  else if (mod && k === 'enter') { e.preventDefault(); void wf.execute(); }
  else if (!mod && k === 'enter' && wf.selected.length === 1 && !wf.ndvNode) { e.preventDefault(); wf.openNdv(wf.selected[0]); }
  else if (k === 'escape') { wf.closeCreator(); menuOpen.value = false; }
}
async function pasteAtCenter() {
  const rect = vueFlowRef.value?.getBoundingClientRect();
  const at = rect ? project({ x: rect.width / 2 - 48, y: rect.height / 2 - 48 }) : undefined;
  const ok = await wf.paste(wf.isEmpty && at ? [at.x, at.y] : undefined);
  if (!ok) tell('Clipboard does not contain a workflow');
}

// --- Menü: indir / içe aktar / arşivle ---
async function download() {
  menuOpen.value = false;
  const text = JSON.stringify(toExport(wf.doc), null, 2);
  const file = await window.n8n.files.saveJson(`${wf.doc.name}.json`, text);
  if (file) tell('Workflow downloaded');
}
async function importFile() {
  menuOpen.value = false;
  const f = await window.n8n.files.openJson();
  if (!f) return;
  const ok = await wf.importJson(f.text);
  tell(ok ? 'Workflow imported' : 'This file is not a valid workflow');
  if (ok) setTimeout(() => fitView({ padding: 0.3, maxZoom: 1 }), 50);
}
async function archive() {
  menuOpen.value = false;
  if (!wf.id) { await router.push('/home/workflows'); return; }
  await wf.flush();
  await window.n8n.workflows.update(wf.id, { isArchived: true });
  await app.refresh();
  await router.push('/home/workflows');
}
const hasTrigger = computed(() => wf.doc.nodes.some((n) => wf.isTrigger(n.type)));
const logsOpen = ref(false);
const hasRun = computed(() => Object.keys(wf.runData).length > 0);
const nameModel = computed({ get: () => wf.doc.name, set: (v: string) => { void wf.setName(v); } });
</script>

<template>
  <div v-if="wf.loaded" class="editor" data-test-id="editor-page">
    <header class="bar">
      <div class="crumbs" data-test-id="canvas-breadcrumbs">
        <button class="proj" aria-label="Personal" @click="router.push('/home/workflows')"><FontAwesomeIcon :icon="faDiagramProject" /></button>
        <span class="slash">/</span>
        <input v-model="nameModel" class="name" data-test-id="workflow-name-input" aria-label="Workflow name" @keydown.enter="($event.target as HTMLInputElement).blur()" />
        <div class="menu-wrap">
          <button class="btn btn-ghost btn-icon" aria-label="More actions" data-test-id="workflow-menu" @click="menuOpen = !menuOpen"><FontAwesomeIcon :icon="faEllipsis" /></button>
          <ul v-if="menuOpen" class="menu" role="menu" data-test-id="workflow-menu-items">
            <li><button class="mi" role="menuitem" data-test-id="workflow-menu-download" @click="download">Download</button></li>
            <li><button class="mi" role="menuitem" data-test-id="workflow-menu-import" @click="importFile">Import from File…</button></li>
            <li><button class="mi" role="menuitem" data-test-id="workflow-menu-settings" :disabled="!wf.id" @click="menuOpen = false; settingsOpen = true">Settings</button></li>
            <li><button class="mi" role="menuitem" data-test-id="workflow-menu-archive" @click="archive">Archive</button></li>
          </ul>
        </div>
      </div>
      <div class="seg" role="tablist">
        <button class="seg-item" :class="{ on: view === 'editor' }" role="tab" :aria-selected="view === 'editor'" data-test-id="radio-button-workflow" @click="setView('editor')">Editor</button>
        <button class="seg-item" :class="{ on: view === 'executions' }" role="tab" :aria-selected="view === 'executions'" :disabled="!wf.loaded || !wf.id" data-test-id="radio-button-executions" @click="setView('executions')">Executions</button>
        <button class="seg-item" data-test-id="radio-button-evaluation" disabled title="Not available in this build">Evaluations</button>
      </div>
      <div class="publish">
        <button class="btn pub" :class="isCurrent ? 'btn-outline' : 'btn-brand'" :disabled="!wf.id || wf.readOnly || isCurrent" data-test-id="workflow-open-publish-modal-button" @click="wf.publish()"><span v-if="isCurrent" class="pdot" /> {{ isCurrent ? 'Published' : 'Publish' }}</button>
        <div class="menu-wrap">
          <button class="btn btn-outline caret" aria-label="Version menu" :disabled="!wf.id || wf.readOnly" data-test-id="publish-menu" @click="pubMenu = !pubMenu"><FontAwesomeIcon :icon="faChevronDown" /></button>
          <ul v-if="pubMenu" class="menu right" role="menu" data-test-id="publish-menu-items">
            <li><button class="mi" role="menuitem" :disabled="!wf.published" data-test-id="workflow-unpublish" @click="pubMenu = false; wf.unpublish()">Unpublish</button></li>
          </ul>
        </div>
      </div>
    </header>

    <div class="canvas" :class="{ ro: wf.readOnly }" :style="{ '--logs-h': '300px', '--logs-lift': logsOpen ? '300px' : '32px' }" data-test-id="canvas-wrapper">
      <aside v-if="view === 'executions'" class="exec-panel" data-test-id="executions-sidebar" aria-label="Executions">
        <h2 class="ep-title">Executions</h2>
        <p v-if="!execs.length" class="ep-empty" data-test-id="executions-empty">No executions yet. Run the workflow and they will be listed here.</p>
        <ul v-else class="ep-list">
          <li v-for="e in execs" :key="e.id">
            <button class="ep-item" :class="{ on: wf.viewing?.id === e.id }" :data-test-id="`execution-item-${e.id}`" @click="openExec(e)">
              <span class="dot" :class="e.status" />
              <span class="ep-main"><span class="ep-when">{{ when(e.startedAt) }}</span><span class="ep-sub">{{ STATUS_LABEL[e.status] ?? e.status }}<template v-if="dur(e.durationMs)"> in {{ dur(e.durationMs) }}</template> · #{{ e.id }}</span></span>
            </button>
            <button class="icon-x ep-del" :aria-label="`Delete execution ${e.id}`" @click="deleteExec(e)"><FontAwesomeIcon :icon="faXmark" /></button>
          </li>
        </ul>
      </aside>
      <div v-if="wf.viewing" class="ro-banner" data-test-id="execution-banner">
        <span>Execution #{{ wf.viewing.id }} · {{ STATUS_LABEL[wf.viewing.status] ?? wf.viewing.status }} · {{ when(wf.viewing.startedAt) }} <em>(read-only)</em></span>
        <button class="btn btn-outline" data-test-id="execution-copy-to-editor" @click="copyToEditor">Copy to editor</button>
      </div>
      <VueFlow
        :nodes="nodes" :edges="edges" :min-zoom="0.2" :max-zoom="4" :default-viewport="{ x: 160, y: 200, zoom: 1 }"
        :delete-key-code="null" :nodes-draggable="!wf.readOnly" :nodes-connectable="!wf.readOnly" :selection-key-code="true" :multi-selection-key-code="['Meta', 'Control', 'Shift']" :pan-on-drag="[1, 2]" :pan-on-scroll="true"
        :zoom-on-scroll="false" :zoom-on-pinch="true" :connection-radius="30" :only-render-visible-elements="false"
        data-test-id="canvas" @connect="onConnect" @node-drag-stop="onDragStop" @pane-click="paneClick" @edge-click="({ edge }) => (selectedEdge = edge)"
      >
        <template #node-n8n="p"><CanvasNode v-bind="p" /></template>
        <template #node-sticky="p"><StickyNode v-bind="p" /></template>
        <Background :gap="16" :size="1.2" pattern-color="var(--canvas--dot--color)" data-test-id="canvas-background" />
        <MiniMap v-if="!wf.isEmpty" pannable zoomable class="minimap" data-test-id="canvas-minimap" />
      </VueFlow>

      <ChatPanel />

      <div v-if="wf.isEmpty && !wf.readOnly" class="choice" data-test-id="canvas-choice-prompt">
        <div class="opt"><button class="square" data-test-id="canvas-add-first-step-button" @click="wf.openCreator()"><FontAwesomeIcon :icon="faPlus" /></button><span>Add first step…</span></div>
        <span class="or">or</span>
        <div class="opt"><button class="square" title="Build with AI" data-test-id="canvas-instance-ai-build-with-ai-button" @click="router.push('/assistant')"><FontAwesomeIcon :icon="faWandMagicSparkles" /></button><span>Build with AI</span></div>
      </div>

      <div class="controls" data-test-id="canvas-controls">
        <button class="ctl" aria-label="Zoom to Fit" title="Zoom to Fit (1)" data-test-id="zoom-to-fit" @click="fitView({ padding: 0.3, maxZoom: 1 })"><FontAwesomeIcon :icon="faExpand" /></button>
        <button class="ctl" aria-label="Zoom In" title="Zoom In (+)" data-test-id="zoom-in-button" @click="zoomIn()"><FontAwesomeIcon :icon="faMagnifyingGlassPlus" /></button>
        <button class="ctl" aria-label="Zoom Out" title="Zoom Out (-)" data-test-id="zoom-out-button" @click="zoomOut()"><FontAwesomeIcon :icon="faMagnifyingGlassMinus" /></button>
        <button class="ctl" aria-label="Tidy Up" title="Tidy Up" data-test-id="tidy-up-button" :disabled="wf.isEmpty || wf.readOnly" @click="wf.tidy()"><FontAwesomeIcon :icon="faBroom" /></button>
      </div>
      <div v-if="!wf.readOnly" class="tools">
        <button class="tool" aria-label="Open nodes panel" title="Open nodes panel (Tab)" data-test-id="node-creator-plus-button" @click="wf.openCreator()"><FontAwesomeIcon :icon="faPlus" /></button>
        <button class="tool" aria-label="Command bar" data-test-id="command-bar-button" @click="app.paletteOpen = true"><FontAwesomeIcon :icon="faMagnifyingGlass" /></button>
        <button class="tool" aria-label="Add sticky note" title="Add sticky note (Shift+S)" data-test-id="add-sticky-button" @click="wf.addSticky()"><FontAwesomeIcon :icon="faNoteSticky" /></button>
        <button class="tool" :class="{ on: logsOpen }" aria-label="Toggle logs" title="Toggle logs" data-test-id="toggle-logs-button" @click="logsOpen = !logsOpen"><FontAwesomeIcon :icon="faTableColumns" /></button>
        <button class="tool" aria-label="Build with AI" title="Build with AI" data-test-id="build-with-ai-button" @click="router.push('/assistant')"><FontAwesomeIcon :icon="faWandMagicSparkles" /></button>
      </div>
      <NodeCreator />
      <button v-if="hasTrigger && !wf.running && !wf.readOnly" class="run-pill" data-test-id="execute-workflow-button" :disabled="wf.isEmpty" @click="wf.execute()"><FontAwesomeIcon :icon="faFlask" /> Execute workflow</button>
      <button v-if="wf.running" class="run-pill stop" data-test-id="stop-execution-button" @click="wf.stop()"><FontAwesomeIcon :icon="faStop" /> {{ wf.listening ? 'Stop listening' : 'Stop execution' }}</button>
      <LogsPanel v-model:open="logsOpen">
        <button v-if="hasRun && !wf.readOnly" class="clear" data-test-id="clear-execution-button" @click="wf.clearRun()"><FontAwesomeIcon :icon="faXmark" /> Clear execution</button>
      </LogsPanel>
      <NodeView />
      <WorkflowSettings v-if="settingsOpen" @close="settingsOpen = false" />
      <Transition name="toast">
        <div v-if="wf.toast || notice" class="toast" :class="wf.toast?.kind" role="status" data-test-id="editor-toast">
          <FontAwesomeIcon v-if="wf.toast" :icon="wf.toast.kind === 'success' ? faCircleCheck : wf.toast.kind === 'error' ? faCircleXmark : faCircleInfo" class="ti" />
          {{ wf.toast?.text ?? notice }}
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.editor { display: flex; flex-direction: column; height: 100%; }
.bar { position: relative; flex: none; display: flex; align-items: center; justify-content: space-between; height: 56px; padding: 0 var(--spacing--sm); background: var(--color--background--light-3); }
.crumbs { display: flex; align-items: center; gap: var(--spacing--2xs); min-width: 0; flex: 1; }
.proj { width: 28px; height: 28px; border-radius: var(--radius--2xs); color: var(--text-color--subtle); }
.proj:hover { background: var(--background--hover); }
.slash { color: var(--text-color--subtler); }
.name { width: 200px; height: 30px; padding: 0 var(--spacing--2xs); background: transparent; border: 1px solid transparent; border-radius: var(--radius--2xs); outline: none; font-size: var(--font-size--md); font-weight: var(--font-weight--medium); }
.name:hover { border-color: var(--border-color); }
.name:focus { border-color: var(--color--pink-400); }
.menu-wrap { position: relative; }
.menu { position: absolute; z-index: 30; top: 36px; left: 0; min-width: 190px; list-style: none; margin: 0; padding: var(--spacing--4xs); background: var(--menu--color--background); border: 1px solid var(--border-color--strong); border-radius: var(--radius--xs); box-shadow: var(--shadow--md); }
.mi { display: flex; align-items: center; width: 100%; height: 30px; padding: 0 var(--spacing--xs); border-radius: var(--radius--3xs); font-size: var(--font-size--sm); text-align: left; }
.mi:hover { background: var(--menu--color--background--hover); }
.seg { position: absolute; left: 50%; top: 64px; transform: translateX(-50%); z-index: 3; display: flex; padding: 3px; gap: 2px; background: var(--background--surface); border: var(--border); border-radius: var(--radius--xs); box-shadow: var(--shadow--sm); }
.seg-item { height: 28px; padding: 0 var(--spacing--xs); border-radius: var(--radius--3xs); font-size: var(--font-size--xs); font-weight: var(--font-weight--medium); color: var(--text-color--subtle); }
.seg-item.on { background: var(--color--background--light-2); color: var(--text-color); }
.seg-item:disabled { opacity: 0.5; }
.publish { display: inline-flex; flex: 1; justify-content: flex-end; }
.pub { border-radius: var(--radius--full) 0 0 var(--radius--full); }
.caret { width: 32px; padding: 0; border-radius: 0 var(--radius--full) var(--radius--full) 0; border-left: 0; }
.canvas { position: relative; flex: 1; background: var(--canvas--color--background); overflow: hidden; border-top: var(--border); }
.choice { position: absolute; inset: 0; z-index: 2; display: flex; align-items: center; justify-content: center; gap: var(--spacing--lg); pointer-events: none; }
.opt { display: flex; flex-direction: column; align-items: center; gap: var(--spacing--xs); font-size: var(--font-size--sm); pointer-events: all; }
.square { width: 100px; height: 100px; display: inline-flex; align-items: center; justify-content: center; border: 2px dashed var(--border-color--stronger); border-radius: var(--radius--md); font-size: 32px; color: var(--text-color--subtle); transition: border-color var(--duration--snappy), color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.square:hover:not(:disabled) { border-color: var(--color--pink-500); color: var(--color--pink-500); transform: scale(1.03); }
.square:active:not(:disabled) { transform: scale(0.97); }
.square:disabled { opacity: 0.6; }
.or { font-size: var(--font-size--sm); color: var(--text-color--subtle); }
.controls { position: absolute; z-index: 5; left: var(--spacing--sm); bottom: calc(var(--logs-lift, 32px) + 12px); display: flex; gap: 2px; padding: 4px; background: var(--background--surface); border: var(--border); border-radius: var(--radius--full); box-shadow: var(--shadow--sm); }
.ctl { width: 34px; height: 34px; border-radius: var(--radius--full); transition: background-color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.ctl:hover:not(:disabled) { background: var(--background--hover); }
.ctl:active:not(:disabled) { transform: scale(0.92); }
.ctl:disabled { opacity: 0.45; }
.tools { position: absolute; z-index: 5; right: var(--spacing--sm); top: var(--spacing--sm); display: flex; flex-direction: column; gap: 2px; padding: 4px; background: var(--background--surface); border: var(--border); border-radius: var(--radius--lg); box-shadow: var(--shadow--sm); }
.tool { width: 36px; height: 36px; border-radius: var(--radius--full); transition: background-color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.tool.on { background: var(--background--hover); }
.tool:hover:not(:disabled) { background: var(--background--hover); }
.tool:active:not(:disabled) { transform: scale(0.92); }
.run-pill { position: absolute; z-index: 5; right: var(--spacing--sm); bottom: calc(var(--logs-lift, 32px) + 12px); display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 20px; border-radius: 9999px; background: var(--background--surface); border: 1px solid var(--border-color--strong); font-size: var(--font-size--md); font-weight: var(--font-weight--medium); box-shadow: var(--shadow--sm); transition: background-color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.run-pill:hover:not(:disabled) { background: var(--background--hover); }
.run-pill:active:not(:disabled) { transform: scale(0.96); }
.run-pill:disabled { opacity: 0.5; }
.run-pill.stop { color: var(--color--red-500, #e5484d); border-color: var(--color--red-500, #e5484d); }
.clear { position: absolute; z-index: 1; right: var(--spacing--sm); top: 4px; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: 9999px; border: 1px solid var(--border-color--strong); font-size: var(--font-size--xs); font-weight: var(--font-weight--medium); }
.clear:hover { background: var(--background--hover); }
.minimap { bottom: calc(var(--logs-lift, 32px) + 64px) !important; right: 12px !important; background: var(--background--surface); border: var(--border); border-radius: var(--radius--xs); }
.toast { display: inline-flex; align-items: center; gap: 10px; position: absolute; z-index: 60; left: 50%; bottom: calc(var(--logs-lift, 32px) + 20px); transform: translateX(-50%); padding: var(--spacing--xs) var(--spacing--md); background: var(--background--surface); border: 1px solid var(--border-color--strong); border-radius: var(--radius--xs); box-shadow: var(--shadow--md); font-size: var(--font-size--sm); }
.toast .ti { font-size: 18px; }
.toast.success .ti { color: var(--color--green-500, #22a559); } .toast.error .ti { color: var(--color--red-500, #e5484d); }
.toast-enter-active, .toast-leave-active { transition: opacity var(--duration--snappy), transform var(--duration--snappy) var(--easing--ease-out-quart); }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translate(-50%, 8px); }

.exec-panel { position: absolute; left: 0; top: 0; bottom: 0; width: 280px; z-index: 5; display: flex; flex-direction: column; background: var(--color--background--light-3); border-right: var(--border); }
.ep-title { padding: var(--spacing--sm); font-size: var(--font-size--md); font-weight: var(--font-weight--medium); }
.ep-empty { padding: 0 var(--spacing--sm); font-size: var(--font-size--sm); color: var(--text-color--subtle); line-height: 1.45; }
.ep-list { list-style: none; margin: 0; padding: 0 var(--spacing--2xs); overflow: auto; flex: 1; }
.ep-list li { position: relative; }
.ep-item { width: 100%; display: flex; align-items: center; gap: var(--spacing--xs); padding: 8px var(--spacing--xs); border-radius: var(--radius--xs); text-align: left; transition: background-color var(--duration--snappy); }
.ep-item:hover { background: var(--background--hover); } .ep-item.on { background: var(--background--active); }
.ep-main { display: flex; flex-direction: column; min-width: 0; } .ep-when { font-size: var(--font-size--sm); font-weight: var(--font-weight--medium); } .ep-sub { font-size: var(--font-size--xs); color: var(--text-color--subtle); }
.dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--text-color--subtler); }
.dot.success { background: var(--color--green-500, #22a559); } .dot.error { background: var(--color--red-500, #e5484d); }
.ep-del { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); opacity: 0; transition: opacity var(--duration--snappy); }
.ep-list li:hover .ep-del { opacity: 1; }
.ro-banner { position: absolute; bottom: 44px; left: 50%; transform: translateX(-50%); z-index: 6; display: flex; align-items: center; gap: var(--spacing--sm); padding: 6px 6px 6px var(--spacing--sm); background: var(--background--surface); border: var(--border); border-radius: var(--radius--md); box-shadow: var(--shadow--sm); font-size: var(--font-size--sm); }
.ro-banner em { color: var(--text-color--subtler); font-style: normal; }
.canvas.ro :deep(.toolbar), .canvas.ro :deep(.plus) { display: none !important; }
.canvas:has(.exec-panel) .controls { left: 296px; }
.pdot { display: inline-block; width: 8px; height: 8px; margin-right: 4px; border-radius: 50%; background: var(--color--green-500, #22a559); }
.menu.right { left: auto; right: 0; }
.mi:disabled { opacity: 0.45; cursor: default; }
</style>

<style>
.vue-flow { background: transparent; }
.vue-flow__edge-path { stroke: var(--node--type-main--color); stroke-width: 2; }
.vue-flow__edge.ran .vue-flow__edge-path { stroke: var(--color--green-500, #22a559); }
.vue-flow__edge.ran .vue-flow__arrowhead polyline { stroke: var(--color--green-500, #22a559); fill: var(--color--green-500, #22a559); }
.vue-flow__edge-text { font-size: 11px; fill: var(--text-color--subtle); }
.vue-flow__edge-textbg { fill: var(--canvas--color--background); }
.vue-flow__edge.selected .vue-flow__edge-path, .vue-flow__edge:hover .vue-flow__edge-path { stroke: var(--color--pink-400); }
.vue-flow__arrowhead polyline { stroke: var(--node--type-main--color); fill: var(--node--type-main--color); }
.vue-flow__connection-path { stroke: var(--color--pink-400); stroke-width: 2; }
.vue-flow__selection { background: var(--color--white-alpha-100); border: 1px solid var(--canvas--color--selected); }
.vue-flow__node { cursor: grab; }
.vue-flow__node.dragging { cursor: grabbing; }
.vue-flow__handle { cursor: crosshair; }
.vue-flow__edge.ai .vue-flow__edge-path { stroke-dasharray: 5 4; stroke: var(--color--purple-400, #a78bfa); }
.vue-flow__node-n8n, .vue-flow__node-sticky { background: transparent; border: 0; padding: 0; box-shadow: none; }
/* küçük pencerede (ör. 856×553) mini harita düğümleri örter; n8n de bu boyutta göstermiyor */
@media (max-height: 640px), (max-width: 900px) { .minimap { display: none !important; } }
.vue-flow__minimap-mask { fill: var(--color--background--light-2); fill-opacity: 0.6; }
</style>
