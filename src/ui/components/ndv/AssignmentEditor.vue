<script setup lang="ts">
// Edit Fields (Set) "Fields to Set": ad, tür, değer satırları. Biçim n8n'in assignmentCollection değeridir.
import { computed } from 'vue';
import { faPlus, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import ExpressionInput from './ExpressionInput.vue';

interface Assignment { id: string; name: string; value: unknown; type: string }
const props = defineProps<{ modelValue: { assignments?: Assignment[] }; nodeName: string }>();
const emit = defineEmits<{ 'update:modelValue': [{ assignments: Assignment[] }] }>();
const list = computed(() => props.modelValue?.assignments ?? []);
const put = (a: Assignment[]) => emit('update:modelValue', { assignments: a });
const patch = (i: number, p: Partial<Assignment>) => put(list.value.map((x, k) => (k === i ? { ...x, ...p } : x)));
const add = () => put([...list.value, { id: crypto.randomUUID(), name: '', value: '', type: 'string' }]);
const remove = (i: number) => put(list.value.filter((_, k) => k !== i));
const TYPES = [['string', 'String'], ['number', 'Number'], ['boolean', 'Boolean'], ['array', 'Array'], ['object', 'Object']];
const text = (v: unknown) => (typeof v === 'string' ? v : v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
// Tür değişince değeri mevcut metinden korur; değer her zaman dizge olarak girilir, çalıştırıcı türe çevirir (n8n gibi).
</script>

<template>
  <div class="assign" data-test-id="assignment-collection">
    <div v-for="(a, i) in list" :key="a.id ?? i" class="row" data-test-id="assignment">
      <button class="icon-x del" aria-label="Remove field" @click="remove(i)"><FontAwesomeIcon :icon="faXmark" /></button>
      <input class="input full name" type="text" :value="a.name" placeholder="name" data-test-id="assignment-name" @input="patch(i, { name: ($event.target as HTMLInputElement).value })">
      <select class="select type" :value="a.type" data-test-id="assignment-type" @change="patch(i, { type: ($event.target as HTMLSelectElement).value })">
        <option v-for="[v, l] in TYPES" :key="v" :value="v">{{ l }}</option>
      </select>
      <ExpressionInput class="val" :model-value="text(a.value)" :node-name="nodeName" placeholder="value" test-id="assignment-value" @update:model-value="patch(i, { value: a.type === 'boolean' && !$event.startsWith('=') ? $event === 'true' : $event })" />
    </div>
    <div class="drop"><span>Drag input fields here</span> <span class="or">or</span> <button class="btn-dashed add" data-test-id="assignment-add" @click="add"><FontAwesomeIcon :icon="faPlus" /> Add Field</button></div>
  </div>
</template>

<style scoped>
.assign { display: flex; flex-direction: column; gap: var(--spacing--xs); }
.row { position: relative; display: flex; flex-direction: column; gap: 2px; padding: 0; border: 1px solid var(--border-color); border-radius: var(--radius--xs); overflow: visible; }
.row > * { border-radius: 0; }
.row .name { border: 0; border-bottom: 1px solid var(--border-color); border-radius: var(--radius--xs) var(--radius--xs) 0 0; }
.row .type { border: 0; border-bottom: 1px solid var(--border-color); }
.row .val :deep(.input) { border: 0; border-radius: 0 0 var(--radius--xs) var(--radius--xs); }
.row .val :deep(.cm-host) { border: 0; border-radius: 0 0 var(--radius--xs) var(--radius--xs); }
.del { position: absolute; right: 6px; top: 3px; z-index: 2; opacity: 0; transition: opacity var(--duration--snappy); }
.row:hover .del { opacity: 1; }
.drop { display: flex; align-items: center; justify-content: center; gap: var(--spacing--xs); padding: var(--spacing--md); border: 1px dashed var(--border-color--stronger); border-radius: var(--radius--sm); font-size: var(--font-size--sm); color: var(--text-color--subtle); }
.or { color: var(--text-color--subtler); }
.add { min-height: 28px; }
</style>
