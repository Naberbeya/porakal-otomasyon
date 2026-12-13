<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { faCircleInfo } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import AppSidebar from './components/AppSidebar.vue';
import CommandPalette from './components/CommandPalette.vue';
import { useAppStore } from './stores/app';

const app = useAppStore();
const router = useRouter();

onMounted(async () => {
  await app.init();
  window.n8n.onMenu((cmd) => {
    if (cmd === 'command-palette') app.paletteOpen = true;
    else if (cmd === 'toggle-sidebar') void app.toggleSidebar();
    else if (cmd === 'new-workflow') void router.push('/workflow/new');
  });
});
</script>

<template>
  <div v-if="app.ready" class="shell" data-test-id="app-shell">
    <header class="strip" data-test-id="banner-stack">
      <FontAwesomeIcon :icon="faCircleInfo" class="strip-icon" />
      <span class="strip-text">Local workspace</span>
      <span class="strip-sep" />
      <span class="strip-meta" data-test-id="strip-workflow-count">{{ app.workflows.length }} {{ app.workflows.length === 1 ? 'workflow' : 'workflows' }}</span>
    </header>
    <div class="body">
      <AppSidebar />
      <main class="main"><RouterView :key="$route.path.startsWith('/workflow') ? 'wf' : $route.fullPath" /></main>
    </div>
    <CommandPalette />
  </div>
</template>

<style scoped>
.shell { display: flex; flex-direction: column; height: 100%; }
.strip {
  height: 48px; flex: none; display: flex; align-items: center; gap: var(--spacing--2xs);
  padding-left: 84px; /* trafik ışıkları için yer */
  border-bottom: var(--border);
  background: var(--color--background--light-3);
  font-size: var(--font-size--2xs); color: var(--text-color--subtle);
  -webkit-app-region: drag;
}
.strip-icon { color: var(--text-color--subtler); font-size: 13px; }
.strip-sep { width: 1px; height: 12px; background: var(--border-color--strong); margin: 0 var(--spacing--2xs); }
.strip-meta { color: var(--text-color--subtler); }
.body { flex: 1; display: flex; min-height: 0; }
.main { flex: 1; min-width: 0; position: relative; }
</style>
