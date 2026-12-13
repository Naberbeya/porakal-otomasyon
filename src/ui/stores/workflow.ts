import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { AiKind, NodeTypeDescription } from '../../nodes/registry';
import {
  clone, connect as opConnect, createNode, createSticky, disconnect as opDisconnect, findNode, nextPosition,
  parseClipboard, pasteInto, removeNode, renameNode, serializeSelection, tidyUp as opTidy, type WorkflowDoc,
} from '../../shared/workflow-ops';
import { STICKY_TYPE } from '../../nodes/registry';
import { useAppStore } from './app';
import type { ExecutionResult, Item, NodeErrorInfo, RunData, TaskData } from '../../engine/types';
import { getNodeType, isTrigger, outputsFor } from '../../nodes/registry';

const emptyDoc = (): WorkflowDoc => ({ name: 'My workflow', nodes: [], connections: {}, settings: { executionOrder: 'v1' }, pinData: {} });
const HISTORY_LIMIT = 100;
const SAVE_DELAY = 400;

export const useWorkflowStore = defineStore('workflow', () => {
  const id = ref<string | null>(null);
  const doc = ref<WorkflowDoc>(emptyDoc());
  const selected = ref<string[]>([]);
  const undoStack = ref<string[]>([]);
  const redoStack = ref<string[]>([]);
  const creator = ref<{ open: boolean; source?: string; outputIndex?: number; ai?: { parent: string; kind: AiKind } }>({ open: false });
  const loaded = ref(false);

  // --- Yayın durumu (v2 "Publish" modeli) ---
  const versionId = ref<string | null>(null);
  const publishedVersionId = ref<string | null>(null);
  const published = computed(() => publishedVersionId.value !== null);
  /** Yayınlı sürümden sonra yapılmış kayıtlı değişiklik var mı. */
  const hasUnpublishedChanges = computed(() => published.value && versionId.value !== publishedVersionId.value);
  const listening = ref<string | null>(null);

  // --- Çalıştırma durumu (Faz 3) ---
  const runData = ref<RunData>({});
  const running = ref(false);
  const runningNodes = ref<string[]>([]);
  const executionId = ref<number | null>(null);
  const lastError = ref<NodeErrorInfo | null>(null);
  const toast = ref<{ kind: 'success' | 'error' | 'info'; text: string } | null>(null);
  const ndvNode = ref<string | null>(null);

  // --- Geçmiş çalıştırmayı salt-okunur görüntüleme: editör durumu saklanır, anlık görüntü gösterilir ---
  const readOnly = ref(false);
  const viewing = ref<{ id: number; status: string; startedAt: string; mode: string } | null>(null);
  let stash: { doc: WorkflowDoc; runData: RunData; selected: string[]; error: NodeErrorInfo | null } | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const say = (kind: 'success' | 'error' | 'info', text: string) => { toast.value = { kind, text }; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.value = null; }, 3500); };
  let timer: ReturnType<typeof setTimeout> | null = null;
  let saving: Promise<void> = Promise.resolve();

  const isEmpty = computed(() => doc.value.nodes.length === 0);
  const canUndo = computed(() => undoStack.value.length > 0);
  const canRedo = computed(() => redoStack.value.length > 0);

  async function load(workflowId: string | null) {
    if (workflowId && workflowId === id.value && loaded.value) return true;
    leaveExecution();
    await flush();
    undoStack.value = []; redoStack.value = []; selected.value = []; creator.value = { open: false };
    runData.value = {}; lastError.value = null; ndvNode.value = null; executionId.value = null;
    if (!workflowId) { id.value = null; versionId.value = null; publishedVersionId.value = null; doc.value = emptyDoc(); loaded.value = true; return true; }
    const w = await window.n8n.workflows.get(workflowId);
    if (!w) { loaded.value = false; return false; }
    id.value = w.id; versionId.value = w.versionId; publishedVersionId.value = w.publishedVersionId;
    doc.value = { name: w.name, nodes: w.nodes, connections: w.connections, settings: w.settings, pinData: w.pinData };
    loaded.value = true;
    return true;
  }

  function scheduleSave() {
    if (!id.value) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void flush(); }, SAVE_DELAY);
  }

  async function flush() {
    if (readOnly.value) return saving;
    if (timer) { clearTimeout(timer); timer = null; }
    const wid = id.value;
    if (!wid) return saving;
    const d = clone(doc.value);
    saving = saving.then(async () => {
      const w = await window.n8n.workflows.update(wid, { name: d.name, nodes: d.nodes, connections: d.connections, settings: d.settings, pinData: d.pinData });
      if (w && wid === id.value) { versionId.value = w.versionId; publishedVersionId.value = w.publishedVersionId; }
      await useAppStore().refresh();
    });
    return saving;
  }

  /** Her değişiklik: önce anlık görüntü (geri al için), sonra değiştir, sonra kaydet. İlk değişiklikte iş akışı oluşturulur (n8n gibi). */
  let lastKey = ''; let lastAt = 0;
  /** `coalesceKey` aynıysa ve 1 sn içindeyse geri alma geçmişine yeni kayıt eklenmez (metin yazarken tek adım). */
  async function commit(mutate: (d: WorkflowDoc) => void, coalesceKey?: string) {
    if (readOnly.value) return;
    const before = JSON.stringify(doc.value);
    mutate(doc.value);
    if (JSON.stringify(doc.value) === before) return;
    const merge = !!coalesceKey && coalesceKey === lastKey && Date.now() - lastAt < 1000 && undoStack.value.length > 0;
    lastKey = coalesceKey ?? ''; lastAt = Date.now();
    if (!merge) {
      undoStack.value.push(before);
      if (undoStack.value.length > HISTORY_LIMIT) undoStack.value.shift();
    }
    redoStack.value = [];
    if (!id.value) {
      const w = await window.n8n.workflows.create({ name: doc.value.name });
      id.value = w.id;
      await useAppStore().refresh();
    }
    scheduleSave();
  }

  function restore(json: string) {
    doc.value = JSON.parse(json);
    selected.value = selected.value.filter((n) => findNode(doc.value, n));
    scheduleSave();
  }
  function undo() {
    const prev = undoStack.value.pop();
    if (prev === undefined) return;
    redoStack.value.push(JSON.stringify(doc.value));
    restore(prev);
  }
  function redo() {
    const next = redoStack.value.pop();
    if (next === undefined) return;
    undoStack.value.push(JSON.stringify(doc.value));
    restore(next);
  }

  // --- Düzenleme eylemleri ---
  const openCreator = (source?: string, outputIndex = 0, ai?: { parent: string; kind: AiKind }) => { if (readOnly.value) return; creator.value = { open: true, source, outputIndex, ai }; };
  const closeCreator = () => { creator.value = { open: false }; };

  async function addNode(type: NodeTypeDescription, preset?: { name?: string; parameters?: Record<string, unknown> }) {
    const { source, outputIndex = 0, ai } = creator.value;
    let added = '';
    await commit((d) => {
      let pos = nextPosition(d, source, outputIndex);
      if (ai) { // alt düğüm: ana düğümün altında, mevcut alt düğümlerin yanında
        const parent = findNode(d, ai.parent);
        const subs = Object.values(d.connections).filter((t) => Object.keys(t).some((k) => k !== 'main' && (t[k] ?? []).some((g) => g?.some((x) => x.node === ai.parent)))).length;
        if (parent) pos = [parent.position[0] + subs * 144 - 48, parent.position[1] + 176];
      }
      const n = createNode(type, pos, d.nodes.map((x) => x.name), preset);
      d.nodes.push(n); added = n.name;
      if (ai) opConnect(d, n.name, ai.parent, 0, 0, ai.kind);
      else if (source) opConnect(d, source, n.name, outputIndex, 0);
    });
    selected.value = [added];
    closeCreator();
    ndvNode.value = added; // n8n: yeni düğüm eklenince ayrıntı görünümü açılır
    return added;
  }
  const addSticky = (at?: [number, number]) => commit((d) => {
    const n = createSticky(at ?? nextPosition(d), d.nodes.map((x) => x.name));
    d.nodes.push(n); selected.value = [n.name];
  });
  const moveNodes = (moves: Array<{ name: string; position: [number, number] }>) => commit((d) => {
    for (const m of moves) { const n = findNode(d, m.name); if (n) n.position = [Math.round(m.position[0]), Math.round(m.position[1])]; }
  });
  const connectNodes = (from: string, to: string, oi = 0, ii = 0, kind: 'main' | AiKind = 'main') => commit((d) => { opConnect(d, from, to, oi, ii, kind); });
  const disconnectNodes = (from: string, to: string, oi = 0, ii = 0, kind: 'main' | AiKind = 'main') => commit((d) => { opDisconnect(d, from, to, oi, ii, kind); });
  const deleteNodes = (names: string[]) => commit((d) => { for (const n of names) removeNode(d, n); selected.value = []; });
  const deleteSelected = () => deleteNodes([...selected.value]);
  /** Yeniden adlandırır (çakışmada "Ad1"); seçim, NDV ve çalıştırma verisi yeni adı izler. Son adı döner. */
  async function rename(oldName: string, requested: string): Promise<string> {
    let final = oldName;
    await commit((d) => { final = renameNode(d, oldName, requested); });
    if (final !== oldName) {
      if (ndvNode.value === oldName) ndvNode.value = final;
      selected.value = selected.value.map((n) => (n === oldName ? final : n));
      const rd = runData.value;
      if (rd[oldName]) { rd[final] = rd[oldName]; delete rd[oldName]; }
      for (const runs of Object.values(rd)) for (const t of runs) t.source.forEach((src) => { if (src?.previousNode === oldName) src.previousNode = final; });
    }
    return final;
  }
  const setParam = (name: string, key: string, value: unknown) => commit((d) => { const n = findNode(d, name); if (n) n.parameters = { ...n.parameters, [key]: value }; });
  const toggleDisabled = (names: string[]) => commit((d) => { for (const nm of names) { const n = findNode(d, nm); if (n) n.disabled = !n.disabled || undefined; } });
  const setName = async (name: string) => { doc.value.name = name.trim() || 'My workflow'; if (id.value) scheduleSave(); };
  const tidy = () => commit((d) => opTidy(d));
  const selectAll = () => { selected.value = doc.value.nodes.map((n) => n.name); };

  // --- Pano ---
  const copy = () => { if (selected.value.length) void window.n8n.clipboard.writeText(serializeSelection(doc.value, selected.value)); };
  async function cut() { copy(); await deleteSelected(); }
  async function paste(at?: [number, number]) {
    const clip = parseClipboard(await window.n8n.clipboard.readText());
    if (!clip) return false;
    let added: string[] = [];
    await commit((d) => { added = pasteInto(d, clip, at); });
    selected.value = added;
    return true;
  }
  async function duplicate() {
    if (!selected.value.length) return;
    const clip = parseClipboard(serializeSelection(doc.value, selected.value))!;
    let added: string[] = [];
    await commit((d) => { added = pasteInto(d, clip); });
    selected.value = added;
  }
  /** Dışa aktarılmış iş akışı/pano JSON'unu tuvale ekler (n8n "Import from file" gibi, mevcut düğümler korunur). */
  async function importJson(text: string) {
    const clip = parseClipboard(text);
    if (!clip) return false;
    let added: string[] = [];
    await commit((d) => { added = pasteInto(d, clip); });
    selected.value = added;
    return true;
  }

  // --- Düğüm ayarları ve parametreleri ---
  const setParams = (name: string, params: Record<string, unknown>, key?: string) => commit((d) => { const n = findNode(d, name); if (n) n.parameters = params; }, key ? `p:${name}:${key}` : undefined);
  const setCredential = (name: string, type: string, ref: { id: string; name: string } | null) => commit((d) => {
    const n = findNode(d, name); if (!n) return;
    if (ref) n.credentials = { ...(n.credentials ?? {}), [type]: ref };
    else if (n.credentials) { delete n.credentials[type]; if (!Object.keys(n.credentials).length) delete n.credentials; }
  });
  type Setting = 'executeOnce' | 'retryOnFail' | 'maxTries' | 'waitBetweenTries' | 'alwaysOutputData' | 'duplicateItem' | 'duplicateCount' | 'onError' | 'notes' | 'notesInFlow';
  const setNodeSetting = (name: string, key: Setting, value: unknown) => commit((d) => {
    const n = findNode(d, name) as unknown as Record<string, unknown> | undefined;
    if (!n) return;
    // n8n varsayılan değerleri dışa aktarmada yazmaz
    if (value === false || value === '' || value === undefined || value === 0 || value === 'stopWorkflow') delete n[key]; else n[key] = value;
  });
  const openNdv = (name: string) => { ndvNode.value = name; closeCreator(); };
  const closeNdv = () => { ndvNode.value = null; };

  // --- Sabitleme (pin data) ---
  const pinItems = (name: string, items: Item[]) => commit((d) => { d.pinData[name] = items.map((i) => ({ json: i.json })); });
  const unpin = (name: string) => commit((d) => { delete d.pinData[name]; });
  const isPinned = (name: string) => !!doc.value.pinData[name];

  // --- Çalıştırma ---
  const request = (destination?: string) => ({
    workflowId: id.value,
    workflow: clone({ name: doc.value.name, nodes: doc.value.nodes, connections: doc.value.connections, settings: doc.value.settings, pinData: doc.value.pinData }),
    destinationNode: destination,
    runData: destination ? clone(runData.value) : undefined,
  });

  // --- Sohbet paneli (Chat Trigger): ileti → iş akışı çalıştırması; yanıt son düğümün `output`/`text` alanı ---
  interface ChatLine { role: 'user' | 'assistant' | 'error'; text: string }
  const chatOpen = ref(false);
  const chatLines = ref<ChatLine[]>([]);
  const chatSession = ref(crypto.randomUUID());
  const chatBusy = ref(false);
  const chatTrigger = computed(() => doc.value.nodes.find((n) => n.type === 'n8n-nodes-base.chatTrigger' && !n.disabled)?.name);
  const resetChat = () => { chatLines.value = []; chatSession.value = crypto.randomUUID(); };
  async function sendChat(text: string) {
    const trig = chatTrigger.value;
    if (!trig || !text.trim() || chatBusy.value || running.value || readOnly.value || !id.value) return;
    await flush();
    chatLines.value.push({ role: 'user', text });
    chatBusy.value = true; running.value = true; lastError.value = null; runData.value = {}; runningNodes.value = [];
    const off = window.n8n.executions.onProgress((p) => {
      if (p.phase === 'start') { runningNodes.value = [...runningNodes.value, p.node]; executionId.value = p.executionId; }
      else { runningNodes.value = runningNodes.value.filter((n) => n !== p.node); (runData.value[p.node] ??= []).push(p.task as TaskData); }
    });
    try {
      const { result } = await window.n8n.executions.chat(request(), trig, chatSession.value, text);
      runData.value = result.runData; lastError.value = result.error ?? null;
      if (result.status === 'success') {
        const last = result.lastNodeExecuted ? result.runData[result.lastNodeExecuted] : undefined;
        const j = last?.at(-1)?.data.main[0]?.[0]?.json ?? {};
        const reply = typeof j.output === 'string' ? j.output : typeof j.text === 'string' ? j.text : typeof j.response === 'string' ? j.response : JSON.stringify(j, null, 2);
        chatLines.value.push({ role: 'assistant', text: reply });
      } else chatLines.value.push({ role: 'error', text: result.error?.message ?? 'Workflow execution failed' });
    } catch (e) { chatLines.value.push({ role: 'error', text: String((e as Error).message) }); }
    finally { off?.(); running.value = false; chatBusy.value = false; runningNodes.value = []; }
    await useAppStore().refresh();
  }

  async function execute(destination?: string) {
    if (running.value || readOnly.value) return;
    if (!id.value) { say('error', 'Add a node before executing the workflow'); return; }
    await flush();
    running.value = true; lastError.value = null; runningNodes.value = [];
    if (!destination) runData.value = {};
    const off = window.n8n.executions.onProgress((p) => {
      if (p.phase === 'start') { runningNodes.value = [...runningNodes.value, p.node]; executionId.value = p.executionId; }
      else {
        runningNodes.value = runningNodes.value.filter((n) => n !== p.node);
        (runData.value[p.node] ??= []).push(p.task as TaskData);
      }
    });
    let result: ExecutionResult | null = null;
    // Webhook ile başlayan iş akışı: "Execute" test çağrısını bekler (n8n: Listen for test event)
    const live = doc.value.nodes.filter((n) => !n.disabled && isTrigger(n.type));
    const hook = (destination && live.find((n) => n.name === destination && n.type === 'n8n-nodes-base.webhook'))
      || (!destination && !live.some((n) => n.type !== 'n8n-nodes-base.webhook') ? live.find((n) => n.type === 'n8n-nodes-base.webhook') : undefined);
    try {
      if (hook) {
        listening.value = hook.name;
        const r = await window.n8n.triggers.listenTest(request(destination), hook.name);
        if ('canceled' in r) { say('info', 'Stopped listening for the test event'); return; }
        result = r.result;
      } else ({ result } = await window.n8n.executions.run(request(destination)));
    }
    catch (e) { say('error', String((e as Error).message)); }
    finally { off?.(); running.value = false; runningNodes.value = []; listening.value = null; }
    if (!result) return;
    runData.value = result.runData;
    lastError.value = result.error ?? null;
    if (result.status === 'success') say('success', destination ? 'Node executed successfully' : 'Workflow executed successfully');
    else if (result.status === 'canceled') say('info', 'Execution canceled');
    else say('error', result.error?.node ? `Problem in node ‘${result.error.node}’` : (result.error?.message ?? 'Workflow execution failed'));
    await useAppStore().refresh();
  }
  async function publish() {
    if (!id.value || readOnly.value) return false;
    await flush();
    const r = await window.n8n.workflows.publish(id.value);
    if (!r.ok) { say('error', r.message); return false; }
    versionId.value = r.workflow.versionId; publishedVersionId.value = r.workflow.publishedVersionId;
    say('success', 'Workflow published');
    await useAppStore().refresh();
    return true;
  }
  async function unpublish() {
    if (!id.value || readOnly.value) return;
    const w = await window.n8n.workflows.unpublish(id.value);
    if (w) { versionId.value = w.versionId; publishedVersionId.value = w.publishedVersionId; }
    say('info', 'Workflow unpublished');
    await useAppStore().refresh();
  }

  const stop = async () => {
    if (listening.value) { await window.n8n.triggers.stopListening(); return; } if (executionId.value !== null && running.value) await window.n8n.executions.cancel(executionId.value); };
  const clearRun = () => { if (readOnly.value) return; runData.value = {}; lastError.value = null; };

  /** Düğümün son çalıştırmadaki çıktı öğeleri (çıkış `output`). */
  const outputOf = (name: string, output = 0, runIdx = -1): Item[] | null => {
    const runs = runData.value[name];
    if (!runs?.length) return null;
    return (runs[runIdx < 0 ? runs.length - 1 : runIdx]?.data.main[output] ?? null) as Item[] | null;
  };
  const taskOf = (name: string, runIdx = -1) => { const r = runData.value[name]; return r?.length ? r[runIdx < 0 ? r.length - 1 : runIdx] : undefined; };
  const statusOf = (name: string): { kind: 'running' | 'success' | 'error' | 'pinned' | 'idle'; items?: number } => {
    if (runningNodes.value.includes(name)) return { kind: 'running' };
    const t = taskOf(name);
    if (t?.executionStatus === 'error') return { kind: 'error' };
    if (t) return { kind: 'success', items: t.data.main.reduce((a, o) => a + (o?.length ?? 0), 0) };
    if (isPinned(name)) return { kind: 'pinned' };
    return { kind: 'idle' };
  };
  /** Kenar etiketi: kaynak düğümün o çıkışındaki öğe sayısı. */
  const edgeItems = (from: string, output: number): number | null => { const t = taskOf(from); return t ? (t.data.main[output]?.length ?? 0) : null; };

  async function viewExecution(execId: number) {
    const e = await window.n8n.executions.get(execId);
    if (!e?.data) { say('error', 'This execution has no saved data'); return false; }
    if (!stash) stash = { doc: clone(doc.value), runData: clone(runData.value), selected: [...selected.value], error: lastError.value };
    const w = e.data.workflow;
    doc.value = { name: w.name, nodes: clone(w.nodes), connections: clone(w.connections), settings: clone(w.settings), pinData: clone(w.pinData) };
    runData.value = clone(e.data.runData); lastError.value = e.data.error ?? null;
    readOnly.value = true; selected.value = []; ndvNode.value = null; closeCreator();
    viewing.value = { id: e.id, status: e.status, startedAt: e.startedAt, mode: e.mode };
    return true;
  }
  function leaveExecution() {
    if (!stash) { readOnly.value = false; viewing.value = null; return; }
    doc.value = stash.doc; runData.value = stash.runData; selected.value = stash.selected; lastError.value = stash.error;
    stash = null; readOnly.value = false; viewing.value = null; ndvNode.value = null;
  }
  /** Görüntülenen çalıştırmanın iş akışını (anlık görüntüyü) düzenleyiciye kopyalar. */
  async function copyViewedToEditor() {
    if (!viewing.value) return;
    const snap = clone(doc.value);
    stash = null; readOnly.value = false; viewing.value = null;
    await commit((d) => { d.nodes = snap.nodes; d.connections = snap.connections; d.settings = snap.settings; d.pinData = snap.pinData; });
    say('success', 'Execution copied to the editor');
  }

  const hasSticky = computed(() => doc.value.nodes.some((n) => n.type === STICKY_TYPE));

  return {
    id, doc, selected, creator, loaded, isEmpty, canUndo, canRedo, hasSticky,
    chatOpen, chatLines, chatBusy, chatTrigger, resetChat, sendChat,
    load, flush, commit, undo, redo, openCreator, closeCreator, addNode, addSticky, moveNodes, connectNodes,
    disconnectNodes, deleteNodes, deleteSelected, rename, setParam, toggleDisabled, setName, tidy, selectAll,
    copy, cut, paste, duplicate, importJson,
    runData, running, runningNodes, executionId, lastError, toast, ndvNode, say,
    setParams, setNodeSetting, setCredential, openNdv, closeNdv, pinItems, unpin, isPinned, execute, stop, clearRun, outputOf, taskOf, statusOf, edgeItems,
    isTrigger, getNodeType, outputsFor, readOnly, published, hasUnpublishedChanges, listening, publish, unpublish, versionId, viewing, viewExecution, leaveExecution, copyViewedToEditor,
  };
});
