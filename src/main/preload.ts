import { contextBridge, ipcRenderer } from 'electron';
import type { AppSettings, AssistantChatSummary, AssistantEvent, AssistantMessage, CredentialListItem, VariableRecord, ExecutionListItem, NodeProgress, OverviewStats, RunRequest, WorkflowListItem, WorkflowRecord } from '../shared/types';
import type { ExecutionResult } from '../engine/types';
import type { LearningRecord } from '../engine/context';
import type { PreviewRequest, PreviewResult } from '../engine/preview';
import type { PaymentEvidence } from '../engine/lib/subscriptions';
import type { ImportSummary, overview } from './subscriptions';

const api = {
  workflows: {
    list: (): Promise<WorkflowListItem[]> => ipcRenderer.invoke('workflows:list'),
    get: (id: string): Promise<WorkflowRecord | null> => ipcRenderer.invoke('workflows:get', id),
    create: (input?: Partial<WorkflowRecord>): Promise<WorkflowRecord> => ipcRenderer.invoke('workflows:create', input),
    update: (id: string, patch: Partial<WorkflowRecord>): Promise<WorkflowRecord | null> => ipcRenderer.invoke('workflows:update', id, patch),
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke('workflows:delete', id),
    publish: (id: string): Promise<{ ok: true; workflow: WorkflowRecord } | { ok: false; message: string }> => ipcRenderer.invoke('workflows:publish', id),
    unpublish: (id: string): Promise<WorkflowRecord | null> => ipcRenderer.invoke('workflows:unpublish', id),
  },
  triggers: {
    info: (): Promise<{ port: number; baseUrl: string | null; schedules: number; webhooks: number; issues: string[] }> => ipcRenderer.invoke('triggers:info'),
    urls: (method: string, path: string): Promise<{ test: string | null; production: string | null; method: string }> => ipcRenderer.invoke('triggers:urls', method, path),
    listenTest: (req: RunRequest, node: string): Promise<{ executionId: number; result: ExecutionResult } | { canceled: true }> => ipcRenderer.invoke('triggers:listen-test', req, node),
    stopListening: (): Promise<void> => ipcRenderer.invoke('triggers:stop-listen'),
    onActivity: (fn: (e: { kind: 'schedule' | 'webhook' | 'error'; workflowId: string; executionId?: number; message?: string }) => void): (() => void) => {
      const h = (_e: unknown, p: Parameters<typeof fn>[0]) => fn(p);
      ipcRenderer.on('triggers:activity', h);
      return () => { ipcRenderer.removeListener('triggers:activity', h); };
    },
  },
  credentials: {
    list: (): Promise<CredentialListItem[]> => ipcRenderer.invoke('credentials:list'),
    get: (id: string): Promise<{ id: string; name: string; type: string; data: Record<string, string>; connected?: boolean } | null> => ipcRenderer.invoke('credentials:get', id),
    create: (name: string, type: string, data: Record<string, string>): Promise<string> => ipcRenderer.invoke('credentials:create', name, type, data),
    update: (id: string, name: string, data: Record<string, string>): Promise<void> => ipcRenderer.invoke('credentials:update', id, name, data),
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke('credentials:delete', id),
    available: (): Promise<boolean> => ipcRenderer.invoke('credentials:available'),
    oauthConnect: (id: string): Promise<boolean> => ipcRenderer.invoke('credentials:oauth-connect', id),
  },
  variables: {
    list: (): Promise<VariableRecord[]> => ipcRenderer.invoke('variables:list'),
    create: (key: string, value: string): Promise<VariableRecord> => ipcRenderer.invoke('variables:create', key, value),
    update: (id: string, key: string, value: string): Promise<VariableRecord> => ipcRenderer.invoke('variables:update', id, key, value),
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke('variables:delete', id),
  },
  expression: { preview: (req: PreviewRequest): Promise<PreviewResult> => ipcRenderer.invoke('expression:preview', req) },
  executions: {
    run: (req: RunRequest): Promise<{ executionId: number; result: ExecutionResult }> => ipcRenderer.invoke('executions:run', req),
    chat: (req: RunRequest, node: string, sessionId: string, text: string): Promise<{ executionId: number; result: ExecutionResult }> => ipcRenderer.invoke('executions:chat', req, node, sessionId, text),
    cancel: (id: number): Promise<void> => ipcRenderer.invoke('executions:cancel', id),
    list: (filter?: { workflowId?: string; status?: string; limit?: number }): Promise<ExecutionListItem[]> => ipcRenderer.invoke('executions:list', filter),
    get: (id: number): Promise<(ExecutionListItem & { data: { runData: ExecutionResult['runData']; error?: ExecutionResult['error']; lastNodeExecuted?: string; workflow: RunRequest['workflow'] } | null }) | null> => ipcRenderer.invoke('executions:get', id),
    remove: (ids: number[]): Promise<void> => ipcRenderer.invoke('executions:delete', ids),
    onProgress: (fn: (p: NodeProgress) => void): (() => void) => {
      const h = (_e: unknown, p: NodeProgress) => fn(p);
      ipcRenderer.on('execution:progress', h);
      return () => { ipcRenderer.removeListener('execution:progress', h); };
    },
  },
  assistant: {
    send: (chatId: string, text: string): Promise<void> => ipcRenderer.invoke('assistant:send', chatId, text),
    cancel: (chatId: string): Promise<void> => ipcRenderer.invoke('assistant:cancel', chatId),
    chats: (): Promise<AssistantChatSummary[]> => ipcRenderer.invoke('assistant:chats'),
    chat: (id: string): Promise<{ id: string; title: string; messages: AssistantMessage[] } | null> => ipcRenderer.invoke('assistant:chat', id),
    deleteChat: (id: string): Promise<void> => ipcRenderer.invoke('assistant:delete-chat', id),
    models: (): Promise<{ ok: true; models: string[] } | { ok: false; message: string }> => ipcRenderer.invoke('assistant:models'),
    onEvent: (fn: (e: AssistantEvent) => void): (() => void) => {
      const h = (_: unknown, e: AssistantEvent) => fn(e);
      ipcRenderer.on('assistant:event', h);
      return () => { ipcRenderer.removeListener('assistant:event', h); };
    },
  },
  stats: { overview: (): Promise<OverviewStats> => ipcRenderer.invoke('stats:overview') },
  subscriptions: {
    overview: (): Promise<ReturnType<typeof overview>> => ipcRenderer.invoke('subscriptions:overview'),
    importFiles: (): Promise<ImportSummary | null> => ipcRenderer.invoke('subscriptions:import'),
    evidence: (subscriptionId: string): Promise<Array<PaymentEvidence & { duplicateOf: string | null }>> => ipcRenderer.invoke('subscriptions:evidence', subscriptionId),
    openManagement: (subscriptionId: string): Promise<{ ok: true; url: string } | { ok: false; message: string }> => ipcRenderer.invoke('subscriptions:open-management', subscriptionId),
    openSource: (evidenceId: string): Promise<{ ok: true; url: string } | { ok: false; message: string }> => ipcRenderer.invoke('subscriptions:open-source', evidenceId),
  },
  learning: { list: (limit?: number): Promise<Array<LearningRecord & { id: number; createdAt: string }>> => ipcRenderer.invoke('learning:list', limit) },
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
    set: <K extends keyof AppSettings>(key: K, value: AppSettings[K]): Promise<AppSettings> => ipcRenderer.invoke('settings:set', key, value),
  },
  clipboard: {
    readText: (): Promise<string> => ipcRenderer.invoke('clipboard:read'),
    writeText: (t: string): Promise<void> => ipcRenderer.invoke('clipboard:write', t),
  },
  files: {
    saveJson: (suggested: string, text: string): Promise<string | null> => ipcRenderer.invoke('files:save-json', suggested, text),
    saveBinary: (suggested: string, base64: string): Promise<string | null> => ipcRenderer.invoke('files:save-binary', suggested, base64),
    openJson: (): Promise<{ path: string; text: string } | null> => ipcRenderer.invoke('files:open-json'),
  },
  onMenu: (fn: (cmd: string) => void) => { ipcRenderer.on('menu', (_e, cmd: string) => fn(cmd)); },
};

contextBridge.exposeInMainWorld('n8n', api);
export type N8nApi = typeof api;
