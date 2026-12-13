<script setup lang="ts">
import { faArrowLeft, faUser } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useRouter } from 'vue-router';
import { useAppStore } from '../stores/app';
import type { ThemeSetting } from '../../shared/types';

const app = useAppStore();
const router = useRouter();
const themes: Array<{ value: ThemeSetting; label: string }> = [
  { value: 'system', label: 'System default' }, { value: 'light', label: 'Light theme' }, { value: 'dark', label: 'Dark theme' },
];
</script>

<template>
  <div class="settings" data-test-id="settings-page">
    <aside class="side">
      <button class="back" @click="router.push('/home/workflows')"><FontAwesomeIcon :icon="faArrowLeft" />Settings</button>
      <span class="item on"><FontAwesomeIcon :icon="faUser" class="ico" />Personal</span>
    </aside>
    <div class="page">
      <div class="inner">
        <h1 class="title">Personal settings</h1>
        <p class="sub">How n8n looks for you. These settings only affect this device.</p>
        <h2 class="group">Appearance</h2>
        <section class="card">
          <div class="field">
            <span>Theme</span>
            <select class="input" data-test-id="theme-select" :value="app.settings.theme" @change="app.setTheme(($event.target as HTMLSelectElement).value as ThemeSetting)">
              <option v-for="t in themes" :key="t.value" :value="t.value">{{ t.label }}</option>
            </select>
          </div>
        </section>
      </div>
    </div>
  </div>
</template>

<style scoped>
.settings { display: flex; height: 100%; }
.side { width: 236px; flex: none; padding: var(--spacing--sm) var(--spacing--xs); border-right: var(--border); display: flex; flex-direction: column; gap: var(--spacing--4xs); }
.back { display: flex; align-items: center; gap: var(--spacing--xs); height: 34px; padding: 0 var(--spacing--2xs); margin-bottom: var(--spacing--xs); font-weight: var(--font-weight--medium); border-radius: var(--radius--2xs); }
.back:hover { background: var(--background--hover); }
.item { display: flex; align-items: center; gap: var(--spacing--xs); height: 34px; padding: 0 var(--spacing--xs); border-radius: var(--radius--2xs); font-size: var(--font-size--sm); }
.item.on { background: var(--background--active); }
.ico { width: 16px; }
.inner { max-width: 480px; margin: var(--spacing--xl) auto 0; }
.title { font-size: var(--font-size--xl); font-weight: var(--font-weight--medium); }
.sub { margin-top: var(--spacing--xs); font-size: var(--font-size--sm); color: var(--text-color--subtle); line-height: 1.4; }
.group { margin: var(--spacing--xl) 0 var(--spacing--xs); font-size: var(--font-size--md); font-weight: var(--font-weight--medium); }
.card { background: var(--background--surface); border: var(--border); border-radius: var(--radius--2xs); padding: var(--spacing--xs) var(--spacing--md); }
.field { display: flex; align-items: center; justify-content: space-between; min-height: 48px; font-size: var(--font-size--sm); }
.field .input { width: 200px; }
</style>
