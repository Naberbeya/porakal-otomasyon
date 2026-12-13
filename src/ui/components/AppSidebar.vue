<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  faPlus, faMagnifyingGlass, faTableColumns, faHouse, faDiagramProject, faCloud,
  faTableCells, faChartSimple, faCircleQuestion, faGear, faChevronRight, faCommentDots, faCreditCard,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { useAppStore } from '../stores/app';

const app = useAppStore();
const route = useRoute();
const router = useRouter();
const addOpen = ref(false);

const collapsed = computed(() => app.sidebarCollapsed);
const isOverview = computed(() => route.path.startsWith('/home'));
const isAssistant = computed(() => route.path.startsWith('/assistant'));
const isWorkflow = computed(() => route.path.startsWith('/workflow'));

const addItems = [
  { label: 'New workflow', go: '/workflow/new', enabled: true },
  { label: 'New agent' },
  { label: 'New credential' },
  { label: 'New folder' },
  { label: 'New variable', submenu: true },
  { label: 'New data table' },
  { label: 'New project' },
  { label: 'New AI chat', go: '/assistant', enabled: true },
] as Array<{ label: string; go?: string; enabled?: boolean; submenu?: boolean }>;

function pick(item: (typeof addItems)[number]) {
  if (!item.enabled || !item.go) return;
  addOpen.value = false;
  void router.push(item.go);
}
</script>

<template>
  <aside class="sidebar" :class="{ collapsed }" data-test-id="main-sidebar">
    <div class="head">
      <span v-if="!collapsed" class="brand" aria-label="Porakal Otomasyon">
        <svg class="brand-mark" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="11" fill="var(--color--pink-500)" />
          <circle cx="12" cy="12" r="8.6" fill="var(--color--pink-100)" />
          <g stroke="var(--color--pink-500)" stroke-width="1.3" stroke-linecap="round"><path d="M12 12V4.6M12 12l6.3-3.7M12 12l6.3 3.7M12 12v7.4M12 12l-6.3 3.7M12 12L5.7 8.3" /></g>
          <circle cx="12" cy="12" r="1.9" fill="var(--color--pink-600)" />
        </svg>
        <span class="brand-text">Porakal</span>
      </span>
      <div class="head-actions" :class="{ stacked: collapsed }">
        <button class="icon-btn" aria-label="Add new item" data-test-id="universal-add" @click="addOpen = !addOpen"><FontAwesomeIcon :icon="faPlus" /></button>
        <button class="icon-btn" aria-label="Open command palette" data-test-id="command-bar-open" @click="app.paletteOpen = true"><FontAwesomeIcon :icon="faMagnifyingGlass" /></button>
        <button class="icon-btn" aria-label="Toggle sidebar" data-test-id="sidebar-toggle" @click="app.toggleSidebar()"><FontAwesomeIcon :icon="faTableColumns" /></button>
      </div>
      <div v-if="addOpen" class="menu-backdrop" @click="addOpen = false" />
      <ul v-if="addOpen" class="menu" role="menu" data-test-id="add-menu">
        <li v-for="item in addItems" :key="item.label">
          <button role="menuitem" class="menu-item" :disabled="!item.enabled" :title="item.enabled ? '' : 'Not available in this build yet'" @click="pick(item)">
            {{ item.label }}<FontAwesomeIcon v-if="item.submenu" :icon="faChevronRight" class="menu-chev" />
          </button>
        </li>
      </ul>
    </div>

    <nav class="nav" :class="{ rule: collapsed }">
      <RouterLink to="/assistant" class="item" :class="{ active: isAssistant }" data-test-id="project-instance-ai-menu-item" title="New chat">
        <FontAwesomeIcon :icon="faCommentDots" class="ico" /><span v-if="!collapsed" class="label">New chat</span>
        <span v-if="!collapsed" class="badge-preview">Preview</span>
      </RouterLink>
      <RouterLink to="/home/workflows" class="item" :class="{ active: isOverview }" data-test-id="project-home-menu-item" title="Overview">
        <FontAwesomeIcon :icon="faHouse" class="ico" /><span v-if="!collapsed" class="label">Overview</span>
      </RouterLink>
      <RouterLink to="/home/workflows" class="item" :class="{ active: isWorkflow }" data-test-id="project-personal-menu-item" title="Personal">
        <FontAwesomeIcon :icon="faDiagramProject" class="ico" /><span v-if="!collapsed" class="label">Personal</span>
      </RouterLink>
      <RouterLink to="/subscriptions" class="item" :class="{ active: route.path.startsWith('/subscriptions') }" data-test-id="main-sidebar-subscriptions" title="Abonelikler">
        <FontAwesomeIcon :icon="faCreditCard" class="ico" /><span v-if="!collapsed" class="label">Abonelikler</span>
      </RouterLink>
    </nav>

    <div class="spacer" />

    <nav class="nav bottom">
      <button class="item" disabled title="Not available in this build"><FontAwesomeIcon :icon="faCloud" class="ico" /><span v-if="!collapsed" class="label">Cloud console</span></button>
      <button class="item" disabled title="Not available in this build" data-test-id="main-sidebar-templates"><FontAwesomeIcon :icon="faTableCells" class="ico" /><span v-if="!collapsed" class="label">Templates</span></button>
      <RouterLink to="/insights" class="item" :class="{ active: route.path.startsWith('/insights') }" data-test-id="main-sidebar-insights" title="Insights">
        <FontAwesomeIcon :icon="faChartSimple" class="ico" /><span v-if="!collapsed" class="label">Insights</span>
      </RouterLink>
      <button class="item" disabled title="Help" data-test-id="main-sidebar-help">
        <FontAwesomeIcon :icon="faCircleQuestion" class="ico" /><span v-if="!collapsed" class="label">Help</span><FontAwesomeIcon v-if="!collapsed" :icon="faChevronRight" class="chev" />
      </button>
      <RouterLink to="/settings/personal" class="item" :class="{ active: route.path.startsWith('/settings') }" data-test-id="main-sidebar-settings" title="Settings">
        <FontAwesomeIcon :icon="faGear" class="ico" /><span v-if="!collapsed" class="label">Settings</span><FontAwesomeIcon v-if="!collapsed" :icon="faChevronRight" class="chev" />
      </RouterLink>
    </nav>
  </aside>
