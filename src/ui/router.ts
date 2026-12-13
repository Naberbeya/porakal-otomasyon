import { createRouter, createWebHashHistory } from 'vue-router';

// Yönlendirme tablosu n8n Cloud ile aynı yolları kullanır (SPEC §3); tek kullanıcı olduğu için oturum yolları yok.
export const OVERVIEW_TABS = ['workflows', 'agents', 'credentials', 'executions', 'variables', 'datatables'] as const;
export type OverviewTab = (typeof OVERVIEW_TABS)[number];

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: '/home/workflows' },
    { path: '/home', redirect: '/home/workflows' },
    { path: '/home/:tab(workflows|agents|credentials|executions|variables|datatables)', name: 'overview', component: () => import('./pages/OverviewPage.vue') },
    { path: '/workflows', redirect: '/home/workflows' },
    { path: '/credentials', redirect: '/home/credentials' },
    { path: '/executions', redirect: '/home/executions' },
    { path: '/variables', redirect: '/home/variables' },
    { path: '/subscriptions', name: 'subscriptions', component: () => import('./pages/SubscriptionsPage.vue') },
    { path: '/assistant', name: 'assistant', component: () => import('./pages/AssistantPage.vue') },
    { path: '/insights', redirect: '/insights/total' },
    { path: '/insights/:metric', name: 'insights', component: () => import('./pages/InsightsPage.vue') },
    { path: '/settings', redirect: '/settings/personal' },
    { path: '/settings/personal', name: 'settings-personal', component: () => import('./pages/SettingsPage.vue') },
    { path: '/workflow/new', name: 'workflow-new', component: () => import('./pages/EditorPage.vue') },
    { path: '/workflow/:workflowId', name: 'workflow', component: () => import('./pages/EditorPage.vue'), props: true },
  ],
});
