<script setup lang="ts">
import { computed } from 'vue';
import { faPlus, faXmark, faCircleInfo } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { isVisible, type FixedGroup, type PropDef, type PropOption } from '../../../nodes/properties';
import CodeEditor from './CodeEditor.vue';
import ExpressionField from './ExpressionField.vue';
import FilterEditor from './FilterEditor.vue';
import AssignmentEditor from './AssignmentEditor.vue';
import ParameterList from './ParameterList.vue';

const props = defineProps<{ def: PropDef; modelValue: unknown; root: Record<string, unknown>; nodeName: string; bare?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [unknown] }>();

const clone = <T,>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const value = computed(() => (props.modelValue === undefined ? clone(props.def.default) : props.modelValue));
const isExpr = computed(() => typeof props.modelValue === 'string' && props.modelValue.startsWith('='));
const canExpr = computed(() => !props.def.noDataExpression && ['string', 'number', 'boolean', 'options', 'json', 'dateTime'].includes(props.def.type));
const set = (v: unknown) => emit('update:modelValue', v);
const opts = computed(() => (props.def.options ?? []) as PropOption[]);

function toExpression() { set('=' + (value.value === undefined || value.value === null ? '' : typeof value.value === 'object' ? JSON.stringify(value.value, null, 2) : String(value.value))); }
function toFixed() {
  const raw = String(props.modelValue ?? '').slice(1);
  const d = props.def;
  if (d.type === 'number') { const n = Number(raw); set(Number.isNaN(n) ? d.default : n); }
  else if (d.type === 'boolean') set(raw === 'true');
  else if (d.type === 'options') set(opts.value.find((o) => String(o.value) === raw)?.value ?? d.default);
  else set(raw);
}

// collection: eklenen alt alanlar
const subDefs = computed(() => (props.def.type === 'collection' ? ((props.def.options ?? []) as PropDef[]).filter((d) => isVisible(d, objValue.value, props.root)) : []));
const objValue = computed(() => (value.value && typeof value.value === 'object' && !Array.isArray(value.value) ? (value.value as Record<string, unknown>) : {}));
const added = computed(() => subDefs.value.filter((d) => d.name in objValue.value));
const available = computed(() => subDefs.value.filter((d) => !(d.name in objValue.value)));
function addSub(name: string) {
  const d = subDefs.value.find((x) => x.name === name);
  if (d) set({ ...objValue.value, [name]: clone(d.default) });
}
const removeSub = (name: string) => { const { [name]: _drop, ...rest } = objValue.value; void _drop; set(rest); };
const setSub = (name: string, v: unknown) => set({ ...objValue.value, [name]: v });

// fixedCollection
const groups = computed(() => (props.def.type === 'fixedCollection' ? ((props.def.options ?? []) as FixedGroup[]) : []));
const multiple = computed(() => !!props.def.typeOptions?.multipleValues);
const fixedObj = computed(() => objValue.value);
const entries = (g: FixedGroup): Array<Record<string, unknown>> => { const v = fixedObj.value[g.name]; return Array.isArray(v) ? (v as Array<Record<string, unknown>>) : v && typeof v === 'object' ? [v as Record<string, unknown>] : []; };
function defaultsOf(g: FixedGroup) { return Object.fromEntries(g.values.filter((x) => x.default !== undefined && x.type !== 'notice').map((x) => [x.name, clone(x.default)])); }
function addEntry(g: FixedGroup) { set({ ...fixedObj.value, [g.name]: multiple.value ? [...entries(g), defaultsOf(g)] : defaultsOf(g) }); }
function setEntry(g: FixedGroup, i: number, v: Record<string, unknown>) {
  const list = entries(g).map((e, k) => (k === i ? v : e));
  set({ ...fixedObj.value, [g.name]: multiple.value ? list : list[0] });
}
function removeEntry(g: FixedGroup, i: number) {
  const list = entries(g).filter((_, k) => k !== i);
  if (list.length) set({ ...fixedObj.value, [g.name]: multiple.value ? list : list[0] });
  else { const { [g.name]: _d, ...rest } = fixedObj.value; void _d; set(rest); }
}

