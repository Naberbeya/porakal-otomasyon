<script setup lang="ts">
import { computed } from 'vue';
import { Handle, Position } from '@vue-flow/core';
import { faPlus, faPlay, faPowerOff, faTrash, faEllipsis, faBolt, faCheck, faTriangleExclamation, faThumbtack, faFlask, faComments } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { getNodeType, isTrigger, outputsFor, subtitleFor } from '../../../nodes/registry';
import { iconFor } from './nodeIcons';
import { useWorkflowStore } from '../../stores/workflow';

const props = defineProps<{ id: string; selected?: boolean; data: { name: string; type: string; disabled?: boolean } }>();
const wf = useWorkflowStore();

const node = computed(() => wf.doc.nodes.find((n) => n.name === props.data.name));
const t = computed(() => getNodeType(props.data.type));
const outputs = computed(() => (node.value ? outputsFor(node.value) : t.value?.outputs ?? ['']));
const inputs = computed(() => t.value?.inputs ?? 1);
const trigger = computed(() => isTrigger(props.data.type));
const manual = computed(() => props.data.type === 'n8n-nodes-base.manualTrigger');
const status = computed(() => wf.statusOf(props.data.name));
const pinned = computed(() => wf.isPinned(props.data.name));
const connected = (i: number) => (wf.doc.connections[props.data.name]?.main?.[i]?.length ?? 0) > 0;
// Çok girişli/çıkışlı düğümlerde tutamaklar dikey olarak eşit dağıtılır.
const top = (i: number, n: number) => (n <= 1 ? '50%' : `${((i + 1) / (n + 1)) * 100}%`);
const aiInputs = computed(() => t.value?.aiInputs ?? []);
const aiOut = computed(() => t.value?.aiOutput);
const aiLeft = (i: number) => `${((i + 1) / (aiInputs.value.length + 1)) * 100}%`;
const aiConnected = (kind: string) => Object.values(wf.doc.connections).some((tt) => (tt[kind] ?? []).some((g) => g?.some((x) => x.node === props.data.name)));
const aiFull = (inp: { type: string; multiple?: boolean }) => aiConnected(inp.type) && !inp.multiple;
const subtitle = computed(() => (node.value ? subtitleFor(node.value) : ''));
</script>

