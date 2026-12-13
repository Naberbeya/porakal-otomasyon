<script setup lang="ts">
import { computed } from 'vue';
import { faCalendar, faChevronDown } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useAppStore } from '../stores/app';

const app = useAppStore();
const range = computed(() => {
  const end = new Date(); const start = new Date(end.getTime() - 7 * 86400000);
  const f = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return `${f(start)} - ${f(end)}, ${end.getFullYear()}`;
});
const cells = computed(() => [
  { name: 'Prod. executions', value: String(app.stats.prodExecutions), on: true },
  { name: 'Failed prod. executions', value: String(app.stats.failedProdExecutions) },
  { name: 'Failure rate', value: `${app.stats.failureRate}%` },
  { name: 'Time saved', value: '--' },
  { name: 'Run time (avg.)', value: `${Math.round(app.stats.runTimeAvgMs / 100) / 10}s` },
]);
</script>

<template>
  <div class="page" data-test-id="insights-page">
    <div class="page-inner">
      <h1 class="title">Insights</h1>
      <div class="filters">
        <span class="select">All projects <FontAwesomeIcon :icon="faChevronDown" /></span>
        <span class="date"><FontAwesomeIcon :icon="faCalendar" />{{ range }}</span>
      </div>
      <section class="card">
        <div class="cells">
          <div v-for="c in cells" :key="c.name" class="cell" :class="{ on: c.on }">
            <span class="name">{{ c.name }}</span><span class="last">Last 7 days</span><span class="val">{{ c.value }}</span>
          </div>
        </div>
        <div class="chart">
          <h2>Breakdown by day</h2>
          <div class="legend"><span><i class="dot ok" />Successful</span><span><i class="dot bad" />Failed</span></div>
          <svg viewBox="0 0 760 220" class="svg" role="img" aria-label="Executions per day: no data">
            <g stroke="var(--border-color)" stroke-width="1"><line x1="40" x2="760" y1="20" y2="20" /><line x1="40" x2="760" y1="110" y2="110" /><line x1="40" x2="760" y1="200" y2="200" /></g>
            <g fill="var(--text-color--subtler)" font-size="12"><text x="0" y="24">1,0</text><text x="0" y="114">0,5</text><text x="0" y="204">0</text></g>
          </svg>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.title { font-size: var(--font-size--xl); font-weight: var(--font-weight--medium); }
.filters { display: flex; gap: var(--spacing--xs); margin-top: var(--spacing--sm); }
.select, .date { display: inline-flex; align-items: center; gap: var(--spacing--2xs); height: 32px; padding: 0 var(--spacing--xs); border: 1px solid var(--border-color); border-radius: var(--radius--xs); font-size: var(--font-size--sm); }
.date { white-space: nowrap; flex: none; border-radius: var(--radius--full); background: var(--background--surface); padding: 0 var(--spacing--sm); }
.card { margin-top: var(--spacing--md); background: var(--background--surface); border: var(--border); border-radius: var(--radius--2xs); overflow: hidden; }
.cells { display: flex; border-bottom: var(--border); }
.cell { flex: 1; display: flex; flex-direction: column; gap: var(--spacing--4xs); padding: var(--spacing--md); border-left: var(--border); border-bottom: 2px solid transparent; }
.cell:first-child { border-left: 0; }
.cell.on { border-bottom-color: var(--text-color); }
.name { font-size: var(--font-size--sm); } .last { font-size: var(--font-size--2xs); color: var(--text-color--subtler); }
.val { margin-top: var(--spacing--2xs); font-size: 28px; font-weight: var(--font-weight--medium); }
.chart { padding: var(--spacing--md); }
.chart h2 { font-size: var(--font-size--md); font-weight: var(--font-weight--medium); }
.legend { display: flex; justify-content: flex-end; gap: var(--spacing--sm); font-size: var(--font-size--xs); color: var(--text-color--subtle); }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: var(--spacing--2xs); }
.dot.ok { background: var(--color--mint-500, #4fb9a8); } .dot.bad { background: var(--color--neutral-white); }
.svg { width: 100%; height: auto; margin-top: var(--spacing--sm); }
</style>
