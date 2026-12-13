<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { faClockRotateLeft, faPlus, faMicrophone, faArrowUp, faChevronDown, faWandMagicSparkles, faCircleDollarToSlot, faStop, faCheck, faTriangleExclamation, faTrash, faXmark, faArrowUpRightFromSquare } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import type { AssistantChatSummary, AssistantEvent, AssistantMessage, CredentialListItem } from '../../shared/types';
import { useAppStore } from '../stores/app';

const app = useAppStore();
const router = useRouter();
const text = ref('');
const chips = ['Score my leads', 'Process invoices', 'Schedule social posts', 'Telegram support agent'];

const chatId = ref<string>(crypto.randomUUID());
const messages = ref<AssistantMessage[]>([]);
const streaming = ref(false);
const scroller = ref<HTMLElement | null>(null);
const started = computed(() => messages.value.length > 0);

// --- Sohbet geçmişi ---
const historyOpen = ref(false);
const chats = ref<AssistantChatSummary[]>([]);
async function loadChats() { chats.value = await window.n8n.assistant.chats(); }
async function openChat(id: string) {
  if (streaming.value) return;
  const c = await window.n8n.assistant.chat(id);
  if (!c) return;
  chatId.value = c.id; messages.value = c.messages; historyOpen.value = false;
  await scrollDown();
}
async function removeChat(id: string) {
  await window.n8n.assistant.deleteChat(id);
  if (id === chatId.value) newChat();
  await loadChats();
}
function newChat() {
  if (streaming.value) return;
  chatId.value = crypto.randomUUID(); messages.value = []; text.value = ''; historyOpen.value = false;
}

// --- Model menüsü ---
const menuOpen = ref(false);
const creds = ref<CredentialListItem[]>([]);
const models = ref<string[]>([]);
const modelsMsg = ref('');
const draft = ref({ baseUrl: '', model: '', credentialId: '' });
async function openMenu() {
  menuOpen.value = !menuOpen.value;
  if (!menuOpen.value) return;
  draft.value = { baseUrl: app.settings.assistantBaseUrl, model: app.settings.assistantModel, credentialId: app.settings.assistantCredentialId ?? '' };
  creds.value = (await window.n8n.credentials.list()).filter((c) => c.type === 'openAiApi');
  modelsMsg.value = '';
}
async function saveMenu() {
  const s = window.n8n.settings;
  await s.set('assistantBaseUrl', draft.value.baseUrl.trim());
  await s.set('assistantCredentialId', draft.value.credentialId || null);
  app.settings = await s.set('assistantModel', draft.value.model.trim());
}
async function loadModels() {
  await saveMenu();
  modelsMsg.value = 'Loading…';
  const r = await window.n8n.assistant.models();
  if (r.ok) { models.value = r.models; modelsMsg.value = r.models.length ? `${r.models.length} models` : 'The endpoint returned no models'; }
  else { models.value = []; modelsMsg.value = r.message; }
}
async function applyMenu() { await saveMenu(); menuOpen.value = false; }
const modelLabel = computed(() => app.settings.assistantModel || 'Select model');

// --- Gönderme / akış ---
async function scrollDown() { await nextTick(); scroller.value?.scrollTo({ top: scroller.value.scrollHeight }); }
async function send() {
  const t = text.value.trim();
  if (!t || streaming.value) return;
  text.value = '';
  messages.value.push({ role: 'user', content: t }, { role: 'assistant', content: '', tools: [], workflows: [] });
  streaming.value = true;
  await scrollDown();
  try { await window.n8n.assistant.send(chatId.value, t); } finally { streaming.value = false; await loadChats(); }
}
const stop = () => window.n8n.assistant.cancel(chatId.value);
function onEvent(e: AssistantEvent) {
  if (e.chatId !== chatId.value) return;
  const m = messages.value[messages.value.length - 1];
  if (!m || m.role !== 'assistant') return;
  if (e.type === 'delta') m.content += e.text;
  else if (e.type === 'tool') (m.tools ??= []).push({ name: e.name, ok: e.ok, summary: e.summary });
  else if (e.type === 'workflow') { (m.workflows ??= []).push({ id: e.id, name: e.name, action: e.action }); void app.refresh(); }
  else if (e.type === 'error') { m.error = true; if (!m.content) m.content = e.message; }
  void scrollDown();
}
function onKey(e: KeyboardEvent) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); void send(); } }

let off: (() => void) | undefined;
onMounted(() => { off = window.n8n.assistant.onEvent(onEvent); void loadChats(); });
onBeforeUnmount(() => off?.());
</script>

