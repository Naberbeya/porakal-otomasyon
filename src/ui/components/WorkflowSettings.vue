<script setup lang="ts">
// Workflow settings: şimdilik yalnız "Error workflow" (başka bir iş akışının Error Trigger'ını çalıştırır).
import { onMounted, ref } from 'vue';
import { faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useAppStore } from '../stores/app';
import { useWorkflowStore } from '../stores/workflow';

const emit = defineEmits<{ close: [] }>();
const app = useAppStore();
const wf = useWorkflowStore();
const candidates = ref<Array<{ id: string; name: string }>>([]);
const loading = ref(true);

onMounted(async () => {
  const others = app.workflows.filter((w) => w.id !== wf.id);
  const full = await Promise.all(others.map((w) => window.n8n.workflows.get(w.id)));
  candidates.value = full.filter((w): w is NonNullable<typeof w> => !!w && w.nodes.some((n) => n.type === 'n8n-nodes-base.errorTrigger' && !n.disabled)).map((w) => ({ id: w.id, name: w.name }));
  loading.value = false;
});

const current = () => (typeof wf.doc.settings.errorWorkflow === 'string' ? wf.doc.settings.errorWorkflow : '');
function choose(v: string) { void wf.commit((d) => { if (v) d.settings.errorWorkflow = v; else delete d.settings.errorWorkflow; }); }
</script>

<template>
  <div class="overlay" data-test-id="workflow-settings-modal" @mousedown.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section class="modal" role="dialog" aria-label="Workflow settings" tabindex="-1">
      <header><h2>Workflow settings</h2><button class="icon-x" aria-label="Close" @click="emit('close')"><FontAwesomeIcon :icon="faXmark" /></button></header>
      <div class="body">
        <label class="field-label" for="error-workflow">Error workflow</label>
        <select id="error-workflow" class="select" :value="current()" :disabled="loading" data-test-id="workflow-settings-error-workflow" @change="choose(($event.target as HTMLSelectElement).value)">
          <option value="">No workflow</option>
          <option v-for="c in candidates" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
        <p class="hint">Workflow to run if the execution of this workflow fails. It must start with an Error Trigger node. Applies to published (production) runs.</p>
        <p v-if="!loading && !candidates.length" class="hint" data-test-id="workflow-settings-none">No other workflow has an Error Trigger node yet.</p>
      </div>
    </section>
  </div>
</template>

<style scoped>
.overlay { position: absolute; inset: 0; z-index: 60; display: flex; align-items: center; justify-content: center; background: color-mix(in oklch, var(--canvas--color--background) 55%, transparent); backdrop-filter: blur(2px); }
.modal { width: min(480px, calc(100% - 32px)); background: var(--background--surface); border: var(--border); border-radius: var(--radius--md); box-shadow: var(--shadow--xl); outline: none; }
header { display: flex; align-items: center; justify-content: space-between; padding: var(--spacing--sm) var(--spacing--sm) 0; }
h2 { font-size: var(--font-size--lg); font-weight: var(--font-weight--medium); }
.body { display: flex; flex-direction: column; gap: var(--spacing--2xs); padding: var(--spacing--sm); }
</style>