<template>
  <div class="cn" :class="[{ selected, disabled: data.disabled, trigger, wide: aiInputs.length > 1, sub: !!aiOut }, `st-${status.kind}`]" data-test-id="canvas-node" :data-node-name="data.name" :data-node-type="data.type" :data-status="status.kind" @dblclick.stop="wf.openNdv(data.name)">
    <button v-if="manual" class="exec-pill nodrag nopan" :disabled="wf.running" data-test-id="execute-workflow-pill" @click.stop="wf.execute()">
      <FontAwesomeIcon :icon="faFlask" /> Execute workflow
    </button>
    <button v-if="data.type === 'n8n-nodes-base.chatTrigger'" class="exec-pill nodrag nopan" data-test-id="open-chat-pill" @click.stop="wf.chatOpen = !wf.chatOpen">
      <FontAwesomeIcon :icon="faComments" /> Open chat
    </button>
    <span v-if="trigger && !manual" class="bolt" aria-hidden="true"><FontAwesomeIcon :icon="faBolt" /></span>
    <div class="box">
      <FontAwesomeIcon :icon="iconFor(t?.icon ?? '')" class="ico" :style="{ color: t?.color }" />
      <span v-if="status.kind === 'running'" class="spin" aria-label="Running" />
      <span v-else-if="status.kind === 'success'" class="badge ok" data-test-id="canvas-node-status-success" aria-label="Success"><FontAwesomeIcon :icon="faCheck" /></span>
      <span v-else-if="status.kind === 'error'" class="badge err" data-test-id="canvas-node-status-error" aria-label="Error"><FontAwesomeIcon :icon="faTriangleExclamation" /></span>
      <span v-if="pinned" class="pin" data-test-id="canvas-node-status-pinned" aria-label="Pinned data"><FontAwesomeIcon :icon="faThumbtack" /></span>
    </div>

    <Handle v-for="i in inputs" :id="`inputs/main/${i - 1}`" :key="`in${i}`" type="target" :position="Position.Left" class="h in" :style="{ top: top(i - 1, inputs) }" />
    <template v-for="(label, i) in outputs" :key="`out${i}`">
      <Handle :id="`outputs/main/${i}`" type="source" :position="Position.Right" class="h out" :style="{ top: top(i, outputs.length) }" />
      <span v-if="label && outputs.length > 1" class="olabel" :style="{ top: top(i, outputs.length) }">{{ label }}</span>
      <div v-if="!connected(i)" class="stub" :style="{ top: top(i, outputs.length) }">
        <span class="line" />
        <button class="plus nodrag nopan" :aria-label="`Add node after ${data.name}`" data-test-id="canvas-node-output-plus" @click.stop="wf.openCreator(data.name, i)"><FontAwesomeIcon :icon="faPlus" /></button>
      </div>
    </template>

    <Handle v-if="aiOut" :id="`outputs/${aiOut}/0`" type="source" :position="Position.Top" class="h ai-out" style="left: 50%" />
    <template v-for="(inp, i) in aiInputs" :key="inp.type">
      <Handle :id="`inputs/${inp.type}/0`" type="target" :position="Position.Bottom" class="h ai-in" :style="{ left: aiLeft(i) }" />
      <span class="ai-label" :style="{ left: aiLeft(i) }">{{ inp.label }}<b v-if="inp.required"> *</b></span>
      <div v-if="!aiFull(inp)" class="ai-stub" :style="{ left: aiLeft(i) }">
        <span class="vline" />
        <button class="plus nodrag nopan" :aria-label="`Add ${inp.label} to ${data.name}`" :data-test-id="`canvas-node-ai-plus-${inp.type}`" @click.stop="wf.openCreator(undefined, 0, { parent: data.name, kind: inp.type })"><FontAwesomeIcon :icon="faPlus" /></button>
      </div>
    </template>

    <div class="label"><span class="name" data-test-id="canvas-node-name">{{ data.name }}</span><span v-if="subtitle" class="sub">{{ subtitle }}</span></div>

    <div class="toolbar nodrag nopan" data-test-id="canvas-node-toolbar">
      <button v-if="!aiOut" :disabled="wf.running" aria-label="Execute step" title="Execute step" data-test-id="canvas-node-execute" @click.stop="wf.execute(data.name)"><FontAwesomeIcon :icon="faPlay" /></button>
      <button aria-label="Deactivate" title="Deactivate (D)" @click.stop="wf.toggleDisabled([data.name])"><FontAwesomeIcon :icon="faPowerOff" /></button>
      <button aria-label="Delete" title="Delete" data-test-id="canvas-node-delete" @click.stop="wf.deleteNodes([data.name])"><FontAwesomeIcon :icon="faTrash" /></button>
      <button disabled aria-label="More"><FontAwesomeIcon :icon="faEllipsis" /></button>
    </div>
  </div>
</template>

