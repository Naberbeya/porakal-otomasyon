// Düğüm türü kayıt defteri (Faz 2: yalnız üst veri — ad, açıklama, giriş/çıkış sayısı). Parametreler ve çalıştırma Faz 3'te eklenir.
// typeVersion değerleri n8n v2 dışa aktarımına göre; gözlenen: manualTrigger 1, set 3.5. Diğerleri Faz 3'te katalogdan doğrulanacak.
export type NodeGroup = 'trigger' | 'transform' | 'flow' | 'helpers' | 'ai' | 'app';

/** n8n'in ana olmayan bağlantı türleri: alt düğümler (model, bellek, araç) ana düğüme bunlarla bağlanır. */
export type AiKind = 'ai_languageModel' | 'ai_memory' | 'ai_tool';
export interface AiInput { type: AiKind; label: string; required?: boolean; multiple?: boolean }

export interface NodeAction { name: string; description: string; /** Eylem grubu başlığı (ör. "Message actions"). */ section: string; parameters: Record<string, unknown>; /** Eylem başka bir düğüm türünü ekler (ör. Gmail uygulamasındaki "On message received" → Gmail Trigger). */ nodeType?: string }

export interface NodeTypeDescription {
  type: string;
  displayName: string;
  defaultName: string;
  description: string;
  typeVersion: number;
  group: NodeGroup;
  icon: string; // arayüzde simge eşlemesi için anahtar
  color: string; // simge rengi (CSS)
  inputs: number;
  outputs: string[]; // çıkış etiketleri; tek çıkışta boş etiket
  aliases?: string[];
  /** Uygulama düğümleri: düğüm ekleme panelinde uygulamaya girince listelenen eylemler (n8n'deki "Actions"). */
  actions?: NodeAction[];
  /** Ana (kök) AI düğümünün alt düğüm girişleri; tuvalde düğümün altında görünür. */
  aiInputs?: AiInput[];
  /** Alt düğüm: ana düğüme hangi türle bağlanır (ana çıkışı yoktur). */
  aiOutput?: AiKind;
}

const b = 'n8n-nodes-base.';
const out1 = [''];