<template>
  <div class="assistant" :class="{ started }" data-test-id="assistant-page" @click="menuOpen = false">
    <div class="corner left">
      <button class="btn btn-ghost" data-test-id="assistant-history" @click.stop="historyOpen = !historyOpen; loadChats()"><FontAwesomeIcon :icon="faClockRotateLeft" />Chat history</button>
      <button v-if="started" class="btn btn-ghost" data-test-id="assistant-new-chat" :disabled="streaming" @click.stop="newChat"><FontAwesomeIcon :icon="faPlus" />New chat</button>
    </div>
    <div class="corner right"><button class="btn btn-ghost btn-icon" disabled aria-label="Credits"><FontAwesomeIcon :icon="faCircleDollarToSlot" /></button></div>

    <aside v-if="historyOpen" class="history" data-test-id="assistant-history-panel" @click.stop>
      <header><b>Chat history</b><button class="btn btn-ghost btn-icon" aria-label="Close" @click="historyOpen = false"><FontAwesomeIcon :icon="faXmark" /></button></header>
      <p v-if="!chats.length" class="none">No conversations yet</p>
      <ul>
        <li v-for="c in chats" :key="c.id" :class="{ on: c.id === chatId }">
          <button class="row" data-test-id="assistant-history-item" @click="openChat(c.id)">{{ c.title }}</button>
          <button class="del" aria-label="Delete conversation" @click="removeChat(c.id)"><FontAwesomeIcon :icon="faTrash" /></button>
        </li>
      </ul>
    </aside>

    <div class="center">
      <template v-if="!started">
        <h1 class="hello">Chat with
          <span class="agentwrap">
            <button class="agent" data-test-id="assistant-model-button" @click.stop="openMenu"><FontAwesomeIcon :icon="faWandMagicSparkles" /><span>n8n Assistant</span><FontAwesomeIcon :icon="faChevronDown" class="chev" /></button>
          </span>
        </h1>
        <p class="tag">Turns plain language into working workflows and agents.</p>
      </template>
      <div v-else ref="scroller" class="thread" data-test-id="assistant-thread">
        <div v-for="(m, i) in messages" :key="i" class="turn" :class="[m.role, { err: m.error }]" :data-test-id="`assistant-msg-${m.role}`">
          <div v-for="(t, j) in m.tools" :key="j" class="tool" :class="{ bad: !t.ok }" data-test-id="assistant-tool">
            <FontAwesomeIcon :icon="t.ok ? faCheck : faTriangleExclamation" /> <code>{{ t.name }}</code> <span>{{ t.summary }}</span>
          </div>
          <div v-if="m.content" class="tbody">{{ m.content }}</div>
          <div v-else-if="streaming && i === messages.length - 1 && !m.tools?.length" class="tbody dots">…</div>
          <button v-for="w in m.workflows" :key="w.id" class="wfcard" data-test-id="assistant-open-workflow" @click="router.push(`/workflow/${w.id}`)">
            <span><b>{{ w.name }}</b><em>{{ w.action === 'created' ? 'Workflow created' : 'Workflow updated' }}</em></span>
            <span class="open">Open <FontAwesomeIcon :icon="faArrowUpRightFromSquare" /></span>
          </button>
        </div>
      </div>

      <div v-if="menuOpen" class="menu" :class="{ top: started }" data-test-id="assistant-model-menu" @click.stop>
        <label>Endpoint (OpenAI-compatible)<input v-model="draft.baseUrl" placeholder="http://localhost:20128/v1" data-test-id="assistant-base-url" /></label>
        <label>API key credential
          <select v-model="draft.credentialId" data-test-id="assistant-credential">
            <option value="">None</option>
            <option v-for="c in creds" :key="c.id" :value="c.id">{{ c.name }}</option>
          </select>
          <small v-if="!creds.length">Create an “OpenAI-compatible API” credential under Overview → Credentials.</small>
        </label>
        <label>Model<input v-model="draft.model" list="assistant-models" placeholder="e.g. gpt-4o-mini" data-test-id="assistant-model-input" /></label>
        <datalist id="assistant-models"><option v-for="m in models" :key="m" :value="m" /></datalist>
        <div class="mrow"><button class="btn btn-outline" data-test-id="assistant-load-models" @click="loadModels">Load models</button><span class="mmsg" data-test-id="assistant-models-msg">{{ modelsMsg }}</span><span class="grow" /><button class="btn btn-primary" data-test-id="assistant-save-model" @click="applyMenu">Save</button></div>
      </div>

      <div class="box">
        <textarea v-model="text" class="ta" placeholder="Ask n8n Assistant…" rows="3" data-test-id="assistant-input" @keydown="onKey" />
        <div class="bar">
          <button class="btn btn-ghost btn-icon round" disabled aria-label="Attach"><FontAwesomeIcon :icon="faPlus" /></button>
          <button class="modelpill" data-test-id="assistant-model-pill" @click.stop="openMenu">{{ modelLabel }}<FontAwesomeIcon :icon="faChevronDown" class="chev" /></button>
          <span class="grow" />
          <button class="btn btn-ghost btn-icon round" disabled aria-label="Dictate"><FontAwesomeIcon :icon="faMicrophone" /></button>
          <button v-if="streaming" class="send" aria-label="Stop" data-test-id="assistant-stop" @click="stop"><FontAwesomeIcon :icon="faStop" /></button>
          <button v-else class="send" :disabled="!text.trim()" aria-label="Send" data-test-id="assistant-send" @click="send"><FontAwesomeIcon :icon="faArrowUp" /></button>
        </div>
      </div>

      <template v-if="!started">
        <p class="try">Try asking n8n Assistant</p>
        <div class="chips">
          <button v-for="c in chips" :key="c" class="chip" @click="text = c">{{ c }}</button>
          <button class="chip ghost" disabled>See all →</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.assistant { position: relative; height: 100%; display: flex; align-items: center; justify-content: center; background-image: radial-gradient(var(--color--white-alpha-100) 1px, transparent 1px); background-size: 8px 8px; }