const multiSel = computed(() => (Array.isArray(value.value) ? (value.value as unknown[]) : []));
const toggleMulti = (v: unknown) => set(multiSel.value.includes(v) ? multiSel.value.filter((x) => x !== v) : [...multiSel.value, v]);
const numInput = (e: Event) => { const t = (e.target as HTMLInputElement).value; set(t === '' ? '' : Number(t)); };
</script>

<template>
  <div class="field" :data-test-id="`parameter-input-${def.name}`">
    <div v-if="def.type === 'notice'" class="notice"><FontAwesomeIcon :icon="faCircleInfo" /> <span>{{ def.displayName }}</span></div>
    <template v-else>
      <div v-if="!bare && def.type !== 'boolean'" class="label-row">
        <label class="field-label">{{ def.displayName }}<span v-if="def.required" class="req">*</span></label>
        <div v-if="canExpr" class="mode" role="tablist" aria-label="Value mode">
          <button :class="{ on: !isExpr }" role="tab" :aria-selected="!isExpr" data-test-id="parameter-mode-fixed" @click="isExpr && toFixed()">Fixed</button>
          <button :class="{ on: isExpr }" role="tab" :aria-selected="isExpr" data-test-id="parameter-mode-expression" @click="!isExpr && toExpression()">Expression</button>
        </div>
      </div>

      <!-- İfade kipi -->
      <ExpressionField v-if="canExpr && isExpr" :model-value="String(modelValue)" :node-name="nodeName" :multiline="def.type === 'json' || (def.typeOptions?.rows ?? 1) > 1" @update:model-value="set" />

      <!-- Sabit değerler -->
      <template v-else>
        <template v-if="def.type === 'string'">
          <CodeEditor v-if="def.typeOptions?.editor === 'code'" :model-value="String(value ?? '')" language="javascript" :min-height="(def.typeOptions?.rows ?? 8) * 20" test-id="code-editor" @update:model-value="set" />
          <textarea v-else-if="(def.typeOptions?.rows ?? 1) > 1" class="textarea" :rows="def.typeOptions?.rows" :value="String(value ?? '')" :placeholder="def.placeholder" @input="set(($event.target as HTMLTextAreaElement).value)" />
          <input v-else class="input full" :type="def.typeOptions?.password ? 'password' : 'text'" :value="String(value ?? '')" :placeholder="def.placeholder" :data-test-id="`input-${def.name}`" @input="set(($event.target as HTMLInputElement).value)">
        </template>
        <input v-else-if="def.type === 'number'" class="input full" type="number" :min="def.typeOptions?.minValue" :max="def.typeOptions?.maxValue" :value="value as number" :data-test-id="`input-${def.name}`" @input="numInput">
        <input v-else-if="def.type === 'dateTime'" class="input full" type="text" :value="String(value ?? '')" placeholder="YYYY-MM-DDTHH:mm:ss" @input="set(($event.target as HTMLInputElement).value)">
        <div v-else-if="def.type === 'boolean'" class="bool">
          <button class="switch" role="switch" :aria-checked="!!value && !isExpr" :aria-label="def.displayName" :data-test-id="`switch-${def.name}`" @click="set(!value)" />
          <label class="field-label">{{ def.displayName }}</label>
        </div>
        <select v-else-if="def.type === 'options'" class="select" :value="String(value)" :data-test-id="`select-${def.name}`" @change="set(opts.find((o) => String(o.value) === ($event.target as HTMLSelectElement).value)?.value)">
          <option v-for="o in opts" :key="String(o.value)" :value="String(o.value)" :title="o.description">{{ o.name }}</option>
        </select>
        <div v-else-if="def.type === 'multiOptions'" class="multi">
          <label v-for="o in opts" :key="String(o.value)" class="chk"><input type="checkbox" :checked="multiSel.includes(o.value)" @change="toggleMulti(o.value)"> {{ o.name }}</label>
        </div>
        <CodeEditor v-else-if="def.type === 'json'" :model-value="String(value ?? '')" language="json" :min-height="(def.typeOptions?.rows ?? 4) * 20" @update:model-value="set" />

        <FilterEditor v-else-if="def.type === 'filter'" :model-value="value as never" :node-name="nodeName" :loose="root" @update:model-value="set" />
        <AssignmentEditor v-else-if="def.type === 'assignmentCollection'" :model-value="value as never" :node-name="nodeName" @update:model-value="set" />

        <!-- collection: "Add option" -->
        <div v-else-if="def.type === 'collection'" class="coll">
          <div v-for="d in added" :key="d.name" class="sub">
            <button class="icon-x del" :aria-label="`Remove ${d.displayName}`" @click="removeSub(d.name)"><FontAwesomeIcon :icon="faXmark" /></button>
            <ParameterItem :def="d" :model-value="objValue[d.name]" :root="root" :node-name="nodeName" @update:model-value="setSub(d.name, $event)" />
          </div>
          <select v-if="available.length" class="select add" :value="''" :data-test-id="`collection-add-${def.name}`" @change="addSub(($event.target as HTMLSelectElement).value); ($event.target as HTMLSelectElement).value = ''">
            <option value="" disabled>{{ def.placeholder ?? 'Add option' }}</option>
            <option v-for="d in available" :key="d.name" :value="d.name">{{ d.displayName }}</option>
          </select>
          <p v-else-if="!added.length" class="hint">No properties</p>
        </div>

        <!-- fixedCollection -->
        <div v-else-if="def.type === 'fixedCollection'" class="coll">
          <template v-for="g in groups" :key="g.name">
            <div v-for="(e, i) in entries(g)" :key="i" class="sub entry" :data-test-id="`fixed-entry-${g.name}`">
              <button class="icon-x del" :aria-label="`Remove ${g.displayName}`" @click="removeEntry(g, i)"><FontAwesomeIcon :icon="faXmark" /></button>
              <ParameterList :defs="g.values" :values="e" :root="root" :node-name="nodeName" @update:values="setEntry(g, i, $event)" />
            </div>
            <button v-if="multiple || !entries(g).length" class="btn-dashed" :data-test-id="`fixed-add-${g.name}`" @click="addEntry(g)"><FontAwesomeIcon :icon="faPlus" /> {{ def.placeholder ?? `Add ${g.displayName}` }}</button>
          </template>
        </div>
      </template>
      <p v-if="def.description && def.type !== 'boolean' && !bare" class="hint">{{ def.description }}</p>
      <p v-else-if="def.type === 'boolean' && def.description" class="hint">{{ def.description }}</p>
    </template>
  </div>