export const NODE_TYPES: NodeTypeDescription[] = [
  { type: b + 'manualTrigger', displayName: 'Manual Trigger', defaultName: 'When clicking ‘Execute workflow’', description: 'Runs the flow on clicking a button in n8n. Good for getting started quickly', typeVersion: 1, group: 'trigger', icon: 'hand-pointer', color: 'var(--text-color--subtle)', inputs: 0, outputs: out1, aliases: ['trigger manually', 'execute'] },
  { type: b + 'executeWorkflowTrigger', displayName: 'When Executed by Another Workflow', defaultName: 'When Executed by Another Workflow', description: 'Runs the flow when called by the Execute Workflow node from a different workflow', typeVersion: 1.1, group: 'trigger', icon: 'sitemap', color: 'var(--text-color--subtle)', inputs: 0, outputs: out1, aliases: ['sub-workflow', 'subworkflow'] },
  { type: b + 'scheduleTrigger', displayName: 'Schedule Trigger', defaultName: 'Schedule Trigger', description: 'Runs the flow every day, hour, or custom interval', typeVersion: 1.2, group: 'trigger', icon: 'clock', color: 'var(--color--blue-400, #5b9dff)', inputs: 0, outputs: out1, aliases: ['cron', 'on a schedule', 'timer'] },
  { type: b + 'webhook', displayName: 'Webhook', defaultName: 'Webhook', description: 'Runs the flow on receiving an HTTP request', typeVersion: 2.1, group: 'trigger', icon: 'bolt', color: 'var(--color--orange-400, #ff9a5c)', inputs: 0, outputs: out1, aliases: ['on webhook call', 'http'] },
  { type: b + 'errorTrigger', displayName: 'Error Trigger', defaultName: 'Error Trigger', description: 'Triggers the workflow when another workflow has an error', typeVersion: 1, group: 'trigger', icon: 'triangle-exclamation', color: 'var(--color--red-400, #ff6b6b)', inputs: 0, outputs: out1, aliases: ['failure', 'error workflow'] },
  { type: b + 'chatTrigger', displayName: 'Chat Trigger', defaultName: 'When chat message received', description: 'Runs the workflow when a chat message is received', typeVersion: 1.1, group: 'trigger', icon: 'comments', color: 'var(--color--purple-400, #a78bfa)', inputs: 0, outputs: out1, aliases: ['chat', 'message', 'on chat message'] },
  { type: b + 'agent', displayName: 'AI Agent', defaultName: 'AI Agent', description: 'Generates an action plan and executes it. Can use external tools.', typeVersion: 2.2, group: 'ai', icon: 'robot', color: 'var(--color--purple-400, #a78bfa)', inputs: 1, outputs: out1, aliases: ['agent', 'llm', 'tools', 'ai'], aiInputs: [{ type: 'ai_languageModel', label: 'Chat Model', required: true }, { type: 'ai_memory', label: 'Memory' }, { type: 'ai_tool', label: 'Tool', multiple: true }] },
  { type: b + 'informationExtractor', displayName: 'Information Extractor', defaultName: 'Information Extractor', description: 'Extract information from text in a structured format', typeVersion: 1.2, group: 'ai', icon: 'wand-magic-sparkles', color: 'var(--color--purple-400, #a78bfa)', inputs: 1, outputs: out1, aliases: ['extract', 'parse', 'ai', 'structured', 'llm'], aiInputs: [{ type: 'ai_languageModel', label: 'Model', required: true }] },
  { type: b + 'chainLlm', displayName: 'Basic LLM Chain', defaultName: 'Basic LLM Chain', description: 'A simple chain to prompt a large language model', typeVersion: 1.7, group: 'ai', icon: 'link', color: 'var(--color--purple-400, #a78bfa)', inputs: 1, outputs: out1, aliases: ['llm', 'chain', 'prompt', 'ai'], aiInputs: [{ type: 'ai_languageModel', label: 'Model', required: true }] },
  { type: b + 'lmChatOpenAi', displayName: 'OpenAI Chat Model', defaultName: 'OpenAI Chat Model', description: 'Chat model for OpenAI and OpenAI-compatible endpoints (e.g. OmniRoute)', typeVersion: 1.2, group: 'ai', icon: 'brain', color: 'var(--color--purple-400, #a78bfa)', inputs: 0, outputs: [], aliases: ['openai', 'gpt', 'llm', 'omniroute'], aiOutput: 'ai_languageModel' },
  { type: b + 'lmChatAnthropic', displayName: 'Anthropic Chat Model', defaultName: 'Anthropic Chat Model', description: 'Language Model Anthropic (Claude)', typeVersion: 1.3, group: 'ai', icon: 'brain', color: 'var(--color--purple-400, #a78bfa)', inputs: 0, outputs: [], aliases: ['claude', 'llm'], aiOutput: 'ai_languageModel' },
  { type: b + 'lmChatOllama', displayName: 'Ollama Chat Model', defaultName: 'Ollama Chat Model', description: 'Language Model Ollama (local models)', typeVersion: 1, group: 'ai', icon: 'brain', color: 'var(--color--purple-400, #a78bfa)', inputs: 0, outputs: [], aliases: ['local', 'llm', 'llama'], aiOutput: 'ai_languageModel' },
  { type: b + 'memoryBufferWindow', displayName: 'Simple Memory', defaultName: 'Simple Memory', description: 'Stores in n8n memory, so no credentials required', typeVersion: 1.3, group: 'ai', icon: 'database', color: 'var(--color--purple-400, #a78bfa)', inputs: 0, outputs: [], aliases: ['memory', 'window buffer', 'chat history'], aiOutput: 'ai_memory' },
  { type: b + 'toolCode', displayName: 'Code Tool', defaultName: 'Code Tool', description: 'Write a tool in JS code', typeVersion: 1.3, group: 'ai', icon: 'code', color: 'var(--color--purple-400, #a78bfa)', inputs: 0, outputs: [], aliases: ['tool', 'javascript'], aiOutput: 'ai_tool' },
  { type: b + 'toolHttpRequest', displayName: 'HTTP Request Tool', defaultName: 'HTTP Request Tool', description: 'Makes an HTTP request and returns the response data', typeVersion: 1.1, group: 'ai', icon: 'globe', color: 'var(--color--purple-400, #a78bfa)', inputs: 0, outputs: [], aliases: ['tool', 'api'], aiOutput: 'ai_tool' },
  { type: b + 'toolWorkflow', displayName: 'Call n8n Workflow Tool', defaultName: 'Call n8n Workflow Tool', description: 'Uses another n8n workflow as a tool', typeVersion: 2.2, group: 'ai', icon: 'sitemap', color: 'var(--color--purple-400, #a78bfa)', inputs: 0, outputs: [], aliases: ['tool', 'sub-workflow'], aiOutput: 'ai_tool' },
  { type: b + 'mediaLearning', displayName: 'Media Learning', defaultName: 'Media Learning', description: 'Learns from a video, GitHub repository or web page link: summary, what I learned and actionable notes', typeVersion: 1, group: 'ai', icon: 'graduation-cap', color: 'var(--color--purple-400, #a78bfa)', inputs: 1, outputs: out1, aliases: ['video', 'youtube', 'reel', 'instagram', 'github', 'repository', 'learn', 'summarize', 'transcript', 'öğren'], aiInputs: [{ type: 'ai_languageModel', label: 'Chat Model' }] },
  { type: b + 'paymentReport', displayName: 'Payment Report', defaultName: 'Payment Report', description: 'Combines Gmail receipts, Google Drive invoices and Google Play receipts into a deduplicated monthly payment report', typeVersion: 1, group: 'transform', icon: 'receipt', color: 'var(--color--green-500, #22c55e)', inputs: 1, outputs: out1, aliases: ['subscription', 'abonelik', 'ödeme', 'fatura', 'invoice', 'receipt', 'makbuz', 'gmail', 'drive', 'google play'] },
  { type: b + 'subscriptionTracker', displayName: 'Subscription Tracker', defaultName: 'Subscription Tracker', description: 'Detects new subscriptions and alerts on upcoming renewals and failed payments', typeVersion: 1, group: 'transform', icon: 'calendar-check', color: 'var(--color--orange-400, #fb923c)', inputs: 1, outputs: out1, aliases: ['subscription', 'abonelik', 'renewal', 'yenileme', 'payment failed', 'reminder', 'hatırlatma'] },
  { type: b + 'gmail', displayName: 'Gmail', defaultName: 'Gmail', description: 'Consume the Gmail API: read, send and label messages', typeVersion: 2.1, group: 'app', icon: 'envelope', color: 'var(--color--red-400, #ea4335)', inputs: 1, outputs: out1, aliases: ['email', 'mail', 'google', 'inbox', 'receipt'], actions: [
    { section: 'Triggers', name: 'On message received', description: 'Triggers the workflow when a new email is received', nodeType: 'gmailTrigger', parameters: {} },
    { section: 'Draft actions', name: 'Create a draft', description: 'Create a draft', parameters: { resource: 'draft', operation: 'create' } },
    { section: 'Draft actions', name: 'Delete a draft', description: 'Delete a draft', parameters: { resource: 'draft', operation: 'delete' } },
    { section: 'Draft actions', name: 'Get a draft', description: 'Get a draft', parameters: { resource: 'draft', operation: 'get' } },
    { section: 'Draft actions', name: 'Get many drafts', description: 'Get many drafts', parameters: { resource: 'draft', operation: 'getAll' } },
    { section: 'Label actions', name: 'Create a label', description: 'Create a label', parameters: { resource: 'label', operation: 'create' } },
    { section: 'Label actions', name: 'Delete a label', description: 'Delete a label', parameters: { resource: 'label', operation: 'delete' } },
    { section: 'Label actions', name: 'Get a label', description: 'Get a label info', parameters: { resource: 'label', operation: 'get' } },
    { section: 'Label actions', name: 'Get many labels', description: 'Get many labels', parameters: { resource: 'label', operation: 'getAll' } },
    { section: 'Message actions', name: 'Add label to a message', description: 'Add label to a message', parameters: { resource: 'message', operation: 'addLabels' } },
    { section: 'Message actions', name: 'Delete a message', description: 'Immediately and permanently delete a message', parameters: { resource: 'message', operation: 'delete' } },
    { section: 'Message actions', name: 'Get a message', description: 'Get a message', parameters: { resource: 'message', operation: 'get' } },
    { section: 'Message actions', name: 'Get many messages', description: 'Read messages, filtered by search, sender, date or label', parameters: { resource: 'message', operation: 'getAll' } },
    { section: 'Message actions', name: 'Mark a message as read', description: 'Mark a message as read', parameters: { resource: 'message', operation: 'markAsRead' } },
    { section: 'Message actions', name: 'Mark a message as unread', description: 'Mark a message as unread', parameters: { resource: 'message', operation: 'markAsUnread' } },
    { section: 'Message actions', name: 'Remove label from a message', description: 'Remove label from a message', parameters: { resource: 'message', operation: 'removeLabels' } },
    { section: 'Message actions', name: 'Reply to a message', description: 'Reply to a message', parameters: { resource: 'message', operation: 'reply' } },
    { section: 'Message actions', name: 'Send a message', description: 'Send a message', parameters: { resource: 'message', operation: 'send' } },
    { section: 'Thread actions', name: 'Add label to thread', description: 'Add label to thread', parameters: { resource: 'thread', operation: 'addLabels' } },
    { section: 'Thread actions', name: 'Delete a thread', description: 'Immediately and permanently delete a thread and its messages', parameters: { resource: 'thread', operation: 'delete' } },
    { section: 'Thread actions', name: 'Get a thread', description: 'Get a thread', parameters: { resource: 'thread', operation: 'get' } },
    { section: 'Thread actions', name: 'Get many threads', description: 'Get many threads', parameters: { resource: 'thread', operation: 'getAll' } },
    { section: 'Thread actions', name: 'Remove label from thread', description: 'Remove label from thread', parameters: { resource: 'thread', operation: 'removeLabels' } },
    { section: 'Thread actions', name: 'Reply to a thread', description: 'Reply to a message in a thread', parameters: { resource: 'thread', operation: 'reply' } },
    { section: 'Thread actions', name: 'Trash thread', description: 'Move a thread to the trash', parameters: { resource: 'thread', operation: 'trash' } },
    { section: 'Thread actions', name: 'Untrash thread', description: 'Recover a thread from the trash', parameters: { resource: 'thread', operation: 'untrash' } },
  ] },
  { type: b + 'googleSheets', displayName: 'Google Sheets', defaultName: 'Google Sheets', description: 'Read, update and write data to Google Sheets', typeVersion: 4.7, group: 'app', icon: 'table', color: 'var(--color--green-500, #0f9d58)', inputs: 1, outputs: out1, aliases: ['spreadsheet', 'excel', 'google', 'table', 'rows'], actions: [
    { section: 'Document actions', name: 'Create spreadsheet', description: 'Create a spreadsheet', parameters: { resource: 'spreadsheet', operation: 'create' } },
    { section: 'Document actions', name: 'Delete spreadsheet', description: 'Permanently delete a spreadsheet', parameters: { resource: 'spreadsheet', operation: 'delete' } },
    { section: 'Sheet within document actions', name: 'Append row in sheet', description: 'Create a new row in a sheet', parameters: { resource: 'sheet', operation: 'append' } },
    { section: 'Sheet within document actions', name: 'Append or update row in sheet', description: 'Append a new row or update the current one if it already exists', parameters: { resource: 'sheet', operation: 'appendOrUpdate' } },
    { section: 'Sheet within document actions', name: 'Clear sheet', description: 'Delete all the contents or a part of a sheet', parameters: { resource: 'sheet', operation: 'clear' } },
    { section: 'Sheet within document actions', name: 'Create sheet', description: 'Create a new sheet', parameters: { resource: 'sheet', operation: 'create' } },
    { section: 'Sheet within document actions', name: 'Delete sheet', description: 'Permanently delete a sheet', parameters: { resource: 'sheet', operation: 'delete' } },
    { section: 'Sheet within document actions', name: 'Delete rows or columns from sheet', description: 'Delete columns or rows from a sheet', parameters: { resource: 'sheet', operation: 'remove' } },
    { section: 'Sheet within document actions', name: 'Get row(s) in sheet', description: 'Retrieve one or more rows from a sheet', parameters: { resource: 'sheet', operation: 'read' } },
    { section: 'Sheet within document actions', name: 'Update row in sheet', description: 'Update an existing row in a sheet', parameters: { resource: 'sheet', operation: 'update' } },
  ] },
  { type: b + 'googleDrive', displayName: 'Google Drive', defaultName: 'Google Drive', description: 'Access data on Google Drive', typeVersion: 3, group: 'app', icon: 'hard-drive', color: 'var(--color--blue-400, #1a73e8)', inputs: 1, outputs: out1, aliases: ['files', 'folder', 'storage', 'google', 'upload', 'download'], actions: [
    { section: 'File actions', name: 'Copy file', description: 'Create a copy of an existing file', parameters: { resource: 'file', operation: 'copy' } },
    { section: 'File actions', name: 'Delete a file', description: 'Permanently delete a file', parameters: { resource: 'file', operation: 'delete' } },
    { section: 'File actions', name: 'Download file', description: 'Download a file', parameters: { resource: 'file', operation: 'download' } },
    { section: 'File actions', name: 'Move file', description: 'Move a file to another folder', parameters: { resource: 'file', operation: 'move' } },
    { section: 'File actions', name: 'Upload file', description: 'Upload an existing file to Google Drive', parameters: { resource: 'file', operation: 'upload' } },
    { section: 'Folder actions', name: 'Create folder', description: 'Create a folder', parameters: { resource: 'folder', operation: 'create' } },
    { section: 'Folder actions', name: 'Delete folder', description: 'Permanently delete a folder', parameters: { resource: 'folder', operation: 'delete' } },
    { section: 'File/Folder actions', name: 'Search files and folders', description: 'Search or list files and folders', parameters: { resource: 'fileFolder', operation: 'search' } },
  ] },
  { type: b + 'telegram', displayName: 'Telegram', defaultName: 'Telegram', description: 'Sends data to Telegram', typeVersion: 1.2, group: 'app', icon: 'paper-plane', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['bot', 'message', 'chat'], actions: [
    { section: 'Triggers', name: 'On message', description: 'Triggers the workflow when a message (or another update) arrives for the bot', nodeType: 'telegramTrigger', parameters: {} },
    { section: 'Message actions', name: 'Send a text message', description: 'Send a text message to a chat', parameters: { resource: 'message', operation: 'sendMessage' } },
    { section: 'Message actions', name: 'Edit a text message', description: 'Edit a text message of a chat', parameters: { resource: 'message', operation: 'editMessageText' } },
    { section: 'Message actions', name: 'Delete a chat message', description: 'Delete a message of a chat', parameters: { resource: 'message', operation: 'deleteMessage' } },
  ] },
  { type: b + 'slack', displayName: 'Slack', defaultName: 'Slack', description: 'Consume Slack API', typeVersion: 2.3, group: 'app', icon: 'comment-dots', color: 'var(--color--purple-400, #a78bfa)', inputs: 1, outputs: out1, aliases: ['message', 'channel', 'chat'], actions: [
    { section: 'Message actions', name: 'Send a message', description: 'Post a message to a channel', parameters: { resource: 'message', operation: 'post' } },
    { section: 'Message actions', name: 'Update a message', description: 'Update a message', parameters: { resource: 'message', operation: 'update' } },
    { section: 'Message actions', name: 'Delete a message', description: 'Delete a message', parameters: { resource: 'message', operation: 'delete' } },
  ] },
  { type: b + 'discord', displayName: 'Discord', defaultName: 'Discord', description: 'Sends data to Discord', typeVersion: 2, group: 'app', icon: 'comment-dots', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['message', 'channel', 'webhook', 'bot'] },
  { type: b + 'set', displayName: 'Edit Fields (Set)', defaultName: 'Edit Fields', description: 'Modify, add, or remove item fields', typeVersion: 3.5, group: 'transform', icon: 'pen-to-square', color: 'var(--color--purple-400, #8f86ff)', inputs: 1, outputs: out1, aliases: ['set', 'edit fields'] },
  { type: b + 'if', displayName: 'If', defaultName: 'If', description: 'Route items to different branches (true/false)', typeVersion: 2.2, group: 'flow', icon: 'code-branch', color: 'var(--color--green-400, #6bd18a)', inputs: 1, outputs: ['true', 'false'], aliases: ['condition', 'branch'] },
  { type: b + 'switch', displayName: 'Switch', defaultName: 'Switch', description: 'Route items depending on defined expression or rules', typeVersion: 3.2, group: 'flow', icon: 'route', color: 'var(--color--green-400, #6bd18a)', inputs: 1, outputs: ['0', '1'], aliases: ['router', 'case'] },
  { type: b + 'merge', displayName: 'Merge', defaultName: 'Merge', description: 'Merges data of multiple streams once data from both is available', typeVersion: 3.2, group: 'flow', icon: 'code-merge', color: 'var(--color--green-400, #6bd18a)', inputs: 2, outputs: out1, aliases: ['join', 'combine'] },
  { type: b + 'splitInBatches', displayName: 'Loop Over Items (Split in Batches)', defaultName: 'Loop Over Items', description: 'Split data into batches and iterate over each batch', typeVersion: 3, group: 'flow', icon: 'repeat', color: 'var(--color--green-400, #6bd18a)', inputs: 1, outputs: ['done', 'loop'], aliases: ['loop', 'batch'] },
  { type: b + 'wait', displayName: 'Wait', defaultName: 'Wait', description: 'Wait before continuing with execution', typeVersion: 1.1, group: 'flow', icon: 'pause', color: 'var(--text-color--subtle)', inputs: 1, outputs: out1, aliases: ['delay', 'pause'] },
  { type: b + 'filter', displayName: 'Filter', defaultName: 'Filter', description: 'Remove items matching a condition', typeVersion: 2.2, group: 'transform', icon: 'filter', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1 },
  { type: b + 'sort', displayName: 'Sort', defaultName: 'Sort', description: 'Change items order', typeVersion: 1, group: 'transform', icon: 'arrow-down-a-z', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1 },
  { type: b + 'limit', displayName: 'Limit', defaultName: 'Limit', description: 'Restrict the number of items', typeVersion: 1, group: 'transform', icon: 'scissors', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1 },
  { type: b + 'removeDuplicates', displayName: 'Remove Duplicates', defaultName: 'Remove Duplicates', description: 'Delete items with matching field values', typeVersion: 2, group: 'transform', icon: 'clone', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['dedupe', 'deduplicate', 'duplicates'] },
  { type: b + 'aggregate', displayName: 'Aggregate', defaultName: 'Aggregate', description: 'Combine a field from many items into a list in a single item', typeVersion: 1, group: 'transform', icon: 'object-group', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['group', 'combine'] },
  { type: b + 'splitOut', displayName: 'Split Out', defaultName: 'Split Out', description: 'Turn a list inside item(s) into separate items', typeVersion: 1, group: 'transform', icon: 'object-ungroup', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['split', 'explode'] },
  { type: b + 'summarize', displayName: 'Summarize', defaultName: 'Summarize', description: 'Sum, count, max, etc. across items', typeVersion: 1.1, group: 'transform', icon: 'calculator', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['pivot', 'sum', 'count'] },
  { type: b + 'compareDatasets', displayName: 'Compare Datasets', defaultName: 'Compare Datasets', description: 'Compare two inputs for changes', typeVersion: 2.3, group: 'transform', icon: 'code-compare', color: 'var(--color--blue-400, #5b9dff)', inputs: 2, outputs: ['In A only', 'Same', 'Different', 'In B only'] },
  { type: b + 'dateTime', displayName: 'Date & Time', defaultName: 'Date & Time', description: 'Allows you to manipulate date and time values', typeVersion: 2, group: 'transform', icon: 'calendar', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['date', 'time'] },
  { type: b + 'crypto', displayName: 'Crypto', defaultName: 'Crypto', description: 'Provide cryptographic utilities', typeVersion: 1, group: 'transform', icon: 'lock', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['hash', 'hmac', 'sign'] },
  { type: b + 'code', displayName: 'Code', defaultName: 'Code', description: 'Run custom JavaScript code', typeVersion: 2, group: 'transform', icon: 'code', color: 'var(--color--orange-400, #ff9a5c)', inputs: 1, outputs: out1, aliases: ['javascript', 'js', 'script'] },
  { type: b + 'httpRequest', displayName: 'HTTP Request', defaultName: 'HTTP Request', description: 'Makes an HTTP request and returns the response data', typeVersion: 4.2, group: 'helpers', icon: 'globe', color: 'var(--text-color--subtle)', inputs: 1, outputs: out1, aliases: ['api', 'fetch', 'request', 'rest'] },
  { type: b + 'respondToWebhook', displayName: 'Respond to Webhook', defaultName: 'Respond to Webhook', description: 'Returns data for Webhook', typeVersion: 1.4, group: 'helpers', icon: 'reply', color: 'var(--color--orange-400, #ff9a5c)', inputs: 1, outputs: out1 },
  { type: b + 'executeWorkflow', displayName: 'Execute Workflow', defaultName: 'Execute Workflow', description: 'Execute another workflow', typeVersion: 1.2, group: 'helpers', icon: 'sitemap', color: 'var(--text-color--subtle)', inputs: 1, outputs: out1, aliases: ['sub-workflow', 'subworkflow'] },
  { type: b + 'readWriteFile', displayName: 'Read/Write Files from Disk', defaultName: 'Read/Write Files from Disk', description: 'Read or write files from the computer that runs n8n', typeVersion: 1, group: 'transform', icon: 'file-lines', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['binary', 'file', 'text', 'csv', 'read', 'write'] },
  { type: b + 'convertToFile', displayName: 'Convert to File', defaultName: 'Convert to File', description: 'Convert JSON data to binary data', typeVersion: 1.1, group: 'transform', icon: 'file-export', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['csv', 'html', 'json', 'text', 'base64', 'binary'] },
  { type: b + 'extractFromFile', displayName: 'Extract from File', defaultName: 'Extract from File', description: 'Convert binary data to JSON', typeVersion: 1, group: 'transform', icon: 'file-import', color: 'var(--color--blue-400, #5b9dff)', inputs: 1, outputs: out1, aliases: ['csv', 'json', 'text', 'xml', 'binary'] },
  { type: b + 'xml', displayName: 'XML', defaultName: 'XML', description: 'Convert data from and to XML', typeVersion: 1, group: 'transform', icon: 'file-code', color: 'var(--color--green-400, #4cbf7a)', inputs: 1, outputs: out1, aliases: ['xml to json', 'json to xml'] },
  { type: b + 'html', displayName: 'HTML', defaultName: 'HTML', description: 'Work with HTML: extract content with CSS selectors', typeVersion: 1.2, group: 'transform', icon: 'code', color: 'var(--color--green-400, #4cbf7a)', inputs: 1, outputs: out1, aliases: ['extract', 'scrape', 'css selector'] },
  { type: b + 'markdown', displayName: 'Markdown', defaultName: 'Markdown', description: 'Convert data between Markdown and HTML', typeVersion: 1, group: 'transform', icon: 'hashtag', color: 'var(--color--green-400, #4cbf7a)', inputs: 1, outputs: out1, aliases: ['html'] },
  { type: b + 'rssFeedRead', displayName: 'RSS Read', defaultName: 'RSS Read', description: 'Reads data from an RSS or Atom feed', typeVersion: 1.2, group: 'transform', icon: 'rss', color: 'var(--color--orange-400, #ff9a5c)', inputs: 1, outputs: out1, aliases: ['feed', 'atom'] },
  { type: b + 'executeCommand', displayName: 'Execute Command', defaultName: 'Execute Command', description: 'Executes a command on the computer that runs n8n', typeVersion: 1, group: 'helpers', icon: 'terminal', color: 'var(--text-color--subtle)', inputs: 1, outputs: out1, aliases: ['shell', 'bash', 'terminal'] },
  { type: b + 'localFileTrigger', displayName: 'Local File Trigger', defaultName: 'Local File Trigger', description: 'Triggers a workflow on file system changes', typeVersion: 1, group: 'trigger', icon: 'folder-open', color: 'var(--color--blue-400, #5b9dff)', inputs: 0, outputs: out1, aliases: ['watch', 'folder', 'file change'] },
  { type: b + 'gmailTrigger', displayName: 'Gmail Trigger', defaultName: 'Gmail Trigger', description: 'Fetches emails from Gmail and starts the workflow on specified polling intervals.', typeVersion: 1.3, group: 'trigger', icon: 'envelope', color: 'var(--color--red-400, #ea4335)', inputs: 0, outputs: out1, aliases: ['email', 'mail', 'google', 'inbox', 'on app event', 'message received'], actions: [{ section: 'Triggers', name: 'On message received', description: 'Triggers the workflow when a new email is received', nodeType: 'gmailTrigger', parameters: {} }] },
  { type: b + 'telegramTrigger', displayName: 'Telegram Trigger', defaultName: 'Telegram Trigger', description: 'Starts the workflow on a Telegram update', typeVersion: 1.2, group: 'trigger', icon: 'paper-plane', color: 'var(--color--blue-400, #5b9dff)', inputs: 0, outputs: out1, aliases: ['telegram', 'bot', 'message', 'on app event'], actions: [{ section: 'Triggers', name: 'On message', description: 'Triggers the workflow when a message (or another update) arrives for the bot', nodeType: 'telegramTrigger', parameters: {} }] },
  { type: b + 'noOp', displayName: 'No Operation, do nothing', defaultName: 'No Operation, do nothing', description: 'No Operation', typeVersion: 1, group: 'helpers', icon: 'arrow-right', color: 'var(--text-color--subtle)', inputs: 1, outputs: out1, aliases: ['nothing', 'noop'] },
  { type: b + 'stopAndError', displayName: 'Stop and Error', defaultName: 'Stop and Error', description: 'Throw an error in the workflow', typeVersion: 1, group: 'helpers', icon: 'triangle-exclamation', color: 'var(--color--red-400, #ff6b6b)', inputs: 1, outputs: [], aliases: ['throw', 'fail'] },
];

