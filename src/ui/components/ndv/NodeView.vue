<script setup lang="ts">
// NDV: düğüm ayrıntı görünümü — INPUT | Parameters/Settings | OUTPUT (SPEC §3).
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { faArrowUpRightFromSquare, faXmark, faMagnifyingGlass, faThumbtack, faCircleCheck, faTriangleExclamation, faFlask } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { credentialsFor, getNodeType, isTrigger, outputsFor } from '../../../nodes/registry';
import { credentialType } from '../../../credentials/types';
import type { CredentialListItem } from '../../../shared/types';
import CredentialModal from '../CredentialModal.vue';
import { PROPERTIES } from '../../../nodes/properties';
import { normalizePin } from '../../../shared/pin';
import type { Item } from '../../../engine/types';
import { iconFor } from '../canvas/nodeIcons';
import { useWorkflowStore } from '../../stores/workflow';
import DataView from './DataView.vue';
import CodeEditor from './CodeEditor.vue';
import ParameterList from './ParameterList.vue';

const wf = useWorkflowStore();
const name = computed(() => wf.ndvNode);
const node = computed(() => wf.doc.nodes.find((n) => n.name === name.value));
const type = computed(() => (node.value ? getNodeType(node.value.type) : undefined));
/** n8n belgelerindeki düğüm sayfası (n8n'deki başlık "Docs" bağlantısı); kendi düğümlerimizin (Payment Report…) belgesi yok. */
const OWN_NODES = ['paymentReport', 'subscriptionTracker', 'mediaLearning'];
const docsUrl = computed(() => {
  const t = type.value; if (!t || !node.value) return '';
  const id = t.type.replace('n8n-nodes-base.', ''); if (OWN_NODES.includes(id)) return '';
  const lower = id.toLowerCase(), root = 'https://docs.n8n.io/integrations/builtin';
  if (t.group === 'ai') return t.aiOutput ? `${root}/cluster-nodes/sub-nodes/n8n-nodes-langchain.${lower}/` : `${root}/cluster-nodes/root-nodes/n8n-nodes-langchain.${lower}/`;
  if (t.group === 'app') return `${root}/app-nodes/n8n-nodes-base.${lower}/`;
  return id === 'gmailTrigger' ? `${root}/trigger-nodes/n8n-nodes-base.gmailtrigger/` : `${root}/core-nodes/n8n-nodes-base.${lower}/`;
});
const trigger = computed(() => !!node.value && isTrigger(node.value.type));
const defs = computed(() => (node.value ? PROPERTIES[node.value.type] : undefined));

const tab = ref<'parameters' | 'settings'>('parameters');

// --- Kimlik bilgisi seçimi ---
const credTypes = computed(() => (node.value ? credentialsFor(node.value) : []));
const allCreds = ref<CredentialListItem[]>([]);
const credModalType = ref<string | null>(null);
watch([name, credTypes], async () => { if (credTypes.value.length) allCreds.value = await window.n8n.credentials.list(); }, { immediate: true });
const credsOf = (t: string) => allCreds.value.filter((c) => c.type === t);
const credRef = (t: string) => node.value?.credentials?.[t]?.id ?? '';
function pickCred(t: string, v: string) {
  if (v === '__new__') { credModalType.value = t; return; }
  const c = allCreds.value.find((x) => x.id === v);
  void wf.setCredential(node.value!.name, t, c ? { id: c.id, name: c.name } : null);
}
async function credSaved(id: string) {
  allCreds.value = await window.n8n.credentials.list();
  const c = allCreds.value.find((x) => x.id === id);
  if (c && credModalType.value) await wf.setCredential(node.value!.name, credModalType.value, { id: c.id, name: c.name });
}

