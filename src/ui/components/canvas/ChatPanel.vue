<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { faArrowUp, faXmark, faRotateRight } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useWorkflowStore } from '../../stores/workflow';

const wf = useWorkflowStore();
const text = ref('');
const list = ref<HTMLElement | null>(null);
async function send() {
  const t = text.value.trim();
  if (!t) return;
  text.value = '';
  await wf.sendChat(t);
}
watch(() => [wf.chatLines.length, wf.chatBusy], async () => { await nextTick(); list.value?.scrollTo({ top: list.value.scrollHeight }); });
</script>

<template>
  <section v-if="wf.chatOpen" class="chat" data-test-id="canvas-chat">
    <header>
      <b>Chat</b>
      <span class="grow" />
      <button class="ico" aria-label="New session" title="Start a new session" data-test-id="chat-new-session" @click="wf.resetChat()"><FontAwesomeIcon :icon="faRotateRight" /></button>
      <button class="ico" aria-label="Close chat" data-test-id="chat-close" @click="wf.chatOpen = false"><FontAwesomeIcon :icon="faXmark" /></button>
    </header>
    <div ref="list" class="lines" data-test-id="chat-messages">
      <p v-if="!wf.chatLines.length" class="empty">Send a message to run the workflow from its Chat Trigger.</p>
      <div v-for="(l, i) in wf.chatLines" :key="i" class="line" :class="l.role" :data-test-id="`chat-message-${l.role}`">{{ l.text }}</div>
      <div v-if="wf.chatBusy" class="line assistant typing" data-test-id="chat-typing">…</div>
    </div>
    <form class="in" @submit.prevent="send">
      <input v-model="text" placeholder="Type a message…" :disabled="wf.chatBusy" data-test-id="chat-input" autocomplete="off" />
      <button class="send" :disabled="wf.chatBusy || !text.trim()" aria-label="Send" data-test-id="chat-send"><FontAwesomeIcon :icon="faArrowUp" /></button>
    </form>
  </section>
</template>

<style scoped>
.chat { position: absolute; left: 50%; bottom: 72px; transform: translateX(-50%); width: min(560px, calc(100% - 48px)); height: 340px; display: flex; flex-direction: column; background: var(--background--surface); border: 1px solid var(--border-color--strong); border-radius: var(--radius--lg); box-shadow: var(--shadow--lg, 0 8px 32px #0006); z-index: 20; }
header { display: flex; align-items: center; gap: var(--spacing--2xs); padding: var(--spacing--xs) var(--spacing--sm); border-bottom: 1px solid var(--border-color); font-size: var(--font-size--sm); }
.grow { flex: 1; }
.ico { width: 26px; height: 26px; border-radius: var(--radius--xs); color: var(--text-color--subtle); transition: background-color var(--duration--snappy), color var(--duration--snappy); }
.ico:hover { background: var(--background--hover); color: var(--text-color); }
.lines { flex: 1; overflow: auto; padding: var(--spacing--sm); display: flex; flex-direction: column; gap: var(--spacing--2xs); }
.empty { margin: auto; color: var(--text-color--subtler); font-size: var(--font-size--sm); text-align: center; }
.line { max-width: 85%; padding: var(--spacing--2xs) var(--spacing--xs); border-radius: var(--radius--md); font-size: var(--font-size--sm); line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
.line.user { align-self: flex-end; background: var(--background--brand); color: var(--color--neutral-950); }
.line.assistant { align-self: flex-start; background: var(--background--hover); }
.line.error { align-self: flex-start; background: transparent; border: 1px solid var(--color--red-500, #e5484d); color: var(--color--red-400, #ff6b6b); }
.typing { animation: pulse 1s ease-in-out infinite; }
@keyframes pulse { 50% { opacity: 0.4; } }
.in { display: flex; gap: var(--spacing--2xs); padding: var(--spacing--xs); border-top: 1px solid var(--border-color); }
.in input { flex: 1; background: var(--background--base, transparent); border: 1px solid var(--border-color--strong); border-radius: var(--radius--full); padding: 0 var(--spacing--sm); height: 34px; outline: none; transition: border-color var(--duration--snappy); }
.in input:focus { border-color: var(--border-color--stronger); }
.send { width: 34px; height: 34px; border-radius: var(--radius--full); background: var(--background--brand); color: var(--color--neutral-950); transition: opacity var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.send:disabled { opacity: 0.45; } .send:not(:disabled):hover { transform: scale(1.08); }
</style>
