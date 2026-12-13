<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  faBolt, faChevronDown, faMagnifyingGlass, faFilter, faEllipsis, faCircleInfo, faDiagramProject,
  faKey, faXmark, faRotateLeft, faDatabase, faRobot, faChevronLeft, faChevronRight,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useAppStore } from '../stores/app';
import { OVERVIEW_TABS, type OverviewTab } from '../router';
import type { CredentialListItem, ExecutionListItem, VariableRecord } from '../../shared/types';
import { credentialType } from '../../credentials/types';
import CredentialModal from '../components/CredentialModal.vue';

const app = useAppStore();
const route = useRoute();
const router = useRouter();

const tab = computed(() => route.params.tab as OverviewTab);
const tabLabels: Record<OverviewTab, string> = {
  workflows: 'Workflows', agents: 'Agents', credentials: 'Credentials',
  executions: 'Executions', variables: 'Variables', datatables: 'Data tables',
};
const createLabel: Record<OverviewTab, string> = {
  workflows: 'Create workflow', agents: 'Create workflow', credentials: 'Create credential',
  executions: 'Create workflow', variables: 'Create variable', datatables: 'Create data table',
};
const createEnabled = computed(() => ['workflows', 'executions', 'agents', 'credentials', 'variables'].includes(tab.value));

const search = ref('');
const sort = ref<'updated' | 'created' | 'name'>('updated');
const rows = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = app.workflows.filter((w) => !q || w.name.toLowerCase().includes(q));
  return [...list].sort((a, b) => sort.value === 'name' ? a.name.localeCompare(b.name)
    : sort.value === 'created' ? b.createdAt.localeCompare(a.createdAt) : b.updatedAt.localeCompare(a.updatedAt));
});

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function ago(iso: string) {
  const s = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  const a = Math.abs(s);
  if (a < 60) return 'just now';
  if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
  if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
  return rtf.format(Math.round(s / 86400), 'day');
}
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

