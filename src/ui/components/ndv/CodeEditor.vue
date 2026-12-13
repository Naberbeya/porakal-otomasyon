<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { Compartment, EditorState } from '@codemirror/state';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, keymap, placeholder as cmPlaceholder, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { HighlightStyle, bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from '@codemirror/autocomplete';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { tags as t } from '@lezer/highlight';

// language: 'expression' → düz metin içinde {{ }} ifadeleri vurgulanır; 'javascript' → Code düğümü; 'json' → JSON alanları
const props = defineProps<{ modelValue: string; language: 'expression' | 'javascript' | 'json' | 'text'; readOnly?: boolean; placeholder?: string; minHeight?: number; testId?: string }>();
const emit = defineEmits<{ 'update:modelValue': [string]; blur: [] }>();
const host = ref<HTMLElement | null>(null);
let view: EditorView | null = null;
const lang = new Compartment();

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.operatorKeyword, t.modifier], color: 'var(--color--purple-400, #8f86ff)' },
  { tag: [t.string, t.special(t.string)], color: 'var(--color--green-500, #3aa76d)' },
  { tag: [t.number, t.bool, t.null], color: 'var(--color--orange-400, #e58a4a)' },
  { tag: [t.comment], color: 'var(--text-color--subtler)', fontStyle: 'italic' },
  { tag: [t.propertyName, t.function(t.variableName)], color: 'var(--color--blue-400, #4d8fe0)' },
  { tag: [t.definition(t.variableName)], color: 'var(--color--pink-500)' },
]);

const exprMatcher = new MatchDecorator({ regexp: /\{\{[\s\S]*?\}\}/g, decoration: Decoration.mark({ class: 'cm-expr' }) });
const exprPlugin = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(v: EditorView) { this.decorations = exprMatcher.createDeco(v); }
  update(u: ViewUpdate) { this.decorations = exprMatcher.updateDeco(u, this.decorations); }
}, { decorations: (p) => p.decorations });

const VARS = ['$json', '$binary', '$input', '$node', '$items', '$now', '$today', '$workflow', '$execution', '$env', '$vars', '$runIndex', '$itemIndex', '$prevNode', '$parameter', '$position', '$if', '$min', '$max', '$ifEmpty', 'DateTime', 'Duration'];
const MEMBERS: Record<string, string[]> = {
  $input: ['all()', 'first()', 'last()', 'item', 'params'],
  $workflow: ['id', 'name', 'active'], $execution: ['id', 'mode', 'resumeUrl'], $prevNode: ['name', 'outputIndex', 'runIndex'],
  $now: ['toFormat()', 'plus()', 'minus()', 'toISO()', 'year', 'month', 'day', 'hour', 'minute', 'second', 'weekday', 'startOf()', 'endOf()', 'diff()'],
  $today: ['toFormat()', 'plus()', 'minus()', 'toISO()', 'startOf()', 'endOf()'],
};
function complete(ctx: CompletionContext) {
  const dot = ctx.matchBefore(/\$[\w]+\.[\w]*$/);
  if (dot) {
    const [base, partial] = dot.text.split('.');
    const list = MEMBERS[base] ?? [];
    return { from: dot.to - partial.length, options: list.map((label) => ({ label, type: label.endsWith('()') ? 'function' : 'property' })), validFor: /^\w*$/ };
  }
  const w = ctx.matchBefore(/\$?[\w]*$/);
  if (!w || (w.from === w.to && !ctx.explicit)) return null;
  return { from: w.from, options: [...VARS.map((label) => ({ label, type: 'variable' })), { label: '$("Node name")', type: 'function', apply: '$("")' }], validFor: /^\$?\w*$/ };
}

const langExt = () => (props.language === 'javascript' ? javascript() : props.language === 'json' ? json() : []);

onMounted(() => {
  view = new EditorView({
    parent: host.value!,
    state: EditorState.create({
      doc: props.modelValue ?? '',
      extensions: [
        history(), indentOnInput(), bracketMatching(), closeBrackets(), syntaxHighlighting(highlight),
        keymap.of([...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap, ...completionKeymap, indentWithTab]),
        lang.of(langExt()),
        ...(props.language === 'expression' ? [exprPlugin, EditorView.lineWrapping] : []),
        autocompletion({ override: [complete], activateOnTyping: true }),
        ...(props.placeholder ? [cmPlaceholder(props.placeholder)] : []),
        EditorState.readOnly.of(!!props.readOnly), EditorView.editable.of(!props.readOnly),
        EditorView.updateListener.of((u) => { if (u.docChanged) emit('update:modelValue', u.state.doc.toString()); }),
        EditorView.domEventHandlers({ blur: () => { emit('blur'); } }),
      ],
    }),
  });
});
onBeforeUnmount(() => view?.destroy());
watch(() => props.modelValue, (v) => {
  if (view && v !== view.state.doc.toString()) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: v ?? '' } });
});
</script>

<template>
  <div ref="host" class="cm-host" :data-test-id="testId" :style="{ minHeight: (minHeight ?? 32) + 'px' }" />
</template>

<style scoped>
.cm-host { width: 100%; border: 1px solid var(--border-color); border-radius: var(--radius--xs); background: var(--color--background--light-3); transition: border-color var(--duration--snappy), box-shadow var(--duration--snappy); overflow: hidden; }
.cm-host:hover { border-color: var(--border-color--stronger); }
.cm-host:focus-within { border-color: var(--color--pink-400); box-shadow: 0 0 0 1px var(--color--pink-400); }
.cm-host :deep(.cm-editor) { font-size: var(--font-size--sm); background: transparent; }
.cm-host :deep(.cm-editor.cm-focused) { outline: none; }
.cm-host :deep(.cm-content) { font-family: 'Geist Mono', ui-monospace, monospace; padding: 6px 8px; caret-color: var(--text-color); user-select: text; }
.cm-host :deep(.cm-line) { padding: 0; }
.cm-host :deep(.cm-expr) { background: color-mix(in oklch, var(--color--green-500, #22a559) 22%, transparent); border-radius: 3px; color: var(--text-color); }
.cm-host :deep(.cm-placeholder) { color: var(--text-color--subtler); }
.cm-host :deep(.cm-tooltip) { background: var(--background--surface); border: 1px solid var(--border-color--strong); border-radius: var(--radius--xs); box-shadow: var(--shadow--md); }
.cm-host :deep(.cm-tooltip-autocomplete ul li[aria-selected]) { background: var(--background--hover); color: var(--text-color); }
.cm-host :deep(.cm-activeLine) { background: transparent; }
</style>