</template>

<style scoped>
.label-row { display: flex; align-items: center; justify-content: space-between; min-height: 22px; }
.mode { display: none; gap: 0; padding: 2px; border-radius: var(--radius--2xs); background: var(--color--background--light-2); }
.field:hover > .label-row > .mode, .field:focus-within > .label-row > .mode { display: inline-flex; }
.mode button { height: 20px; padding: 0 8px; border-radius: var(--radius--3xs); font-size: var(--font-size--2xs); color: var(--text-color--subtle); }
.mode button.on { background: var(--background--surface); color: var(--text-color); box-shadow: var(--shadow--xs); }
.notice { display: flex; gap: 8px; padding: var(--spacing--xs); border-radius: var(--radius--xs); background: var(--color--background--light-2); font-size: var(--font-size--sm); line-height: 1.4; color: var(--text-color--subtle); }
.bool { display: flex; align-items: center; gap: var(--spacing--xs); min-height: 28px; }
.multi { display: flex; flex-wrap: wrap; gap: 4px 12px; }
.chk { display: inline-flex; align-items: center; gap: 6px; font-size: var(--font-size--sm); }
.coll { display: flex; flex-direction: column; gap: var(--spacing--xs); }
.sub { position: relative; padding: var(--spacing--xs); padding-top: var(--spacing--sm); border-left: 2px solid var(--border-color); }
.entry { background: color-mix(in oklch, var(--color--background--light-2) 50%, transparent); border: 1px solid var(--border-color); border-radius: var(--radius--xs); border-left-width: 2px; }
.del { position: absolute; right: 4px; top: 4px; z-index: 1; opacity: 0; transition: opacity var(--duration--snappy); }
.sub:hover > .del { opacity: 1; }
.select.add { color: var(--text-color--subtle); }
</style>
