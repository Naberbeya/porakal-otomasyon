import { defineStore } from 'pinia';
import type { AppSettings, OverviewStats, WorkflowListItem } from '../../shared/types';

const emptyStats: OverviewStats = { prodExecutions: 0, failedProdExecutions: 0, failureRate: 0, runTimeAvgMs: 0 };

export const useAppStore = defineStore('app', {
  state: () => ({
    ready: false,
    settings: { theme: 'system', sidebarCollapsed: null, assistantBaseUrl: 'http://localhost:20128/v1', assistantModel: 'claude-sonnet-5-5', assistantCredentialId: null } as AppSettings,
    workflows: [] as WorkflowListItem[],
    stats: emptyStats,
    windowWidth: window.innerWidth,
    paletteOpen: false,
  }),
  getters: {
    // Elle seçilmediyse pencere genişliğine göre otomatik daralır (n8n: ≈ 856 px altında ikon çubuğu).
    sidebarCollapsed(s): boolean {
      return s.settings.sidebarCollapsed ?? s.windowWidth < 900;
    },
  },
  actions: {
    async init() {
      this.settings = await window.n8n.settings.get();
      this.applyTheme();
      await this.refresh();
      window.addEventListener('resize', () => { this.windowWidth = window.innerWidth; });
      this.ready = true;
    },
    async refresh() {
      [this.workflows, this.stats] = await Promise.all([window.n8n.workflows.list(), window.n8n.stats.overview()]);
    },
    applyTheme() {
      if (this.settings.theme === 'system') document.body.removeAttribute('data-theme');
      else document.body.setAttribute('data-theme', this.settings.theme);
    },
    async setTheme(theme: AppSettings['theme']) {
      this.settings = await window.n8n.settings.set('theme', theme);
      this.applyTheme();
    },
    async toggleSidebar() {
      this.settings = await window.n8n.settings.set('sidebarCollapsed', !this.sidebarCollapsed);
    },
  },
});
