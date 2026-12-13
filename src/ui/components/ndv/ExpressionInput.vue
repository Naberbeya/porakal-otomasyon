<script setup lang="ts">
// Tek satırlık değer girişi: düz metin ya da "=" ile başlayan ifade. "{{" yazılırsa otomatik ifade kipine geçer.
import { computed } from 'vue';
import ExpressionField from './ExpressionField.vue';

const props = defineProps<{ modelValue: string; nodeName: string; placeholder?: string; testId?: string }>();
const emit = defineEmits<{ 'update:modelValue': [string] }>();
const isExpr = computed(() => props.modelValue.startsWith('='));
function onInput(e: Event) {
  const v = (e.target as HTMLInputElement).value;
  emit('update:modelValue', v.includes('{{') ? '=' + v : v);
}
</script>

<template>
  <ExpressionField v-if="isExpr" :model-value="modelValue" :node-name="nodeName" @update:model-value="emit('update:modelValue', $event)" />
  <input v-else class="input full" type="text" :value="modelValue" :placeholder="placeholder" :data-test-id="testId" @input="onInput">
</template>
