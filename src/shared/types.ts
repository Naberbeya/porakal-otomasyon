// Ana süreç, önyüz ve testlerin paylaştığı tipler. İş akışı biçimi n8n dışa aktarımıyla uyumlu (SPEC §4).
export type NodeConnection = { node: string; type: string; index: number };
export type Connections = Record<string, Record<string, Array<NodeConnection[] | null>>>;

export interface WorkflowNode {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
  credentials?: Record<string, { id: string | null; name: string }>;
  disabled?: boolean;
  notes?: string;
  notesInFlow?: boolean;
  executeOnce?: boolean;
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
  alwaysOutputData?: boolean;
  /** n8n "Duplicate Item": düğümün her çıktı öğesini `duplicateCount` kez daha tekrarlar (test/hata ayıklama için). */
  duplicateItem?: boolean;
  duplicateCount?: number;
  onError?: 'stopWorkflow' | 'continueRegularOutput' | 'continueErrorOutput';
}

export interface CredentialListItem { id: string; name: string; type: string; createdAt: string; updatedAt: string }
export interface VariableRecord { id: string; key: string; value: string }

export interface PublishedVersion {
  workflowId: string; versionId: string; nodes: WorkflowNode[]; connections: Connections; settings: Record<string, unknown>; publishedAt: string;
}

export interface WorkflowRecord {
  id: string;
  name: string;
  active: boolean;
  isArchived: boolean;
  nodes: WorkflowNode[];
  connections: Connections;
  settings: Record<string, unknown>;
  pinData: Record<string, unknown[]>;
  staticData: Record<string, unknown> | null;
  meta: Record<string, unknown> | null;
  tags: string[];
  versionId: string;
  /** Yayinli surumun versionId'si; yayinda degilse null. Farkliysa yayinlanmamis degisiklik vardir. */
  publishedVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ExecutionStatus = 'new' | 'running' | 'success' | 'error' | 'waiting' | 'canceled';
export type ExecutionMode = 'manual' | 'trigger' | 'webhook' | 'error' | 'retry' | 'chat';

export interface OverviewStats {
  prodExecutions: number;
  failedProdExecutions: number;
  failureRate: number; // yüzde, 0–100
  runTimeAvgMs: number;
}

export interface WorkflowListItem {
  id: string;
  name: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ThemeSetting = 'system' | 'light' | 'dark';
export interface AppSettings {
  theme: ThemeSetting;
  sidebarCollapsed: boolean | null; // null = pencere genişliğine göre otomatik
  /** Assistant arka ucu: OpenAI uyumlu uç nokta (varsayılan yerel OmniRoute), model adı ve anahtarın tutulduğu kimlik bilgisi. */
  assistantBaseUrl: string;
  assistantModel: string;
  assistantCredentialId: string | null;
}

// --- Assistant (Faz 6) ---
export interface AssistantMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Bu yanıtta oluşturulan/düzenlenen iş akışları. */
  workflows?: Array<{ id: string; name: string; action: 'created' | 'edited' }>;
  tools?: Array<{ name: string; ok: boolean; summary: string }>;
  error?: boolean;
}
export interface AssistantChatSummary { id: string; title: string; updatedAt: string }
export type AssistantEvent =
  | { chatId: string; type: 'delta'; text: string }
  | { chatId: string; type: 'tool'; name: string; ok: boolean; summary: string }
  | { chatId: string; type: 'workflow'; id: string; name: string; action: 'created' | 'edited' }
  | { chatId: string; type: 'done' }
  | { chatId: string; type: 'error'; message: string };

// --- Çalıştırmalar (Faz 3) ---
export interface ExecutionListItem {
  id: number;
  workflowId: string;
  workflowName: string;
  mode: ExecutionMode;
  status: ExecutionStatus;
  startedAt: string;
  stoppedAt: string | null;
  durationMs: number | null;
}
export interface RunRequest {
  workflowId: string | null;
  /** Editördeki (kaydedilmemiş olabilen) güncel iş akışı. */
  workflow: { name: string; nodes: WorkflowNode[]; connections: Connections; settings: Record<string, unknown>; pinData: Record<string, unknown[]> };
  destinationNode?: string;
  /** Önceki çalıştırma verisi (kısmi yürütmede ata düğümleri yeniden çalıştırmamak için). */
  runData?: Record<string, unknown>;
}
export interface NodeProgress { executionId: number; node: string; phase: 'start' | 'done'; task?: unknown }