export const STICKY_TYPE = b + 'stickyNote';
export const STICKY_DESCRIPTION = { type: STICKY_TYPE, displayName: 'Sticky Note', defaultName: 'Sticky Note', typeVersion: 1 };

const byType = new Map(NODE_TYPES.map((t) => [t.type, t]));
export const getNodeType = (type: string) => byType.get(type);
export const isTrigger = (type: string) => byType.get(type)?.group === 'trigger';

/** Parametrelere bağlı çıkış listesi (Switch kuralları, hata çıkışı). Tuval ve çalıştırıcı aynı işlevi kullanır. */
export function outputsFor(node: { type: string; parameters: Record<string, unknown>; onError?: string }): string[] {
  const t = byType.get(node.type);
  let outs = t ? [...t.outputs] : [''];
  if (node.type === b + 'switch') {
    const p = node.parameters as { mode?: string; numberOutputs?: number; rules?: { values?: Array<{ renameOutput?: boolean; outputKey?: string }> }; options?: { fallbackOutput?: string | number } };
    if (p.mode === 'expression') outs = Array.from({ length: Number(p.numberOutputs ?? 4) }, (_, i) => String(i));
    else {
      const rules = p.rules?.values ?? [{}, {}];
      outs = rules.map((r, i) => (r.renameOutput && r.outputKey ? r.outputKey : String(i)));
      if (p.options?.fallbackOutput === 'extra') outs.push('Fallback');
    }
  }
  if (node.onError === 'continueErrorOutput') outs.push('Error');
  return outs;
}