// --- Webhook adresleri ---
const isWebhook = computed(() => node.value?.type === 'n8n-nodes-base.webhook');
const urls = ref<{ test: string | null; production: string | null; method: string } | null>(null);
const urlKind = ref<'test' | 'production'>('test');
const copied = ref(false);
watch(() => (isWebhook.value ? `${params.value.httpMethod ?? 'GET'}|${params.value.path ?? ''}` : ''), async (k) => {
  if (!k) { urls.value = null; return; }
  const [m, p] = k.split('|');
  urls.value = String(p).trim() ? await window.n8n.triggers.urls(m, p) : null;
}, { immediate: true });
async function copyUrl() { const u = urls.value?.[urlKind.value]; if (!u) return; await window.n8n.clipboard.writeText(u); copied.value = true; setTimeout(() => { copied.value = false; }, 1500); }
watch(name, () => { tab.value = 'parameters'; outputIdx.value = 0; inputView.value = 'schema'; outputView.value = 'table'; mockOpen.value = false; runIdx.value = -1; parentSel.value = ''; });

// --- Başlık / yeniden adlandırma ---
const title = ref('');
watch(name, (n) => { title.value = n ?? ''; }, { immediate: true });
async function commitTitle() { if (name.value && title.value.trim() && title.value !== name.value) title.value = await wf.rename(name.value, title.value); else title.value = name.value ?? ''; }

// --- Parametreler ---
const params = computed(() => node.value?.parameters ?? {});
// Görünürlük kuralları ('/operation' gibi kök başvuruları) varsayılanlar dahil geçerli değerlere bakar
const effectiveRoot = computed<Record<string, unknown>>(() => ({ ...Object.fromEntries((defs.value ?? []).filter((d) => d.default !== undefined).map((d) => [d.name, d.default])), ...params.value }));
function onParams(values: Record<string, unknown>) {
  if (!node.value || !defs.value) return;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    const d = defs.value.find((x) => x.name === k);
    // n8n varsayılan değerleri kaydetmez ("options" koleksiyonu boş da olsa yazılır)
    if (d && d.type !== 'collection' && d.type !== 'notice' && same(v, d.default)) continue;
    out[k] = v;
  }
  void wf.setParams(node.value.name, out, 'ndv');
}

// --- Girdi ---
const parents = computed(() => {
  const res: Array<{ name: string; output: number }> = [];
  if (!name.value) return res;
  for (const [from, types] of Object.entries(wf.doc.connections)) (types.main ?? []).forEach((g, oi) => g?.forEach((t) => { if (t.node === name.value && !res.some((p) => p.name === from)) res.push({ name: from, output: oi }); }));
  return res;
});
const parentSel = ref('');
const parent = computed(() => parents.value.find((p) => p.name === parentSel.value) ?? parents.value[0]);
const inputItems = computed<Item[] | null>(() => (parent.value ? (wf.isPinned(parent.value.name) && !wf.outputOf(parent.value.name, parent.value.output) ? normalizePin(wf.doc.pinData[parent.value.name]) : wf.outputOf(parent.value.name, parent.value.output)) : null));
const inputView = ref<'schema' | 'table' | 'json' | 'binary'>('schema');
const inputSearch = ref(''); const inputSearchOpen = ref(false);

// --- Çıktı ---
const outputs = computed(() => (node.value ? outputsFor(node.value) : ['']));
const outputIdx = ref(0);
const runIdx = ref(-1);
const runCount = computed(() => (name.value ? wf.runData[name.value]?.length ?? 0 : 0));
const pinned = computed(() => (name.value ? wf.isPinned(name.value) : false));
const task = computed(() => (name.value ? wf.taskOf(name.value, runIdx.value) : undefined));
const outputItems = computed<Item[] | null>(() => {
  if (!name.value) return null;
  if (pinned.value) return normalizePin(wf.doc.pinData[name.value]);
  return task.value ? ((task.value.data.main[outputIdx.value] ?? []) as Item[]) : null;
});
const status = computed(() => (name.value ? wf.statusOf(name.value) : { kind: 'idle' as const }));
const outputView = ref<'schema' | 'table' | 'json' | 'binary'>('table');
const hasBinary = (items: Item[] | null) => !!items?.some((i) => i.binary && Object.keys(i.binary).length);
const viewsFor = (items: Item[] | null) => (hasBinary(items) ? (['schema', 'table', 'json', 'binary'] as const) : (['schema', 'table', 'json'] as const));
const outputSearch = ref(''); const outputSearchOpen = ref(false);
const countOf = (i: number) => (task.value?.data.main[i]?.length ?? 0);
const nodeError = computed(() => task.value?.error ?? null);
const logs = computed(() => ''); void logs;

