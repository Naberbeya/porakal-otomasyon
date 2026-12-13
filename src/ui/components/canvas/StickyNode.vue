<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import MarkdownIt from 'markdown-it';
import { useWorkflowStore } from '../../stores/workflow';

const props = defineProps<{ id: string; selected?: boolean; data: { name: string; content: string; width: number; height: number; color?: number } }>();
const wf = useWorkflowStore();
// html: false → yapıştırılan JSON içindeki ham HTML çalıştırılmaz; markdown-it zararlı bağlantı şemalarını da reddeder.
const md = new MarkdownIt({ html: false, linkify: true, breaks: true });
const html = computed(() => md.render(props.data.content ?? ''));
const editing = ref(false);
const text = ref('');
const ta = ref<HTMLTextAreaElement | null>(null);

async function edit() {
  text.value = props.data.content ?? '';
  editing.value = true;
  await nextTick(); ta.value?.focus(); ta.value?.select();
}
async function done() {
  editing.value = false;
  if (text.value !== props.data.content) await wf.setParam(props.data.name, 'content', text.value);
}

// Sağ alt köşeden yeniden boyutlandırma
let start: { x: number; y: number; w: number; h: number } | null = null;
const live = ref<{ w: number; h: number } | null>(null);
function down(e: PointerEvent) {
  start = { x: e.clientX, y: e.clientY, w: props.data.width, h: props.data.height };
  (e.target as HTMLElement).setPointerCapture(e.pointerId);
}
function move(e: PointerEvent) {
  if (!start) return;
  // Tuval yakınlaştırmasına göre ölçek: görünür piksel farkı → tuval birimi
  const z = (document.querySelector('.vue-flow__transformationpane') as HTMLElement | null)?.style.transform.match(/scale\(([\d.]+)\)/)?.[1];
  const k = z ? Number(z) : 1;
  live.value = { w: Math.max(150, Math.round(start.w + (e.clientX - start.x) / k)), h: Math.max(80, Math.round(start.h + (e.clientY - start.y) / k)) };
}
async function up() {
  if (!start || !live.value) { start = null; return; }
  const { w, h } = live.value; start = null; live.value = null;
  await wf.setParam(props.data.name, 'width', w);
  await wf.setParam(props.data.name, 'height', h);
}
const size = computed(() => ({ width: `${live.value?.w ?? props.data.width}px`, height: `${live.value?.h ?? props.data.height}px` }));
const variant = computed(() => props.data.color ?? 1);
</script>

<template>
  <div class="sticky" :class="{ selected }" :style="size" :data-test-id="'sticky'" :data-node-name="data.name" @dblclick.stop="edit">
    <textarea v-if="editing" ref="ta" v-model="text" class="ta nodrag nopan nowheel" data-test-id="sticky-textarea" @blur="done" @keydown.esc.stop="done" />
    <!-- eslint-disable-next-line vue/no-v-html -->
    <div v-else class="md" v-html="html" />
    <span class="grip nodrag nopan" @pointerdown.stop="down" @pointermove="move" @pointerup="up" />
  </div>
</template>

<style scoped>
.sticky { position: relative; padding: var(--spacing--sm); overflow: hidden; border-radius: var(--radius--2xs); color: var(--sticky--color--text); background: v-bind("`var(--sticky--color--background${variant === 1 ? '' : '--variant-' + variant})`"); border: 1px solid v-bind("`var(--sticky--border-color${variant === 1 ? '' : '--variant-' + variant})`"); font-size: var(--font-size--sm); line-height: 1.4; user-select: text; }
.sticky.selected { box-shadow: 0 0 0 3px var(--canvas--color--selected-transparent); }
.md :deep(h1), .md :deep(h2), .md :deep(h3) { margin: 0 0 var(--spacing--2xs); line-height: 1.25; }
.md :deep(h2) { font-size: var(--font-size--lg); } .md :deep(h1) { font-size: var(--font-size--xl); }
.md :deep(p) { margin: 0 0 var(--spacing--2xs); }
.md :deep(a) { color: var(--color--purple-300); text-decoration: underline; }
.md :deep(code) { padding: 1px 4px; border-radius: var(--radius--4xs); background: var(--sticky--code--color--background); color: var(--sticky--code--color--text); font-family: 'Geist Mono', monospace; }
.ta { width: 100%; height: 100%; resize: none; background: transparent; border: 0; outline: none; color: inherit; font: inherit; }
.grip { position: absolute; right: 0; bottom: 0; width: 16px; height: 16px; cursor: nwse-resize; background: linear-gradient(135deg, transparent 50%, var(--color--white-alpha-400) 50%, var(--color--white-alpha-400) 60%, transparent 60%, transparent 75%, var(--color--white-alpha-400) 75%, var(--color--white-alpha-400) 85%, transparent 85%); }
</style>
