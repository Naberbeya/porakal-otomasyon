<script setup lang="ts">
// If / Filter / Switch koşul düzenleyici (n8n "filter" parametresi).
import { computed } from 'vue';
import { faPlus, faXmark } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { SINGLE_VALUE_OPERATIONS, type FilterCondition, type FilterParameter, type FilterType } from '../../../engine/filter';
import ExpressionInput from './ExpressionInput.vue';

const props = defineProps<{ modelValue: FilterParameter; nodeName: string; loose?: Record<string, unknown> }>();
const emit = defineEmits<{ 'update:modelValue': [FilterParameter] }>();

const OPS: Record<FilterType, Array<[string, string]>> = {
  string: [['exists', 'exists'], ['notExists', 'does not exist'], ['empty', 'is empty'], ['notEmpty', 'is not empty'], ['equals', 'is equal to'], ['notEquals', 'is not equal to'], ['contains', 'contains'], ['notContains', 'does not contain'], ['startsWith', 'starts with'], ['notStartsWith', 'does not start with'], ['endsWith', 'ends with'], ['notEndsWith', 'does not end with'], ['regex', 'matches regex'], ['notRegex', 'does not match regex']],
  number: [['exists', 'exists'], ['notExists', 'does not exist'], ['equals', 'is equal to'], ['notEquals', 'is not equal to'], ['gt', 'is greater than'], ['lt', 'is less than'], ['gte', 'is greater than or equal to'], ['lte', 'is less than or equal to']],
  dateTime: [['exists', 'exists'], ['notExists', 'does not exist'], ['equals', 'is equal to'], ['notEquals', 'is not equal to'], ['after', 'is after'], ['before', 'is before'], ['afterOrEquals', 'is after or equal to'], ['beforeOrEquals', 'is before or equal to']],
  boolean: [['exists', 'exists'], ['notExists', 'does not exist'], ['true', 'is true'], ['false', 'is false'], ['equals', 'is equal to'], ['notEquals', 'is not equal to']],
  array: [['exists', 'exists'], ['notExists', 'does not exist'], ['contains', 'contains'], ['notContains', 'does not contain'], ['lengthEquals', 'length equal to'], ['lengthNotEquals', 'length not equal to'], ['lengthGt', 'length greater than'], ['lengthLt', 'length less than'], ['lengthGte', 'length greater than or equal to'], ['lengthLte', 'length less than or equal to'], ['empty', 'is empty'], ['notEmpty', 'is not empty']],
  object: [['exists', 'exists'], ['notExists', 'does not exist'], ['empty', 'is empty'], ['notEmpty', 'is not empty']],
};
const TYPE_LABEL: Record<FilterType, string> = { string: 'String', number: 'Number', dateTime: 'Date & Time', boolean: 'Boolean', array: 'Array', object: 'Object' };

const f = computed<FilterParameter>(() => props.modelValue ?? { conditions: [], combinator: 'and' });
const emitF = (next: FilterParameter) => emit('update:modelValue', next);
const setCond = (i: number, patch: Partial<FilterCondition>) => emitF({ ...f.value, conditions: f.value.conditions.map((c, k) => (k === i ? { ...c, ...patch } : c)) });
const add = () => emitF({ ...f.value, conditions: [...f.value.conditions, { leftValue: '', rightValue: '', operator: { type: 'string', operation: 'equals' } }] });
const remove = (i: number) => emitF({ ...f.value, conditions: f.value.conditions.filter((_, k) => k !== i) });
const setOp = (i: number, v: string) => { const [type, operation] = v.split(':'); setCond(i, { operator: { type: type as FilterType, operation } }); };
const opValue = (c: FilterCondition) => `${c.operator.type}:${c.operator.operation}`;
const single = (c: FilterCondition) => SINGLE_VALUE_OPERATIONS.has(c.operator.operation);
const strict = computed(() => (f.value.options?.typeValidation ?? 'strict') === 'strict');
const setStrict = (on: boolean) => emitF({ ...f.value, options: { ...(f.value.options ?? {}), typeValidation: on ? 'strict' : 'loose' } });
</script>

<template>
  <div class="filter" data-test-id="filter-conditions">
    <template v-for="(c, i) in f.conditions" :key="i">
      <div v-if="i > 0" class="comb">
        <select class="select mini" :value="f.combinator" data-test-id="filter-combinator" @change="emitF({ ...f, combinator: ($event.target as HTMLSelectElement).value as 'and' | 'or' })">
          <option value="and">AND</option><option value="or">OR</option>
        </select>
      </div>
      <div class="cond" data-test-id="filter-condition">
        <div class="l"><ExpressionInput :model-value="String(c.leftValue ?? '')" :node-name="nodeName" placeholder="value1" test-id="filter-left" @update:model-value="setCond(i, { leftValue: $event })" /></div>
        <select class="select op" :value="opValue(c)" data-test-id="filter-operator" @change="setOp(i, ($event.target as HTMLSelectElement).value)">
          <optgroup v-for="(ops, type) in OPS" :key="type" :label="TYPE_LABEL[type as FilterType]">
            <option v-for="[op, label] in ops" :key="op" :value="`${type}:${op}`">{{ label }}</option>
          </optgroup>
        </select>
        <div v-if="!single(c)" class="r"><ExpressionInput :model-value="String(c.rightValue ?? '')" :node-name="nodeName" placeholder="value2" test-id="filter-right" @update:model-value="setCond(i, { rightValue: $event })" /></div>
        <button class="icon-x" aria-label="Remove condition" @click="remove(i)"><FontAwesomeIcon :icon="faXmark" /></button>
      </div>
    </template>
    <button class="btn-dashed" data-test-id="filter-add-condition" @click="add"><FontAwesomeIcon :icon="faPlus" /> Add condition</button>
    <div class="bool"><button class="switch" role="switch" :aria-checked="!strict" aria-label="Convert types where required" data-test-id="filter-loose" @click="setStrict(!strict)" /><label class="field-label">Convert types where required</label></div>
  </div>
</template>

<style scoped>
.filter { display: flex; flex-direction: column; gap: var(--spacing--2xs); }
.cond { display: grid; grid-template-columns: minmax(0, 1fr) 150px minmax(0, 1fr) 26px; gap: var(--spacing--3xs); align-items: start; padding: var(--spacing--2xs); border: 1px solid var(--border-color); border-radius: var(--radius--xs); }
.cond .op { grid-column: 2; } .cond .l { grid-column: 1; } .cond .r { grid-column: 3; }
.comb { display: flex; }
.select.mini { width: 74px; height: 26px; font-size: var(--font-size--xs); }
.bool { display: flex; align-items: center; gap: var(--spacing--xs); min-height: 28px; margin-top: var(--spacing--3xs); }
@container (max-width: 520px) { .cond { grid-template-columns: 1fr 26px; } .cond .op, .cond .l, .cond .r { grid-column: 1; } }
</style>