</template>

<style scoped>
.sidebar {
  width: 200px; flex: none; display: flex; flex-direction: column; padding: var(--spacing--2xs);
  border-right: var(--border); background: var(--color--background--light-3);
  transition: width var(--duration--snappy) var(--easing--ease-out-quart);
}
.sidebar.collapsed { width: 42px; padding: var(--spacing--2xs) 0; align-items: stretch; }
.head { position: relative; display: flex; align-items: center; justify-content: space-between; min-height: 40px; padding: 0 var(--spacing--4xs); }
.collapsed .head { flex-direction: column; align-items: center; justify-content: flex-start; }
.brand { display: inline-flex; align-items: center; gap: var(--spacing--3xs); font-weight: var(--font-weight--bold); font-size: var(--font-size--sm); min-width: 0; }
.brand-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.head-actions { display: flex; gap: 0; flex: none; }
.head-actions.stacked { flex-direction: column; }
.icon-btn {
  width: 26px; height: 28px; border-radius: var(--radius--2xs); color: var(--text-color--subtle);
  display: inline-flex; align-items: center; justify-content: center; font-size: 14px;
  transition: background-color var(--duration--snappy), color var(--duration--snappy), transform var(--duration--snappy) var(--easing--spring);
}
.icon-btn:hover { background: var(--background--hover); color: var(--text-color); }
.icon-btn:active { transform: scale(0.92); }
.nav { display: flex; flex-direction: column; gap: 2px; margin-top: var(--spacing--sm); }
.nav.rule { border-top: var(--border); padding-top: var(--spacing--2xs); margin-top: var(--spacing--2xs); }
.collapsed .nav { align-items: center; }
.spacer { flex: 1; }
.item {
  position: relative; display: flex; align-items: center; gap: var(--spacing--xs); height: 32px; padding: 0 var(--spacing--2xs);
  border-radius: var(--radius--2xs); font-size: var(--font-size--sm); color: var(--text-color--subtle); text-align: left; width: 100%;
  transition: background-color var(--duration--snappy), color var(--duration--snappy);
}
.collapsed .item { width: 32px; justify-content: center; padding: 0; }
.item:hover:not(:disabled) { background: var(--background--hover); color: var(--text-color); }
.item.active { background: var(--background--active); color: var(--text-color); }
.item:disabled { opacity: 0.55; cursor: default; }
.ico { width: 16px; font-size: 14px; flex: none; }
.label { flex: 1; font-weight: var(--font-weight--medium); }
.chev { font-size: 10px; color: var(--text-color--subtler); }
.menu-backdrop { position: fixed; inset: 0; z-index: 10; }
.menu {
  position: absolute; z-index: 11; top: 38px; left: 28px; min-width: 170px; list-style: none; margin: 0; padding: var(--spacing--4xs);
  background: var(--menu--color--background); border: var(--border-color--strong) 1px solid; border-radius: var(--radius--xs); box-shadow: var(--shadow--md);
}
.menu-item { display: flex; align-items: center; justify-content: space-between; width: 100%; height: 30px; padding: 0 var(--spacing--xs); border-radius: var(--radius--3xs); font-size: var(--font-size--sm); text-align: left; }
.menu-item:hover:not(:disabled) { background: var(--menu--color--background--hover); }
.menu-item:disabled { opacity: 0.5; }
.menu-chev { font-size: 10px; }
</style>
