// Çalıştırma yöneticisi: iş akışını yürütücüyle çalıştırır, kaydı SQLite'a yazar, ilerlemeyi pencereye bildirir.
// Not: yürütücü şimdilik ana süreçte çalışır (HTTP/Wait zaten zaman uyumsuz; Code düğümü vm zaman aşımıyla sınırlı). utilityProcess'e taşıma SPEC'te "yapılmadı".
import { executeWorkflow, type WorkflowDefinition } from '../engine/executor';
import { resolveGoogle } from './oauth';
import { isGoogleOAuthType } from '../credentials/types';
import { NODE_IMPLS } from '../engine/nodes';
import type { ExecutionResult, Item } from '../engine/types';
import type { Store } from '../store/db';
import type { Vault } from './vault';

import type { ExecutionMode, NodeProgress, RunRequest } from '../shared/types';

export class Runner {
  private running = new Map<number, AbortController>();
  constructor(private store: Store, private notify: (p: NodeProgress) => void, private vault?: Vault) {}

  private loader = async (id: string): Promise<WorkflowDefinition | null> => {
    const w = this.store.getWorkflow(id);
    return w && !w.isArchived ? { id: w.id, name: w.name, active: w.active, nodes: w.nodes, connections: w.connections, settings: w.settings, pinData: w.pinData } : null;
  };

  async run(req: RunRequest, mode: ExecutionMode = 'manual', triggerItems?: Item[], startNodes?: string[]): Promise<{ executionId: number; result: ExecutionResult }> {
    // Kaydedilmemiş (henüz oluşmamış) iş akışı çalıştırılamaz: editör ilk düğümde oluşturur, yine de savunmacı ol.
    const workflowId = req.workflowId ?? '';
    const executionId = this.store.createExecution(workflowId, mode);
    const ctl = new AbortController();
    this.running.set(executionId, ctl);
    const def: WorkflowDefinition = { ...req.workflow, id: workflowId || undefined, active: this.store.getWorkflow(workflowId)?.active ?? false };
    const result = await executeWorkflow({
      workflow: def, mode, impls: NODE_IMPLS, destinationNode: req.destinationNode, runData: req.runData as never, triggerItems, startNodes,
      vars: this.store.variablesMap(), getCredential: async (id, type) => (isGoogleOAuthType(type) && this.vault ? await resolveGoogle(this.vault, id) : this.vault?.resolve(id, type)?.data) ?? null, executionId: String(executionId), signal: ctl.signal, loadWorkflow: this.loader,
      onNodeStart: (node) => this.notify({ executionId, node, phase: 'start' }),
      onNodeDone: (node, task) => this.notify({ executionId, node, phase: 'done', task }),
      defaultModel: (model) => this.defaultModel(model),
      saveLearning: (rec) => this.store.saveLearning(rec),
      subscriptionStore: this.store.subscriptionStore(),
    });
    this.running.delete(executionId);
    this.store.finishExecution(executionId, result.status === 'waiting' ? 'waiting' : result.status, {
      runData: result.runData, error: result.error, lastNodeExecuted: result.lastNodeExecuted,
      workflow: { name: def.name, nodes: def.nodes, connections: def.connections, settings: def.settings, pinData: def.pinData },
    });
    return { executionId, result };
  }

  /** Assistant ayarlarındaki OpenAI uyumlu uç nokta ve model (varsayılan: claude-sonnet-5-5). Uç nokta ya da model yoksa null. */
  private async defaultModel(model?: string): Promise<{ baseUrl: string; apiKey?: string; model: string } | null> {
    const s = this.store.getSettings();
    const baseUrl = s.assistantBaseUrl.trim().replace(/\/+$/, '');
    if (!baseUrl) return null;
    const apiKey = s.assistantCredentialId ? this.vault?.resolve(s.assistantCredentialId, 'openAiApi')?.data.apiKey : undefined;
    const name = model || s.assistantModel.trim();
    return name ? { baseUrl, apiKey: apiKey || undefined, model: name } : null;
  }

  cancel(id: number) { this.running.get(id)?.abort(); }
  cancelAll() { for (const c of this.running.values()) c.abort(); }
}