[data-theme=light] .assistant { background-image: radial-gradient(var(--color--black-alpha-100) 1px, transparent 1px); }
.assistant.started { align-items: stretch; }
.corner { position: absolute; top: var(--spacing--xs); display: flex; gap: var(--spacing--2xs); z-index: 5; }
.corner.left { left: var(--spacing--xs); } .corner.right { right: var(--spacing--md); }
.center { position: relative; width: min(720px, calc(100% - 48px)); text-align: center; }
.started .center { display: flex; flex-direction: column; padding: 56px 0 var(--spacing--md); }
.hello { font-size: var(--font-size--xl); font-weight: var(--font-weight--medium); display: inline-flex; align-items: center; gap: var(--spacing--2xs); }
.agent { display: inline-flex; align-items: center; gap: var(--spacing--2xs); text-decoration: underline dotted; text-underline-offset: 4px; font-size: inherit; font-weight: inherit; transition: color var(--duration--snappy); }
.agent:hover { color: var(--text-color--subtle); }
.chev { font-size: 12px; }
.tag { margin-top: var(--spacing--xs); font-size: var(--font-size--sm); color: var(--text-color--subtle); }
.thread { flex: 1; min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: var(--spacing--sm); text-align: left; padding: var(--spacing--xs) 0; }
.turn { display: flex; flex-direction: column; gap: var(--spacing--2xs); max-width: 88%; }
.turn.user { align-self: flex-end; }
.turn.user .tbody { background: var(--background--hover); border: 1px solid var(--border-color); border-radius: var(--radius--lg); padding: var(--spacing--xs) var(--spacing--sm); }
.turn.assistant { align-self: flex-start; }
.tbody { white-space: pre-wrap; word-break: break-word; font-size: var(--font-size--md); line-height: 1.55; }
.turn.err .tbody { color: var(--color--red-400, #ff6b6b); }
.dots { animation: pulse 1s ease-in-out infinite; } @keyframes pulse { 50% { opacity: 0.35; } }
.tool { display: inline-flex; align-items: center; gap: var(--spacing--2xs); font-size: var(--font-size--xs); color: var(--text-color--subtle); }
.tool.bad { color: var(--color--red-400, #ff6b6b); }
.tool code { font-family: var(--font-family--monospace, monospace); color: var(--text-color); }
.wfcard { display: flex; align-items: center; justify-content: space-between; gap: var(--spacing--md); padding: var(--spacing--xs) var(--spacing--sm); border: 1px solid var(--border-color--strong); border-radius: var(--radius--md); background: var(--background--surface); text-align: left; transition: border-color var(--duration--snappy), background-color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.wfcard:hover { border-color: var(--border-color--stronger); background: var(--background--hover); } .wfcard:active { transform: scale(0.99); }
.wfcard span:first-child { display: flex; flex-direction: column; } .wfcard em { font-style: normal; font-size: var(--font-size--xs); color: var(--text-color--subtle); }
.open { font-size: var(--font-size--sm); color: var(--text-color--subtle); display: inline-flex; gap: 6px; align-items: center; }
.box { margin-top: var(--spacing--xl); padding: var(--spacing--sm); background: var(--background--surface); border: 1px solid var(--border-color--strong); border-radius: var(--radius--lg); text-align: left; transition: border-color var(--duration--snappy), box-shadow var(--duration--snappy); }
.started .box { margin-top: var(--spacing--xs); }
.box:focus-within { border-color: var(--color--white-alpha-600); box-shadow: 0 0 0 2px var(--color--white-alpha-150); }
.ta { width: 100%; resize: none; background: transparent; border: 0; outline: none; font-size: var(--font-size--md); line-height: 1.4; }
.ta::placeholder { color: var(--text-color--subtler); }
.bar { display: flex; align-items: center; gap: var(--spacing--2xs); margin-top: var(--spacing--xs); }
.grow { flex: 1; }
.round { border-radius: var(--radius--full); }
.modelpill { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 var(--spacing--xs); border-radius: var(--radius--full); font-size: var(--font-size--xs); color: var(--text-color--subtle); border: 1px solid var(--border-color); transition: background-color var(--duration--snappy), color var(--duration--snappy); }
.modelpill:hover { background: var(--background--hover); color: var(--text-color); }
.send { width: 32px; height: 32px; border-radius: var(--radius--full); display: inline-flex; align-items: center; justify-content: center; background: var(--background--brand); color: var(--color--neutral-950); transition: opacity var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.send:disabled { opacity: 0.45; } .send:not(:disabled):hover { transform: scale(1.08); }
.try { margin-top: var(--spacing--lg); font-size: var(--font-size--xs); color: var(--text-color--subtler); }
.chips { display: flex; justify-content: center; flex-wrap: wrap; gap: 6px; margin: var(--spacing--xs) -40px 0; }
.chip { height: 28px; padding: 0 12px; white-space: nowrap; border: 1px solid var(--border-color--strong); border-radius: var(--radius--full); font-size: var(--font-size--xs); color: var(--text-color--subtle); transition: background-color var(--duration--snappy), border-color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.chip:hover:not(:disabled) { background: var(--background--hover); border-color: var(--border-color--stronger); color: var(--text-color); }
.chip:active:not(:disabled) { transform: scale(0.97); }
.menu { position: absolute; z-index: 10; left: 50%; transform: translateX(-50%); top: 92px; width: min(420px, 100%); text-align: left; display: flex; flex-direction: column; gap: var(--spacing--xs); padding: var(--spacing--sm); background: var(--background--surface); border: 1px solid var(--border-color--strong); border-radius: var(--radius--md); box-shadow: var(--shadow--lg, 0 8px 32px #0006); }
.menu.top { top: auto; bottom: 130px; }
.menu label { display: flex; flex-direction: column; gap: 4px; font-size: var(--font-size--xs); color: var(--text-color--subtle); }
.menu input, .menu select { height: 32px; padding: 0 var(--spacing--xs); background: transparent; border: 1px solid var(--border-color--strong); border-radius: var(--radius--xs); color: var(--text-color); outline: none; transition: border-color var(--duration--snappy); }
.menu input:focus, .menu select:focus { border-color: var(--border-color--stronger); }
.menu small { color: var(--text-color--subtler); }
.mrow { display: flex; align-items: center; gap: var(--spacing--xs); } .mmsg { font-size: var(--font-size--xs); color: var(--text-color--subtle); max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.history { position: absolute; left: var(--spacing--xs); top: 52px; bottom: var(--spacing--xs); width: 280px; z-index: 6; display: flex; flex-direction: column; background: var(--background--surface); border: 1px solid var(--border-color--strong); border-radius: var(--radius--md); box-shadow: var(--shadow--lg, 0 8px 32px #0006); overflow: hidden; }
.history header { display: flex; align-items: center; justify-content: space-between; padding: var(--spacing--xs) var(--spacing--sm); border-bottom: 1px solid var(--border-color); font-size: var(--font-size--sm); }
.history ul { list-style: none; margin: 0; padding: var(--spacing--2xs); overflow: auto; }
.history li { display: flex; align-items: center; border-radius: var(--radius--xs); } .history li.on, .history li:hover { background: var(--background--hover); }
.history .row { flex: 1; min-width: 0; text-align: left; padding: var(--spacing--2xs) var(--spacing--xs); font-size: var(--font-size--sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.history .del { width: 28px; height: 28px; color: var(--text-color--subtler); opacity: 0; transition: opacity var(--duration--snappy), color var(--duration--snappy); } .history li:hover .del { opacity: 1; } .history .del:hover { color: var(--color--red-400, #ff6b6b); }
.none { padding: var(--spacing--md); color: var(--text-color--subtler); font-size: var(--font-size--sm); text-align: center; }
</style>