/** Düğüm kartı altındaki kısa alt başlık (n8n'de düğüm açıklamasındaki `subtitle`). */
export function subtitleFor(node: { type: string; parameters: Record<string, unknown>; disabled?: boolean }): string {
  if (node.disabled) return 'deactivated';
  const p = node.parameters;
  const str = (v: unknown) => (typeof v === 'string' && !v.startsWith('=') ? v : '');
  switch (node.type) {
    case b + 'set': return str(p.mode) || 'manual';
    case b + 'httpRequest': return `${str(p.method) || 'GET'}: ${str(p.url)}`.replace(/: $/, '');
    case b + 'webhook': return `${str(p.httpMethod) || 'GET'}: ${str(p.path)}`.replace(/: $/, '');
    case b + 'merge': return str(p.mode) || 'append';
    case b + 'switch': return str(p.mode) || 'rules';
    case b + 'dateTime': return str(p.action);
    case b + 'crypto': return str(p.action) || 'hash';
    case b + 'informationExtractor': return '';
    case b + 'gmailTrigger': return 'messageReceived';
    case b + 'telegramTrigger': return (Array.isArray(p.updates) && p.updates.length ? p.updates : ['message']).join(', ');
    case b + 'googleSheets': return `${str(p.resource) || 'sheet'}: ${str(p.operation) || (str(p.resource) === 'spreadsheet' ? 'create' : 'read')}`;
    case b + 'googleDrive': return `${str(p.resource) || 'file'}: ${str(p.operation) || 'download'}`;
    case b + 'gmail': return `${str(p.resource) || 'message'}: ${str(p.operation) || 'getAll'}`;
    case b + 'paymentReport': return `report: ${str(p.output) || 'report'}`;
    case b + 'subscriptionTracker': return 'alerts';
    case b + 'mediaLearning': return `${str(p.sourceType) || 'auto'}: ${str(p.outputMode) || 'summary'}`;
    default: return '';
  }
}