<style scoped>
.cn { position: relative; width: 96px; height: 96px; }
.box { position: relative; width: 96px; height: 96px; display: flex; align-items: center; justify-content: center; background: var(--node--color--background); border: 2px solid var(--border-color--strong); border-radius: var(--radius--md); box-shadow: var(--shadow--xs); transition: border-color var(--duration--snappy), box-shadow var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.cn.wide { width: 200px; }
.cn.wide .box { width: 200px; }
.cn.sub { width: 72px; height: 72px; }
.cn.wide .label { top: -34px; }
.cn.sub .box { border-radius: 50%; width: 72px; height: 72px; }
.ai-label { position: absolute; top: calc(100% + 6px); transform: translateX(-50%); font-size: 10px; color: var(--text-color--subtler); white-space: nowrap; pointer-events: none; }
.ai-stub { position: absolute; top: calc(100% + 22px); transform: translateX(-50%); display: flex; flex-direction: column; align-items: center; }
.ai-stub .vline { width: 0; height: 18px; border-left: 2px dashed var(--border-color--stronger); }
:deep(.h.ai-in), :deep(.h.ai-out) { background: var(--color--purple-400, #a78bfa); border-color: var(--color--purple-400, #a78bfa); }
.trigger .box { border-radius: 36px 12px 12px 36px; }
.cn:hover .box { border-color: var(--border-color--stronger); }
.cn.selected .box { border-color: var(--canvas--color--selected); box-shadow: 0 0 0 4px var(--canvas--color--selected-transparent); }
.cn.st-success .box { border-color: var(--color--green-500, #22a559); }
.cn.st-error .box { border-color: var(--color--red-500, #e5484d); }
.cn.st-running .box { border-color: var(--node--border-color--running); background: var(--node--color--background--executing); }
.cn.st-pinned .box { border-color: var(--node--border-color--pinned); }
.cn.disabled .box { opacity: 0.5; filter: grayscale(1); }
.ico { font-size: 34px; }
.badge { position: absolute; right: 6px; bottom: 6px; font-size: 12px; animation: pop var(--duration--snappy) var(--easing--spring); }
.badge.ok { color: var(--color--green-500, #22a559); } .badge.err { color: var(--color--red-500, #e5484d); }
.pin { position: absolute; right: 6px; top: 6px; font-size: 12px; color: var(--node--border-color--pinned); transform: rotate(35deg); }
.spin { position: absolute; right: 8px; bottom: 8px; width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--color--pink-400); border-right-color: transparent; animation: spin 0.8s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
@keyframes pop { from { transform: scale(0.4); opacity: 0; } }
@media (prefers-reduced-motion: reduce) { .spin { animation-duration: 2s; } .badge { animation: none; } }
.exec-pill { position: absolute; right: calc(100% + 28px); top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 14px; border-radius: 9999px; background: var(--background--surface); border: 1px solid var(--border-color--strong); font-size: var(--font-size--sm); font-weight: var(--font-weight--medium); white-space: nowrap; box-shadow: var(--shadow--xs); transition: background-color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.exec-pill:hover:not(:disabled) { background: var(--background--hover); }
.exec-pill:active:not(:disabled) { transform: translateY(-50%) scale(0.96); }
.exec-pill:disabled { opacity: 0.5; }
.bolt { position: absolute; left: -22px; top: 50%; transform: translateY(-50%); color: var(--color--orange-400, #ff9a5c); font-size: 16px; }
.label { position: absolute; top: 102px; left: 50%; transform: translateX(-50%); width: 160px; text-align: center; font-size: var(--font-size--sm); font-weight: var(--font-weight--medium); line-height: 1.25; pointer-events: none; }
.sub { display: block; margin-top: 2px; font-size: var(--font-size--2xs); font-weight: var(--font-weight--regular); color: var(--text-color--subtler); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
:deep(.h) { width: 12px; height: 12px; background: var(--node--type-main--color); border: 2px solid var(--node--color--background); }
:deep(.h.in) { left: -6px; } :deep(.h.out) { right: -6px; }
.olabel { position: absolute; left: 106px; transform: translateY(-50%); font-size: var(--font-size--3xs); color: var(--text-color--subtler); }
.stub { position: absolute; left: 100%; transform: translateY(-50%); display: flex; align-items: center; margin-left: 6px; pointer-events: none; }
.line { width: 28px; height: 2px; background: var(--node--type-main--color); }
.plus { pointer-events: all; width: 22px; height: 22px; border-radius: var(--radius--3xs); border: 2px solid var(--node--type-main--color); background: var(--canvas--color--background); font-size: 11px; display: flex; align-items: center; justify-content: center; transition: border-color var(--duration--snappy), color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring); }
.plus:hover { border-color: var(--color--pink-500); color: var(--color--pink-500); transform: scale(1.12); }
.toolbar { position: absolute; bottom: calc(100% + 4px); left: 50%; transform: translateX(-50%); display: none; gap: 2px; padding: 3px; background: var(--background--surface); border: var(--border); border-radius: var(--radius--xs); box-shadow: var(--shadow--sm); }
.cn:hover .toolbar, .cn.selected .toolbar { display: flex; }
.toolbar button { width: 28px; height: 26px; border-radius: var(--radius--3xs); font-size: 12px; color: var(--text-color--subtle); }
.toolbar button:hover:not(:disabled) { background: var(--background--hover); color: var(--text-color); }
.toolbar button:disabled { opacity: 0.4; }
</style>
