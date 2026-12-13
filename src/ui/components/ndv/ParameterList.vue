<script setup lang="ts">
import { type PropDef, isVisible } from '../../../nodes/properties';
import ParameterItem from './ParameterItem.vue';

const props = defineProps<{ defs: PropDef[]; values: Record<string, unknown>; root: Record<string, unknown>; nodeName: string }>();
const emit = defineEmits<{ 'update:values': [Record<string, unknown>] }>();
// Görünürlük kuralları geçerli değerlere (eksikse varsayılana) bakar
const effective = () => Object.fromEntries(props.defs.map((d) => [d.name, props.values[d.name] ?? d.default]));
const visible = () => props.defs.filter((d) => isVisible(d, effective(), props.root));
function change(name: string, v: unknown) { emit('update:values', { ...props.values, [name]: v }); }
</script>

<template>
  <div class="plist">
    <ParameterItem v-for="d in visible()" :key="d.name" :def="d" :model-value="values[d.name]" :root="root" :node-name="nodeName" @update:model-value="change(d.name, $event)" />
  </div>
</template>

<style scoped>
.plist { display: flex; flex-direction: column; gap: var(--spacing--sm); }
</style>