// --- Sabitleme ---
const mockOpen = ref(false); const mockText = ref('[\n  {\n    "name": "example"\n  }\n]'); const mockError = ref('');
function togglePin() {
  if (!name.value) return;
  if (pinned.value) void wf.unpin(name.value);
  else if (outputItems.value?.length) void wf.pinItems(name.value, outputItems.value);
}
function openMock() { mockText.value = outputItems.value?.length ? JSON.stringify(outputItems.value.map((i) => i.json), null, 2) : '[\n  {\n    "name": "example"\n  }\n]'; mockError.value = ''; mockOpen.value = true; }
async function saveMock() {
  try {
    const v = JSON.parse(mockText.value);
    const list = Array.isArray(v) ? v : [v];
    if (!list.length || list.some((x) => x === null || typeof x !== 'object' || Array.isArray(x))) throw new Error('Data must be an object or an array of objects');
    await wf.pinItems(name.value!, list.map((j) => ({ json: j })));
    mockOpen.value = false; mockError.value = '';
  } catch (e) { mockError.value = (e as Error).message; }
}

// --- Ayarlar sekmesi ---
const n = computed(() => node.value);
const onErrorOptions = computed(() => [['stopWorkflow', 'Stop Workflow'], ['continueRegularOutput', 'Continue'], ['continueErrorOutput', 'Continue (using error output)']]);

// --- Klavye / odak ---
const root = ref<HTMLElement | null>(null);
function onKey(e: KeyboardEvent) { if (e.key === 'Escape' && wf.ndvNode && !credModalType.value) { e.stopPropagation(); wf.closeNdv(); } }
onMounted(() => window.addEventListener('keydown', onKey, true));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true));
watch(() => wf.ndvNode, async (v) => { if (v) { await nextTick(); root.value?.focus(); } });
</script>

