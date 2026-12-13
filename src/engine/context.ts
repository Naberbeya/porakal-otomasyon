// Düğüm uygulamalarının gördüğü bağlam ve hata sınıfları. Düğümler yalnız bu arayüzle konuşur (test edilebilirlik + ileride utilityProcess).
import type { WorkflowNode } from '../shared/types';
import type { ExecutionMode, Item } from './types';
import type { PaymentEvidence } from './lib/subscriptions';

export class NodeOperationError extends Error {
  constructor(message: string, public description?: string, public itemIndex?: number) { super(message); this.name = 'NodeOperationError'; }
}

export interface HttpRequestOptions {
  method: string;
  url: string;
  headers?: Record<string, string>;
  qs?: Record<string, unknown>;
  body?: unknown;
  json?: boolean;
  timeoutMs?: number;
  ignoreTls?: boolean;
  followRedirects?: boolean;
  signal?: AbortSignal;
}
export interface HttpResponse { statusCode: number; statusMessage: string; headers: Record<string, string>; body: Buffer; url: string }

export interface ExecCtx {
  readonly node: WorkflowNode;
  readonly mode: ExecutionMode;
  readonly runIndex: number;
  readonly workflow: { id?: string; name: string; active: boolean };
  /** Girdi öğeleri (varsayılan: 0. giriş). */
  inputItems(inputIndex?: number): Item[];
  /** Tüm girişler; veri gelmeyen giriş null. */
  allInputs(): Array<Item[] | null>;
  /** Parametre değeri: ifadeler çözülür; yoksa şema varsayılanı, o da yoksa `fallback`. */
  param<T = unknown>(path: string, itemIndex?: number, fallback?: T): T;
  rawParam(path: string): unknown;
  continueOnFail(): boolean;
  /** Bu düğümün çalıştırma boyunca kalıcı bağlamı ($getContext('node')). */
  readonly context: Record<string, unknown>;
  runCode(code: string, itemIndex: number): Promise<{ value: unknown; logs: string }>;
  httpRequest(opts: HttpRequestOptions): Promise<HttpResponse>;
  sleep(ms: number): Promise<void>;
  /** Düğüme bağlı kimlik bilgisini çözülmüş hâliyle verir; yoksa NodeOperationError. */
  getCredential(type: string): Promise<Record<string, string>>;
  readonly signal: AbortSignal;
  /** Alt iş akışı: verilen öğelerle çalıştırır, son düğümün çıktısını döner. */
  executeWorkflow(workflowId: string, items: Item[]): Promise<Item[]>;
  /** Respond to Webhook yanıtını kaydeder. */
  setWebhookResponse(r: { statusCode: number; headers: Record<string, string>; body: unknown }): void;
  /** Bu düğüme `kind` bağlantısıyla bağlı alt düğümleri çalıştırıp sağladıkları nesneleri verir (bağlantı sırasıyla). */
  aiChildren<T = unknown>(kind: AiKind): Promise<Array<{ node: WorkflowNode; value: T }>>;
  /** Tarayıcı konsoluna giden Code düğümü günlükleri. */
  log(text: string): void;
  /** Alt düğüm bağlı değilken kullanılacak uygulama modeli (Assistant ayarlarındaki uç nokta/model); yapılandırılmamışsa null. */
  defaultChatModel(model?: string): Promise<ChatModel | null>;
  /** Media Learning sonucunu yerel öğrenme geçmişine (SQLite) yazar; kayıt kimliği, depo yoksa null. */
  saveLearning(rec: LearningRecord): Promise<number | null>;
  /** Yerel abonelik/ödeme kanıtı deposu (SQLite); depo yoksa null (ör. birim testinde verilmediyse). */
  subscriptionStore(): SubscriptionStore | null;
}

export interface SubscriptionStore {
  saveEvidence(list: PaymentEvidence[], origin: 'import' | 'workflow'): { added: number; existing: number };
  listEvidence(): PaymentEvidence[];
  /** Daha önce görülmüş abonelik kimlikleri ("yeni abonelik" uyarısı için). */
  seen(): Set<string>;
  markSeen(ids: string[]): void;
  /** Bildirilmiş uyarı anahtarları (aynı uyarı iki kez gönderilmez). */
  notified(): Set<string>;
  markNotified(keys: string[]): void;
}

export interface LearningRecord {
  sourceUrl: string; sourceType: string; title: string; status: string; summary: string;
  learned: string[]; actionNotes: string[]; tags: string[]; replyText: string; hermesMemory: string;
  model: string; transcriptStatus: string; missing: string[];
}

export interface NodeImpl {
  /** Çıkış başına öğe dizisi; null/boş = o çıkışa veri yok. */
  execute(ctx: ExecCtx): Promise<Array<Item[] | null>>;
  /** Alt düğümler (model, bellek, araç): ana AI düğümü isteyince çalıştırılır ve bir nesne sağlar. */
  supply?(ctx: ExecCtx): Promise<unknown>;
}

// --- AI alt düğümlerinin sağladığı nesneler ---
export interface ToolCall { id: string; name: string; arguments: string }
export interface ChatMessage { role: 'system' | 'user' | 'assistant' | 'tool'; content: string; toolCalls?: ToolCall[]; toolCallId?: string }
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown>; call(args: Record<string, unknown>): Promise<string> }
export interface ChatModel { name: string; complete(messages: ChatMessage[], opts?: { tools?: ToolSpec[] }): Promise<{ content: string; toolCalls: ToolCall[] }> }
export interface ChatMemory { load(itemIndex: number): Promise<ChatMessage[]>; save(itemIndex: number, user: string, assistant: string): Promise<void> }
export type AiKind = 'ai_languageModel' | 'ai_memory' | 'ai_tool';
