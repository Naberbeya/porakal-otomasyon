// Çalıştırıcı tipleri. Veri biçimi n8n'in INodeExecutionData / IRunData modeline karşılık gelir (SPEC §4).
export interface BinaryData { data: string; mimeType: string; fileName?: string; fileExtension?: string; fileSize?: string }
export type PairedItem = number | { item: number; input?: number } | Array<{ item: number; input?: number }>;

export interface Item {
  json: Record<string, unknown>;
  binary?: Record<string, BinaryData>;
  pairedItem?: PairedItem;
  error?: { message: string };
}

/** Bir düğümün çıkışları: dizin = çıkış numarası; null = o çıkışa hiç veri gitmedi (Merge'ün beklemesi için ayrı tutulur). */
export type MainOutput = Array<Item[] | null>;

export interface SourceInfo { previousNode: string; previousNodeOutput?: number; previousNodeRun?: number }

export interface NodeErrorInfo { message: string; description?: string; node?: string; stack?: string }

export interface TaskData {
  startTime: number;
  executionTime: number;
  executionIndex: number;
  executionStatus: 'success' | 'error';
  source: Array<SourceInfo | null>;
  data: { main: MainOutput };
  inputOverride?: Item[][];
  error?: NodeErrorInfo;
}
export type RunData = Record<string, TaskData[]>;

export type ExecutionMode = 'manual' | 'trigger' | 'webhook' | 'error' | 'retry' | 'chat' | 'integrated';

export interface ExecutionResult {
  status: 'success' | 'error' | 'canceled' | 'waiting';
  runData: RunData;
  lastNodeExecuted?: string;
  error?: NodeErrorInfo;
  startedAt: number;
  finishedAt: number;
  mode: ExecutionMode;
  /** Webhook'a Respond to Webhook düğümü ile verilen yanıt (varsa). */
  webhookResponse?: { statusCode: number; headers: Record<string, string>; body: unknown };
}