<template>
  <Transition name="ndv">
    <div v-if="node" class="backdrop" data-test-id="ndv-backdrop" @mousedown.self="wf.closeNdv()">
      <section ref="root" class="ndv" role="dialog" :aria-label="node.name" tabindex="-1" data-test-id="ndv">
        <header class="hd">
          <FontAwesomeIcon :icon="iconFor(type?.icon ?? '')" class="hd-ico" :style="{ color: type?.color }" />
          <input v-model="title" class="hd-name" aria-label="Node name" data-test-id="ndv-title" @blur="commitTitle" @keydown.enter="($event.target as HTMLInputElement).blur()">
          <span class="grow" />
          <a v-if="docsUrl" class="docs" :href="docsUrl" target="_blank" rel="noopener noreferrer" data-test-id="ndv-docs-link">Docs <FontAwesomeIcon :icon="faArrowUpRightFromSquare" /></a>
          <button class="icon-x close" aria-label="Close" data-test-id="ndv-close" @click="wf.closeNdv()"><FontAwesomeIcon :icon="faXmark" /></button>
        </header>

        <div class="cols" :class="{ two: trigger }">
          <!-- INPUT -->
          <aside v-if="!trigger" class="panel in-panel" data-test-id="ndv-input-panel">
            <div class="ph">
              <span class="cap">INPUT</span>
              <button class="icon-x" aria-label="Search input" @click="inputSearchOpen = !inputSearchOpen"><FontAwesomeIcon :icon="faMagnifyingGlass" /></button>
              <div class="views" role="tablist"><button v-for="v in viewsFor(inputItems)" :key="v" :class="{ on: inputView === v }" role="tab" :aria-selected="inputView === v" :data-test-id="`input-view-${v}`" @click="inputView = v">{{ v[0].toUpperCase() + v.slice(1) }}</button></div>
            </div>
            <input v-if="inputSearchOpen" v-model="inputSearch" class="input full psearch" placeholder="Search" aria-label="Search input data">
            <select v-if="parents.length > 1" v-model="parentSel" class="select psel" data-test-id="ndv-input-parent"><option v-for="p in parents" :key="p.name" :value="p.name">{{ p.name }}</option></select>
            <div class="pb">
              <template v-if="parent && inputItems">
                <p class="count" data-test-id="ndv-input-count">{{ inputItems.length }} {{ inputItems.length === 1 ? 'item' : 'items' }}</p>
                <DataView :items="inputItems" :mode="inputView" :search="inputSearch" />
              </template>
              <div v-else class="empty" data-test-id="ndv-input-empty">
                <p class="e1">No input data</p>
                <p class="e2">{{ parent ? 'Execute previous nodes to view input data' : 'This node is not connected to any input' }}</p>
                <button v-if="parent" class="btn btn-outline" :disabled="wf.running" data-test-id="ndv-execute-previous" @click="wf.execute(parent.name)"><FontAwesomeIcon :icon="faFlask" /> Execute previous nodes</button>
              </div>
            </div>
          </aside>

          <!-- PARAMETERS / SETTINGS -->
          <main class="center" data-test-id="ndv-main">
            <div class="tabs">
              <div class="tabs-l" role="tablist">
                <button :class="{ on: tab === 'parameters' }" role="tab" :aria-selected="tab === 'parameters'" data-test-id="ndv-tab-parameters" @click="tab = 'parameters'">Parameters</button>
                <button :class="{ on: tab === 'settings' }" role="tab" :aria-selected="tab === 'settings'" data-test-id="ndv-tab-settings" @click="tab = 'settings'">Settings</button>
              </div>
              <button class="btn btn-outline exec" :disabled="wf.running && wf.listening !== node.name" data-test-id="ndv-execute-step" @click="wf.listening === node.name ? wf.stop() : wf.execute(node.name)"><FontAwesomeIcon :icon="faFlask" /> {{ wf.listening === node.name ? 'Stop listening' : wf.runningNodes.includes(node.name) ? 'Executing…' : isWebhook ? 'Listen for test event' : 'Execute step' }}</button>
            </div>

            <div v-show="tab === 'parameters'" class="body" data-test-id="ndv-parameters">
              <div v-for="t in credTypes" :key="t" class="field" data-test-id="ndv-credential">
                <label class="field-label">Credential to connect with</label>
                <select class="select" :value="credRef(t)" :data-test-id="`credential-select-${t}`" @change="pickCred(t, ($event.target as HTMLSelectElement).value)">
                  <option value="">Select credential…</option>
                  <option v-for="c in credsOf(t)" :key="c.id" :value="c.id">{{ c.name }}</option>
                  <option value="__new__">+ Create new credential ({{ credentialType(t)?.displayName }})</option>
                </select>
              </div>
              <div v-if="isWebhook" class="urls" data-test-id="webhook-urls">
                <div class="urls-h"><span class="field-label">Webhook URLs</span>
                  <div class="views" role="tablist"><button :class="{ on: urlKind === 'test' }" role="tab" data-test-id="webhook-url-test-tab" @click="urlKind = 'test'">Test URL</button><button :class="{ on: urlKind === 'production' }" role="tab" data-test-id="webhook-url-production-tab" @click="urlKind = 'production'">Production URL</button></div></div>
                <div v-if="urls?.[urlKind]" class="url-row"><span class="m">{{ urls.method }}</span><code data-test-id="webhook-url">{{ urls[urlKind] }}</code><button class="btn btn-outline" data-test-id="webhook-url-copy" @click="copyUrl">{{ copied ? 'Copied' : 'Copy' }}</button></div>
                <p v-else class="hint">Set a Path to get the webhook URL.</p>
                <p class="hint">{{ urlKind === 'test' ? 'Works once after you click ‘Listen for test event’ or ‘Execute workflow’.' : 'Works while the workflow is published and this app is running.' }}</p>
              </div>
              <ParameterList v-if="defs" :defs="defs" :values="params" :root="effectiveRoot" :node-name="node.name" @update:values="onParams" />
              <div v-else class="unsupported" data-test-id="ndv-unsupported">
                <p class="e1">This node type isn’t available in this build</p>
                <p class="e2">Its parameters are kept in the workflow, but can’t be edited or executed here.</p>
                <CodeEditor :model-value="JSON.stringify(node.parameters, null, 2)" language="json" read-only />
              </div>
            </div>

            <div v-show="tab === 'settings'" class="body" data-test-id="ndv-settings">
              <div class="setting"><button class="switch" role="switch" :aria-checked="!!n?.duplicateItem" aria-label="Duplicate Item" data-test-id="setting-duplicate-item" @click="wf.setNodeSetting(node.name, 'duplicateItem', !n?.duplicateItem)" /><div><label class="field-label">Duplicate Item</label><p class="hint">Outputs every item of this node more than once. Handy for testing and debugging</p></div></div>
              <div v-if="n?.duplicateItem" class="field"><label class="field-label">Duplicate Item Count</label><input class="input full" type="number" min="0" max="100" :value="n.duplicateCount ?? 0" data-test-id="setting-duplicate-count" @input="wf.setNodeSetting(node.name, 'duplicateCount', Math.max(0, Math.min(100, Number(($event.target as HTMLInputElement).value) || 0)))"><p class="hint">How many extra copies of each item to output</p></div>
              <div class="setting"><button class="switch" role="switch" :aria-checked="!!n?.alwaysOutputData" aria-label="Always Output Data" data-test-id="setting-always-output" @click="wf.setNodeSetting(node.name, 'alwaysOutputData', !n?.alwaysOutputData)" /><div><label class="field-label">Always Output Data</label><p class="hint">If active, will output a single, empty item when the output would have been empty. Use to prevent the workflow finishing on this node.</p></div></div>
              <div class="setting"><button class="switch" role="switch" :aria-checked="!!n?.executeOnce" aria-label="Execute Once" data-test-id="setting-execute-once" @click="wf.setNodeSetting(node.name, 'executeOnce', !n?.executeOnce)" /><div><label class="field-label">Execute Once</label><p class="hint">If active, the node executes only once, with data from the first item it receives</p></div></div>
              <div class="setting"><button class="switch" role="switch" :aria-checked="!!n?.retryOnFail" aria-label="Retry On Fail" data-test-id="setting-retry" @click="wf.setNodeSetting(node.name, 'retryOnFail', !n?.retryOnFail)" /><div><label class="field-label">Retry On Fail</label><p class="hint">If active, the node tries to execute again when it fails</p></div></div>
              <template v-if="n?.retryOnFail">
                <div class="field"><label class="field-label">Max Tries</label><input class="input full" type="number" min="2" max="5" :value="n.maxTries ?? 3" @input="wf.setNodeSetting(node.name, 'maxTries', Number(($event.target as HTMLInputElement).value))"></div>
                <div class="field"><label class="field-label">Wait Between Tries (ms)</label><input class="input full" type="number" min="0" max="5000" :value="n.waitBetweenTries ?? 1000" @input="wf.setNodeSetting(node.name, 'waitBetweenTries', Number(($event.target as HTMLInputElement).value))"></div>
              </template>
              <div class="field"><label class="field-label">On Error</label>
                <select class="select" :value="n?.onError ?? 'stopWorkflow'" data-test-id="setting-on-error" @change="wf.setNodeSetting(node.name, 'onError', ($event.target as HTMLSelectElement).value)"><option v-for="[v, l] in onErrorOptions" :key="v" :value="v">{{ l }}</option></select>
                <p class="hint">Action to take when the node execution fails</p>
              </div>
              <div class="field"><label class="field-label">Notes</label><textarea class="textarea" rows="3" :value="n?.notes ?? ''" data-test-id="setting-notes" @input="wf.setNodeSetting(node.name, 'notes', ($event.target as HTMLTextAreaElement).value)" /><p class="hint">Optional note to save with the node</p></div>
              <div v-if="n?.notes" class="setting"><button class="switch" role="switch" :aria-checked="!!n?.notesInFlow" aria-label="Display Note in Flow?" @click="wf.setNodeSetting(node.name, 'notesInFlow', !n?.notesInFlow)" /><label class="field-label">Display Note in Flow?</label></div>
            </div>
          </main>

          <!-- OUTPUT -->
          <aside class="panel output" data-test-id="ndv-output-panel">
            <div class="ph">
              <span class="cap">OUTPUT</span>
              <FontAwesomeIcon v-if="status.kind === 'success' || pinned" :icon="faCircleCheck" class="ok" data-test-id="ndv-output-ok" />
              <FontAwesomeIcon v-else-if="status.kind === 'error'" :icon="faTriangleExclamation" class="err" data-test-id="ndv-output-error-icon" />
              <button class="icon-x" aria-label="Search output" @click="outputSearchOpen = !outputSearchOpen"><FontAwesomeIcon :icon="faMagnifyingGlass" /></button>
              <button v-if="outputItems?.length || pinned" class="icon-x pinbtn" :class="{ on: pinned }" :aria-label="pinned ? 'Unpin data' : 'Pin data'" :aria-pressed="pinned" data-test-id="ndv-pin" @click="togglePin"><FontAwesomeIcon :icon="faThumbtack" /></button>
              <div class="views" role="tablist"><button v-for="v in viewsFor(outputItems)" :key="v" :class="{ on: outputView === v }" role="tab" :aria-selected="outputView === v" :data-test-id="`output-view-${v}`" @click="outputView = v">{{ v[0].toUpperCase() + v.slice(1) }}</button></div>
            </div>
            <input v-if="outputSearchOpen" v-model="outputSearch" class="input full psearch" placeholder="Search" aria-label="Search output data">
            <div v-if="outputs.length > 1 && task" class="branches" role="tablist">
              <button v-for="(l, i) in outputs" :key="i" :class="{ on: outputIdx === i }" role="tab" :aria-selected="outputIdx === i" :data-test-id="`ndv-output-branch-${i}`" @click="outputIdx = i">{{ l || `Output ${i}` }} <span class="c">({{ countOf(i) }})</span></button>
            </div>
            <div v-if="runCount > 1 && !pinned" class="runsel"><select v-model.number="runIdx" class="select" aria-label="Run" data-test-id="ndv-run-select"><option :value="-1">Run {{ runCount }} of {{ runCount }}</option><option v-for="r in runCount" :key="r" :value="r - 1">Run {{ r }} of {{ runCount }}</option></select></div>
            <div v-if="pinned" class="pinned" data-test-id="ndv-pinned-banner"><FontAwesomeIcon :icon="faThumbtack" /> <span>This data is pinned</span><button class="link" @click="togglePin">Unpin</button></div>
            <div class="pb">
              <div v-if="nodeError" class="errbox" data-test-id="ndv-error">
                <p class="e1">{{ nodeError.message }}</p>
                <p v-if="nodeError.description" class="e2">{{ nodeError.description }}</p>
              </div>
              <template v-if="outputItems && !nodeError">
                <p class="count" data-test-id="ndv-output-count">{{ outputItems.length }} {{ outputItems.length === 1 ? 'item' : 'items' }}</p>
                <DataView :items="outputItems" :mode="outputView" :search="outputSearch" />
              </template>
              <div v-else-if="!nodeError && !mockOpen" class="empty" data-test-id="ndv-output-empty">
                <p class="e1">No output data</p>
                <button class="btn btn-brand" :disabled="wf.running" data-test-id="ndv-output-execute" @click="wf.execute(node.name)">Execute step</button>
                <p class="e2">or <button class="link" data-test-id="ndv-set-mock" @click="openMock">set mock data</button></p>
              </div>
              <div v-if="mockOpen" class="mock" data-test-id="ndv-mock">
                <p class="e1">Set mock data</p>
                <CodeEditor v-model="mockText" language="json" :min-height="160" test-id="ndv-mock-editor" />
                <p v-if="mockError" class="mockerr">{{ mockError }}</p>
                <div class="mock-actions"><button class="btn btn-outline" @click="mockOpen = false">Cancel</button><button class="btn btn-brand" data-test-id="ndv-mock-save" @click="saveMock">Save</button></div>
              </div>
            </div>
          </aside>
        </div>
      </section>
      <CredentialModal v-if="credModalType" :preset-type="credModalType" @close="credModalType = null" @saved="credSaved" />
    </div>
  </Transition>