// Executions sekmesi: tüm iş akışlarının çalıştırma kayıtları
const execs = ref<ExecutionListItem[]>([]);
const execStatus = ref('');
async function loadExecs() { execs.value = await window.n8n.executions.list({ status: execStatus.value || undefined, limit: 200 }); }
watch([tab, execStatus], () => { if (tab.value === 'executions') void loadExecs(); }, { immediate: true });
const execWhen = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const execDur = (ms: number | null) => (ms === null ? '—' : ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`);
const MODE: Record<string, string> = { manual: 'Manual', trigger: 'Trigger', webhook: 'Webhook', integrated: 'Sub-workflow', retry: 'Retry', error: 'Error workflow', chat: 'Chat' };
const openExec = (e: ExecutionListItem) => router.push({ path: `/workflow/${e.workflowId}`, query: { execution: String(e.id) } });
async function delExec(e: ExecutionListItem) { await window.n8n.executions.remove([e.id]); await loadExecs(); await app.refresh(); }

const runTime = computed(() => `${Math.round(app.stats.runTimeAvgMs / 100) / 10}`);

// Credentials
const creds = ref<CredentialListItem[]>([]);
const credModal = ref<{ id?: string } | null>(null);
async function loadCreds() { creds.value = await window.n8n.credentials.list(); }
async function delCred(c: CredentialListItem) { await window.n8n.credentials.remove(c.id); await loadCreds(); }
// Variables
const vars = ref<VariableRecord[]>([]);
const varForm = ref<{ id?: string; key: string; value: string } | null>(null);
const varError = ref('');
async function loadVars() { vars.value = await window.n8n.variables.list(); }
async function saveVar() {
  const f = varForm.value; if (!f) return;
  varError.value = '';
  try { await (f.id ? window.n8n.variables.update(f.id, f.key.trim(), f.value) : window.n8n.variables.create(f.key.trim(), f.value)); varForm.value = null; await loadVars(); }
  catch (e) { varError.value = String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
}
const usage = (key: string) => '{' + '{ $vars.' + key + ' }' + '}';
async function delVar(v: VariableRecord) { await window.n8n.variables.remove(v.id); await loadVars(); }
watch(tab, (t) => { if (t === 'credentials') void loadCreds(); if (t === 'variables') void loadVars(); }, { immediate: true });

async function create() {
  if (tab.value === 'workflows' || tab.value === 'executions' || tab.value === 'agents') await router.push('/workflow/new');
  else if (tab.value === 'credentials') credModal.value = {};
  else if (tab.value === 'variables') { varForm.value = { key: '', value: '' }; varError.value = ''; }
}
const emptyCopy: Record<string, { icon: typeof faKey; title: string; text: string }> = {
  credentials: { icon: faKey, title: 'Create your first credential', text: 'Credentials let workflows interact with your apps and services' },
  executions: { icon: faRotateLeft, title: 'No executions yet', text: "Each run of a workflow is called an execution, and you'll see them listed here" },
  variables: { icon: faDatabase, title: 'Create your first variable', text: 'Store values you can reference across all your workflows' },
  datatables: { icon: faDatabase, title: 'Create your first data table', text: 'Use data tables to persist execution results, share data between workflows, and track metrics for evaluation' },
  agents: { icon: faRobot, title: 'Agents are not available yet', text: 'This preview feature is not part of this build' },
};
</script>

<template>
  <div class="page" data-test-id="overview-page">
    <div class="page-inner">
      <header class="head">
        <div>
          <h1 class="title">Overview</h1>
          <p class="sub">All the workflows, credentials and data tables you have access to</p>
        </div>
        <div class="actions">
          <button v-if="tab === 'workflows'" class="btn btn-outline" disabled title="Not available in this build"><FontAwesomeIcon :icon="faBolt" />Run live demo</button>
          <div class="split">
            <button class="btn btn-brand main" :disabled="!createEnabled" :title="createEnabled ? '' : 'Not available in this build yet'" data-test-id="resources-list-add" @click="create">{{ createLabel[tab] }}</button>
            <button class="btn btn-brand caret" disabled aria-label="More create options"><FontAwesomeIcon :icon="faChevronDown" /></button>
          </div>
        </div>
      </header>

      <section class="stats" data-test-id="insights-summary">
        <div class="stat"><span class="stat-name">Prod. executions</span><span class="stat-val">{{ app.stats.prodExecutions }}</span></div>
        <div class="stat"><span class="stat-name">Failed prod. executions</span><span class="stat-val">{{ app.stats.failedProdExecutions }}</span></div>
        <div class="stat"><span class="stat-name">Failure rate</span><span class="stat-val">{{ app.stats.failureRate }}<small>%</small></span></div>
        <div class="stat"><span class="stat-name">Time saved</span><span class="stat-val dim">-- <FontAwesomeIcon :icon="faCircleInfo" class="info" /></span></div>
        <div class="stat"><span class="stat-name">Run time (avg.)</span><span class="stat-val">{{ runTime }}<small>s</small></span></div>
      </section>

      <nav class="tabs" role="tablist" data-test-id="resources-tabs">
        <RouterLink
          v-for="t in OVERVIEW_TABS" :key="t" :to="`/home/${t}`" class="tab" role="tab"
          :class="{ on: tab === t, off: t === 'agents' }" :aria-selected="tab === t" :data-test-id="`tab-${t}`"
        >{{ tabLabels[t] }}<span v-if="t === 'agents'" class="badge-preview">Preview</span></RouterLink>
      </nav>

      <!-- İş akışları -->
      <template v-if="tab === 'workflows'">
        <div v-if="app.workflows.length === 0" class="empty-hero" data-test-id="empty-workflows">
          <h2>Let's build your first automation</h2>
          <div class="cards">
            <button class="card" disabled title="Not available in this build"><FontAwesomeIcon :icon="faBolt" class="card-ico" /><span>Run live demo</span></button>
            <button class="card" disabled title="Not available in this build"><FontAwesomeIcon :icon="faRobot" class="card-ico" /><span>Build an agent</span></button>
            <button class="card" data-test-id="empty-build-workflow" @click="create"><FontAwesomeIcon :icon="faDiagramProject" class="card-ico" /><span>Build a workflow</span></button>
          </div>
        </div>
        <template v-else>
          <div class="tools">
            <label class="search"><FontAwesomeIcon :icon="faMagnifyingGlass" /><input v-model="search" placeholder="Search" data-test-id="resources-list-search" /></label>
            <select v-model="sort" class="input sort" data-test-id="resources-list-sort">
              <option value="updated">Sort by last updated</option><option value="created">Sort by newest</option><option value="name">Sort by name</option>
            </select>
            <button class="btn btn-outline btn-icon" aria-label="Filters" disabled><FontAwesomeIcon :icon="faFilter" /></button>
          </div>
          <ul class="list">
            <li v-for="w in rows" :key="w.id" class="row" data-test-id="resources-list-item" @click="router.push(`/workflow/${w.id}`)">
              <div><h3 class="row-name">{{ w.name }}</h3><p class="row-meta">Last updated {{ ago(w.updatedAt) }} <span class="bar">|</span> Created {{ day(w.createdAt) }}</p></div>
              <div class="row-side"><span v-if="w.active" class="pill st-success" data-test-id="workflow-published-pill">Published</span><span class="pill"><FontAwesomeIcon :icon="faDiagramProject" />Personal</span><button class="btn btn-ghost btn-icon" aria-label="More actions" @click.stop><FontAwesomeIcon :icon="faEllipsis" /></button></div>
            </li>
          </ul>
          <footer class="pager"><span>Total {{ rows.length }}</span><button class="pg" disabled aria-label="Previous page"><FontAwesomeIcon :icon="faChevronLeft" /></button><span class="pg cur">1</span><button class="pg" disabled aria-label="Next page"><FontAwesomeIcon :icon="faChevronRight" /></button><span class="size">50/page <FontAwesomeIcon :icon="faChevronDown" /></span></footer>
        </template>
      </template>

      <!-- Executions -->
      <template v-else-if="tab === 'executions' && (execs.length || execStatus)">
        <div class="tools">
          <select v-model="execStatus" class="input sort" data-test-id="executions-filter-status" aria-label="Status">
            <option value="">All statuses</option><option value="success">Success</option><option value="error">Error</option><option value="canceled">Canceled</option>
          </select>
        </div>
        <p v-if="!execs.length" class="no-match" data-test-id="executions-no-match">No executions match this filter</p>
        <ul v-else class="list" data-test-id="executions-list">
          <li v-for="e in execs" :key="e.id" class="row" data-test-id="execution-row" @click="openExec(e)">
            <div><h3 class="row-name">{{ e.workflowName }}</h3><p class="row-meta">{{ execWhen(e.startedAt) }} <span class="bar">|</span> {{ MODE[e.mode] ?? e.mode }} <span class="bar">|</span> {{ execDur(e.durationMs) }} <span class="bar">|</span> #{{ e.id }}</p></div>
            <div class="row-side"><span class="pill" :class="`st-${e.status}`">{{ e.status === 'success' ? 'Success' : e.status === 'error' ? 'Error' : e.status }}</span><button class="btn btn-ghost btn-icon" aria-label="Delete execution" @click.stop="delExec(e)"><FontAwesomeIcon :icon="faXmark" /></button></div>
          </li>
        </ul>
      </template>

      <!-- Credentials -->
      <template v-else-if="tab === 'credentials' && creds.length">
        <ul class="list" data-test-id="credentials-list">
          <li v-for="c in creds" :key="c.id" class="row" data-test-id="credential-row" @click="credModal = { id: c.id }">
            <div><h3 class="row-name">{{ c.name }}</h3><p class="row-meta">{{ credentialType(c.type)?.displayName ?? c.type }} <span class="bar">|</span> Last updated {{ ago(c.updatedAt) }} <span class="bar">|</span> Created {{ day(c.createdAt) }}</p></div>
            <div class="row-side"><button class="btn btn-ghost btn-icon" aria-label="Delete credential" data-test-id="credential-delete" @click.stop="delCred(c)"><FontAwesomeIcon :icon="faXmark" /></button></div>
          </li>
        </ul>
      </template>

      <!-- Variables -->
      <template v-else-if="tab === 'variables' && (vars.length || varForm)">
        <div v-if="varForm" class="var-form" data-test-id="variable-form">
          <input v-model="varForm.key" class="input" placeholder="Key" aria-label="Variable key" data-test-id="variable-key">
          <input v-model="varForm.value" class="input" placeholder="Value" aria-label="Variable value" data-test-id="variable-value">
          <button class="btn btn-brand" data-test-id="variable-save" @click="saveVar">Save</button>
          <button class="btn btn-outline" @click="varForm = null">Cancel</button>
          <p v-if="varError" class="var-err" data-test-id="variable-error">{{ varError }}</p>
        </div>
        <table v-if="vars.length" class="vars" data-test-id="variables-table">
          <thead><tr><th>Key</th><th>Value</th><th>Usage syntax</th><th /></tr></thead>
          <tbody><tr v-for="v in vars" :key="v.id" data-test-id="variable-row"><td>{{ v.key }}</td><td>{{ v.value }}</td><td><code>{{ usage(v.key) }}</code></td>
            <td class="act"><button class="btn btn-ghost" data-test-id="variable-edit" @click="varForm = { id: v.id, key: v.key, value: v.value }; varError = ''">Edit</button><button class="btn btn-ghost btn-icon" aria-label="Delete variable" data-test-id="variable-delete" @click="delVar(v)"><FontAwesomeIcon :icon="faXmark" /></button></td></tr></tbody>
        </table>
      </template>

      <!-- Diğer sekmeler -->
      <div v-else class="empty-box" :data-test-id="`empty-${tab}`">
        <FontAwesomeIcon :icon="emptyCopy[tab].icon" class="empty-ico" />
        <h2>{{ emptyCopy[tab].title }}</h2>
        <p>{{ emptyCopy[tab].text }}</p>
        <button v-if="tab === 'executions'" class="btn btn-outline" @click="create">Create workflow</button>
        <button v-else-if="tab === 'credentials' || tab === 'variables'" class="btn btn-outline" :data-test-id="`empty-create-${tab}`" @click="create">{{ createLabel[tab] }}</button>
        <button v-else-if="tab !== 'agents'" class="btn btn-outline" disabled title="Not available in this build yet">{{ createLabel[tab] }}</button>
      </div>
    </div>
    <CredentialModal v-if="credModal" :credential-id="credModal.id" @close="credModal = null" @saved="loadCreds" />
  </div>
</template>

<style scoped>
.head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--spacing--md); }
.title { font-size: var(--font-size--xl); font-weight: var(--font-weight--medium); line-height: 1.2; }
.sub { margin-top: var(--spacing--4xs); font-size: var(--font-size--sm); color: var(--text-color--subtle); }
.actions { display: flex; align-items: center; gap: var(--spacing--2xs); }
.split { display: inline-flex; }
.split .main { border-radius: var(--radius--full) 0 0 var(--radius--full); padding: 0 var(--spacing--sm); }
.split .caret:disabled { opacity: 1; cursor: default; }
.split .main:disabled { opacity: 1; }
.split .caret { border-radius: 0 var(--radius--full) var(--radius--full) 0; width: 32px; padding: 0; border-left: 1px solid var(--color--pink-700); }
.stats { display: flex; margin-top: var(--spacing--lg); background: var(--background--surface); border: var(--border); border-radius: var(--radius--2xs); overflow: hidden; }
.stat { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: var(--spacing--2xs); padding: var(--spacing--md); border-left: var(--border); }
.stat:first-child { border-left: 0; }
.stat-name { font-size: var(--font-size--sm); color: var(--text-color--subtle); }
.stat-val { font-size: 28px; font-weight: var(--font-weight--medium); line-height: 1.1; }
.stat-val small { font-size: var(--font-size--md); margin-left: 2px; }
.stat-val.dim { color: var(--text-color--subtler); }
.info { font-size: 12px; margin-left: var(--spacing--2xs); }
.tabs { display: flex; gap: var(--spacing--2xs); margin-top: var(--spacing--xl); overflow-x: auto; scrollbar-width: none; }
.tabs::-webkit-scrollbar { display: none; }
.tab { display: inline-flex; align-items: center; gap: var(--spacing--2xs); height: 28px; padding: 0 var(--spacing--xs); flex: none; white-space: nowrap; font-size: var(--font-size--sm); font-weight: var(--font-weight--medium); color: var(--text-color--subtle); border-bottom: 2px solid transparent; transition: color var(--duration--snappy), border-color var(--duration--snappy); }
.tab:hover { color: var(--text-color); }
.tab.on { color: var(--text-color); border-bottom-color: var(--text-color); }
.tab.off { opacity: 0.6; }
.empty-hero { text-align: center; padding: var(--spacing--3xl) 0 var(--spacing--xl); }
.empty-hero h2 { font-size: var(--font-size--xl); font-weight: var(--font-weight--medium); }
.cards { display: flex; justify-content: center; gap: var(--spacing--md); margin-top: var(--spacing--xl); flex-wrap: wrap; }
.card { width: 192px; height: 160px; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: var(--spacing--md); background: var(--background--surface); border: var(--border); border-radius: var(--radius--xs); font-size: var(--font-size--md); font-weight: var(--font-weight--medium); transition: border-color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring), background-color var(--duration--snappy); }
.card:hover:not(:disabled) { border-color: var(--color--pink-500); transform: translateY(-2px); }
.card:active:not(:disabled) { transform: scale(0.98); }
.card:disabled { opacity: 0.55; }
.card-ico { font-size: 32px; color: var(--text-color--subtler); }
.card:hover:not(:disabled) .card-ico { color: var(--color--pink-500); }
.tools { display: flex; justify-content: flex-end; gap: var(--spacing--2xs); margin-top: var(--spacing--md); }
.search { display: flex; align-items: center; gap: var(--spacing--2xs); height: 32px; width: 196px; padding: 0 var(--spacing--xs); border: 1px solid var(--border-color); border-radius: var(--radius--xs); color: var(--text-color--subtler); font-size: 13px; transition: border-color var(--duration--snappy); }
.search:focus-within { border-color: var(--color--pink-400); }
.search input { flex: 1; min-width: 0; background: transparent; border: 0; outline: none; font-size: var(--font-size--sm); }
.sort { width: 196px; }
.list { list-style: none; margin: var(--spacing--sm) 0 0; padding: 0; display: flex; flex-direction: column; gap: var(--spacing--2xs); }
.row { display: flex; align-items: center; justify-content: space-between; min-height: 67px; padding: 0 var(--spacing--md); background: var(--background--surface); border: var(--border); border-radius: var(--radius--2xs); cursor: pointer; transition: border-color var(--duration--snappy), background-color var(--duration--snappy); }
.row:hover { border-color: var(--border-color--stronger); }
.row-name { font-size: var(--font-size--md); font-weight: var(--font-weight--medium); }
.row-meta { margin-top: var(--spacing--3xs); font-size: var(--font-size--2xs); color: var(--text-color--subtler); }
.bar { margin: 0 var(--spacing--3xs); }
.row-side { display: flex; align-items: center; gap: var(--spacing--xs); }
.pill { display: inline-flex; align-items: center; gap: var(--spacing--3xs); height: 26px; padding: 0 var(--spacing--xs); border: 1px solid var(--border-color--strong); border-radius: var(--radius--2xs); font-size: var(--font-size--xs); }
.pager { display: flex; align-items: center; justify-content: flex-end; gap: var(--spacing--xs); margin-top: var(--spacing--lg); font-size: var(--font-size--sm); color: var(--text-color--subtle); }
.pg { width: 28px; height: 28px; border-radius: var(--radius--2xs); display: inline-flex; align-items: center; justify-content: center; }
.pg.cur { background: var(--background--active); color: var(--text-color); }
.size { display: inline-flex; align-items: center; gap: var(--spacing--2xs); height: 32px; padding: 0 var(--spacing--xs); border: 1px solid var(--border-color); border-radius: var(--radius--2xs); }
.empty-box { display: flex; flex-direction: column; align-items: center; gap: var(--spacing--xs); margin-top: var(--spacing--md); padding: var(--spacing--3xl) var(--spacing--lg); border: 1px dashed var(--border-color--stronger); border-radius: var(--radius--xs); text-align: center; }
.empty-box h2 { font-size: var(--font-size--lg); font-weight: var(--font-weight--medium); }
.empty-box p { max-width: 460px; font-size: var(--font-size--sm); color: var(--text-color--subtle); line-height: 1.4; }
.empty-ico { font-size: 36px; color: var(--text-color--subtler); margin-bottom: var(--spacing--2xs); }
.empty-box .btn { margin-top: var(--spacing--xs); }
.no-match { margin-top: var(--spacing--lg); text-align: center; color: var(--text-color--subtler); font-size: var(--font-size--sm); }
.pill.st-success { color: var(--color--green-500, #22a559); border-color: currentColor; }
.pill.st-error { color: var(--color--red-500, #e5484d); border-color: currentColor; }
.var-form { display: flex; flex-wrap: wrap; gap: var(--spacing--2xs); margin-top: var(--spacing--sm); }
.var-form .input { flex: 1; min-width: 160px; }
.var-err { flex-basis: 100%; color: var(--color--red-500, #e5484d); font-size: var(--font-size--sm); }
.vars { width: 100%; margin-top: var(--spacing--sm); border-collapse: collapse; font-size: var(--font-size--sm); }
.vars th, .vars td { text-align: left; padding: 10px var(--spacing--xs); border-bottom: 1px solid var(--border-color); }
.vars th { color: var(--text-color--subtle); font-weight: var(--font-weight--medium); }
.vars code { font-family: 'Geist Mono', monospace; font-size: var(--font-size--xs); user-select: text; }
.vars .act { text-align: right; white-space: nowrap; }
</style>