/** Düğümün parametrelerine göre gereken kimlik bilgisi türleri (NDV'deki "Credential to connect with" alanı). */
export function credentialsFor(node: { type: string; parameters: Record<string, unknown> }): string[] {
  const p = node.parameters;
  if (node.type === b + 'httpRequest' && p.authentication === 'genericCredentialType') return [String(p.genericAuthType ?? 'httpHeaderAuth')];
  if (node.type === b + 'webhook') return p.authentication === 'basicAuth' ? ['httpBasicAuth'] : p.authentication === 'headerAuth' ? ['httpHeaderAuth'] : [];
  if (node.type === b + 'telegram' || node.type === b + 'telegramTrigger') return ['telegramApi'];
  if (node.type === b + 'gmail' || node.type === b + 'gmailTrigger') return ['gmailOAuth2Api'];
  if (node.type === b + 'googleSheets') return ['googleSheetsOAuth2Api'];
  if (node.type === b + 'googleDrive') return ['googleDriveOAuth2Api'];
  if (node.type === b + 'slack') return ['slackApi'];
  if (node.type === b + 'discord') return [node.parameters.authentication === 'botToken' ? 'discordBotApi' : 'discordWebhookApi'];
  if (node.type === b + 'lmChatOpenAi') return ['openAiApi'];
  if (node.type === b + 'lmChatAnthropic') return ['anthropicApi'];
  if (node.type === b + 'lmChatOllama') return ['ollamaApi'];
  return [];
}