</template>

<style scoped>
.backdrop { position: absolute; inset: 0; z-index: 50; display: flex; padding: 24px; background: color-mix(in oklch, var(--canvas--color--background) 55%, transparent); backdrop-filter: blur(2px); }
.ndv { flex: 1; min-width: 0; display: flex; flex-direction: column; background: var(--color--background--light-3); border: 1px solid var(--border-color--strong); border-radius: var(--radius--md); box-shadow: var(--shadow--xl); overflow: hidden; outline: none; }
.hd { display: flex; align-items: center; gap: var(--spacing--xs); height: 56px; padding: 0 var(--spacing--sm); flex: none; }
.hd-ico { font-size: 22px; }
.hd-name { min-width: 120px; max-width: 420px; height: 32px; padding: 0 8px; background: transparent; border: 1px solid transparent; border-radius: var(--radius--2xs); font-size: var(--font-size--lg); font-weight: var(--font-weight--medium); outline: none; }
.hd-name:hover { border-color: var(--border-color); } .hd-name:focus { border-color: var(--color--pink-400); }
.grow { flex: 1; }
.docs { display: inline-flex; align-items: center; gap: 6px; margin-right: var(--spacing--xs); font-size: var(--font-size--sm); color: var(--text-color--subtle); text-decoration: none; }
.docs:hover { color: var(--color--pink-500); text-decoration: underline; }
.close { font-size: 16px; }
.cols { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(380px, 1.25fr) minmax(0, 1.2fr); border-top: var(--border); }
.cols.two { grid-template-columns: minmax(380px, 1fr) minmax(0, 1.5fr); }
.panel, .center { min-width: 0; min-height: 0; display: flex; flex-direction: column; border-right: var(--border); }
.panel.output { border-right: 0; }
/* Dar pencerede (ör. 856 px) giriş/çıkış başlıklarındaki görünüm sekmeleri taşıp ortadaki panelin üstüne binmesin */
.panel { container-type: inline-size; overflow: hidden; }
@container (max-width: 340px) { .ph .views { display: none; } .ph { padding: 0 var(--spacing--xs); } }
.ph { display: flex; align-items: center; gap: var(--spacing--2xs); height: 48px; padding: 0 var(--spacing--sm); flex: none; }
.cap { font-size: var(--font-size--sm); font-weight: var(--font-weight--bold); letter-spacing: 0.12em; color: var(--text-color); }
.ok { color: var(--color--green-500, #22a559); } .err { color: var(--color--red-500, #e5484d); }
.views { margin-left: auto; display: inline-flex; padding: 2px; border-radius: var(--radius--xs); background: var(--color--background--light-2); }
.views button { height: 26px; padding: 0 10px; border-radius: var(--radius--2xs); font-size: var(--font-size--xs); font-weight: var(--font-weight--medium); color: var(--text-color--subtle); }
.views button.on { background: var(--background--surface); color: var(--text-color); box-shadow: var(--shadow--xs); }
.urls { display: flex; flex-direction: column; gap: var(--spacing--2xs); padding: var(--spacing--xs); border: 1px solid var(--border-color); border-radius: var(--radius--xs); background: var(--color--background--light-2); }
.urls-h { display: flex; align-items: center; justify-content: space-between; }
.urls .views { margin-left: 0; }
.url-row { display: flex; align-items: center; gap: var(--spacing--2xs); }
.url-row .m { font-size: var(--font-size--2xs); font-weight: var(--font-weight--bold); padding: 2px 6px; border-radius: var(--radius--3xs); background: var(--color--orange-400, #ff9a5c); color: #fff; }
.url-row code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: 'Geist Mono', monospace; font-size: var(--font-size--xs); user-select: text; }
.pinbtn.on { color: var(--node--border-color--pinned); }
.psearch { margin: 0 var(--spacing--sm) var(--spacing--2xs); width: calc(100% - 2 * var(--spacing--sm)); }
.psel { margin: 0 var(--spacing--sm) var(--spacing--2xs); width: calc(100% - 2 * var(--spacing--sm)); }
.pb { flex: 1; min-height: 0; overflow: auto; padding: 0 var(--spacing--sm) var(--spacing--sm); }
.count { font-size: var(--font-size--sm); color: var(--text-color--subtle); margin-bottom: var(--spacing--2xs); }
.empty, .unsupported { display: flex; flex-direction: column; align-items: center; gap: var(--spacing--xs); padding: var(--spacing--xl) var(--spacing--xs); text-align: center; }
.empty .btn { max-width: 100%; height: auto; min-height: 32px; padding-block: 6px; white-space: normal; }
.unsupported { align-items: stretch; text-align: left; }
.e1 { font-size: var(--font-size--md); font-weight: var(--font-weight--medium); }
.e2 { font-size: var(--font-size--sm); color: var(--text-color--subtle); line-height: 1.45; }
.link { color: var(--color--pink-500); text-decoration: underline; font-size: inherit; }
.tabs { display: flex; align-items: center; justify-content: space-between; height: 48px; padding: 0 var(--spacing--sm) 0 0; border-bottom: var(--border); flex: none; }
.tabs-l { display: flex; height: 100%; }
.tabs-l button { padding: 0 var(--spacing--sm); height: 100%; font-size: var(--font-size--sm); font-weight: var(--font-weight--medium); color: var(--text-color--subtle); border-bottom: 2px solid transparent; transition: color var(--duration--snappy), border-color var(--duration--snappy); }
.tabs-l button:hover { color: var(--text-color); }
.tabs-l button.on { color: var(--text-color); border-bottom-color: var(--color--pink-500); }
.exec { height: 30px; }
.body { flex: 1; min-height: 0; overflow: auto; padding: var(--spacing--sm); display: flex; flex-direction: column; gap: var(--spacing--sm); }
.setting { display: flex; gap: var(--spacing--xs); align-items: flex-start; }
.setting .hint { margin-top: 2px; }
.branches { display: flex; gap: 4px; padding: 0 var(--spacing--sm) var(--spacing--2xs); flex-wrap: wrap; }
.branches button { height: 26px; padding: 0 10px; border-radius: 9999px; border: 1px solid var(--border-color); font-size: var(--font-size--xs); transition: background-color var(--duration--snappy); }
.branches button.on { background: var(--background--active); border-color: var(--border-color--stronger); font-weight: var(--font-weight--medium); }
.branches .c { color: var(--text-color--subtler); }
.runsel { padding: 0 var(--spacing--sm) var(--spacing--2xs); } .runsel .select { width: 160px; height: 28px; }
.pinned { display: flex; align-items: center; gap: 8px; margin: 0 var(--spacing--sm) var(--spacing--2xs); padding: 6px 10px; border-radius: var(--radius--xs); background: color-mix(in oklch, var(--node--border-color--pinned) 18%, transparent); color: var(--node--border-color--pinned); font-size: var(--font-size--xs); font-weight: var(--font-weight--medium); }
.pinned .link { margin-left: auto; color: inherit; }
.errbox { padding: var(--spacing--sm); border: 1px solid var(--color--red-500, #e5484d); border-radius: var(--radius--xs); background: color-mix(in oklch, var(--color--red-500, #e5484d) 10%, transparent); display: flex; flex-direction: column; gap: 6px; user-select: text; }
.mock { display: flex; flex-direction: column; gap: var(--spacing--xs); padding-top: var(--spacing--sm); }
.mockerr { color: var(--color--red-500, #e5484d); font-size: var(--font-size--sm); }
.mock-actions { display: flex; justify-content: flex-end; gap: var(--spacing--2xs); }
.ndv-enter-active, .ndv-leave-active { transition: opacity var(--duration--snappy) var(--easing--ease-out-quart); }
.ndv-enter-active .ndv, .ndv-leave-active .ndv { transition: transform var(--duration--snappy) var(--easing--ease-out-quart); }
.ndv-enter-from, .ndv-leave-to { opacity: 0; }
.ndv-enter-from .ndv, .ndv-leave-to .ndv { transform: scale(0.985); }
@media (prefers-reduced-motion: reduce) { .ndv-enter-active, .ndv-leave-active, .ndv-enter-active .ndv, .ndv-leave-active .ndv { transition: none; } }
</style>
