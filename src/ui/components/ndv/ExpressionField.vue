<script setup lang="ts">
// "=…" değerleri için ifade alanı: CodeMirror (vurgu + otomatik tamamlama) ve altında canlı "Result" önizlemesi.
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import CodeEditor from './CodeEditor.vue';
import { useWorkflowStore } from '../../stores/workflow';

const props = defineProps<{ modelValue: string; nodeName: string; multiline?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [string] }>();
const wf = useWorkflowStore();
const text = computed({ get: () => props.modelValue.slice(1), set: (v: string) => emit('update:modelValue', '=' + v) });

const result = ref<{ ok: boolean; text: string; hint?: string } | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;
async function preview() {
  const mine = ++seq;
  if (!/\{\{[\s\S]*?\}\}/.test(text.value)) { result.value = null; return; }
  const r = await window.n8n.expression.preview({
    template: text.value, nodeName: props.nodeName,
    nodes: wf.doc.nodes.map((n) => ({ name: n.name, parameters: JSON.parse(JSON.stringify(n.parameters)) })),
    connections: JSON.parse(JSON.stringify(wf.doc.connections)), runData: JSON.parse(JSON.stringify(wf.runData)),
    workflow: { name: wf.doc.name },
  });
  if (mine !== seq) return;
  if (r.ok) result.value = { ok: true, text: r.value === undefined ? '[undefined]' : typeof r.value === 'string' ? r.value : JSON.stringify(r.value) };
  else result.value = { ok: false, text: r.message, hint: r.hasInput ? undefined : 'No input data yet — execute the previous nodes to see the result' };
}
watch([text, () => wf.runData], () => { clearTimeout(timer); timer = setTimeout(preview, 200); }, { immediate: true });
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="expr" data-test-id="expression-field">
    <CodeEditor v-model="text" language="expression" test-id="expression-editor" :min-height="multiline ? 72 : 32" />
    <div v-if="result" class="res" :class="{ bad: !result.ok }" data-test-id="expression-result">
      <span class="k">Result</span>
      <span class="v">{{ result.text }}</span>
      <span v-if="result.hint" class="h">{{ result.hint }}</span>
    </div>
  </div>
</template>

<style scoped>
.expr { display: flex; flex-direction: column; }
.res { display: flex; flex-wrap: wrap; gap: 6px; padding: 6px 8px; margin-top: -1px; border: 1px solid var(--border-color); border-top: 0; border-radius: 0 0 var(--radius--xs) var(--radius--xs); font-size: var(--font-size--xs); background: var(--color--background--light-2); }
.res .k { color: var(--text-color--subtler); font-weight: var(--font-weight--medium); }
.res .v { color: var(--color--green-500, #22a559); word-break: break-word; font-family: 'Geist Mono', monospace; }
.res.bad .v { color: var(--color--red-500, #e5484d); }
.res .h { flex-basis: 100%; color: var(--text-color--subtler); }
</style>
