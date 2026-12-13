// Kimlik bilgisi türleri (UI formu + çalışma anı çözümü için ortak). Anahtar/parola tabanlı türler + Google OAuth2 (kullanıcının kendi OAuth istemcisi; SPEC).
export interface CredentialField { name: string; displayName: string; secret: boolean; default?: string; placeholder?: string; /** Formda gösterilmez; yalnız bağlanma akışı yazar (OAuth belirteçleri). */ hidden?: boolean }
export interface CredentialType { name: string; displayName: string; description: string; fields: CredentialField[]; /** Var ise formda "Sign in with Google" düğmesi çıkar: kullanıcı kendi OAuth istemcisini girer, belirteçler yerel döngü adresiyle alınır. */ oauth?: 'google'; /** Bağlanma yönergesi (formda gösterilir). */ help?: string }

export const CREDENTIAL_TYPES: CredentialType[] = [
  { name: 'httpHeaderAuth', displayName: 'Header Auth', description: 'Sends a custom header with every request', fields: [
    { name: 'name', displayName: 'Name', secret: false, placeholder: 'X-API-Key' }, { name: 'value', displayName: 'Value', secret: true }] },
  { name: 'httpBasicAuth', displayName: 'Basic Auth', description: 'HTTP Basic authentication (user and password)', fields: [
    { name: 'user', displayName: 'User', secret: false }, { name: 'password', displayName: 'Password', secret: true }] },
  { name: 'httpBearerAuth', displayName: 'Bearer Auth', description: 'Sends an Authorization: Bearer token', fields: [
    { name: 'token', displayName: 'Bearer Token', secret: true }] },
  { name: 'httpQueryAuth', displayName: 'Query Auth', description: 'Adds a query parameter to every request', fields: [
    { name: 'name', displayName: 'Name', secret: false, placeholder: 'api_key' }, { name: 'value', displayName: 'Value', secret: true }] },
  { name: 'openAiApi', displayName: 'OpenAI-compatible API', description: 'API key and base URL for an OpenAI-compatible endpoint (e.g. OmniRoute)', fields: [
    { name: 'apiKey', displayName: 'API Key', secret: true }, { name: 'baseUrl', displayName: 'Base URL', secret: false, default: 'http://localhost:20128/v1' }] },
  { name: 'anthropicApi', displayName: 'Anthropic API', description: 'API key for the Anthropic Messages API', fields: [
    { name: 'apiKey', displayName: 'API Key', secret: true }, { name: 'baseUrl', displayName: 'Base URL', secret: false, default: 'https://api.anthropic.com' }] },
  { name: 'ollamaApi', displayName: 'Ollama', description: 'Base URL of a local Ollama server', fields: [
    { name: 'baseUrl', displayName: 'Base URL', secret: false, default: 'http://localhost:11434' }] },
  ...googleOAuthTypes(),
  { name: 'telegramApi', displayName: 'Telegram API', description: 'Bot token from @BotFather', fields: [
    { name: 'accessToken', displayName: 'Access Token', secret: true }, { name: 'baseUrl', displayName: 'Base URL', secret: false, default: 'https://api.telegram.org' }] },
  { name: 'slackApi', displayName: 'Slack API', description: 'Bot User OAuth token (xoxb-…)', fields: [
    { name: 'accessToken', displayName: 'Access Token', secret: true }, { name: 'baseUrl', displayName: 'Base URL', secret: false, default: 'https://slack.com/api' }] },
  { name: 'discordBotApi', displayName: 'Discord Bot API', description: 'Bot token from the Discord developer portal', fields: [
    { name: 'token', displayName: 'Bot Token', secret: true }, { name: 'baseUrl', displayName: 'Base URL', secret: false, default: 'https://discord.com/api/v10' }] },
  { name: 'discordWebhookApi', displayName: 'Discord Webhook', description: 'Webhook URL of a Discord channel', fields: [
    { name: 'webhookUri', displayName: 'Webhook URL', secret: true, placeholder: 'https://discord.com/api/webhooks/…' }] },
];


export const GOOGLE_OAUTH_TYPES = ['gmailOAuth2Api', 'googleSheetsOAuth2Api', 'googleDriveOAuth2Api'] as const;
export const isGoogleOAuthType = (t: string) => (GOOGLE_OAUTH_TYPES as readonly string[]).includes(t);

/** Gmail / Google Sheets / Google Drive: aynı "kendi OAuth istemcin" akışı, farklı kapsam ve API adresi. */
function googleOAuthTypes(): CredentialType[] {
  const mk = (name: string, displayName: string, api: string, scope: string, baseUrl: string, note: string): CredentialType => ({
    name, displayName, description: 'Sign in with your Google account (uses your own Google Cloud OAuth client)', oauth: 'google',
    help: `Google Cloud Console → APIs & Services → Credentials → Create OAuth client ID (type: Desktop app). Enable the ${api}, paste the Client ID and Secret below, save, then press “Sign in with Google”. ${note}`,
    fields: [
      { name: 'clientId', displayName: 'Client ID', secret: false, placeholder: '…apps.googleusercontent.com' },
      { name: 'clientSecret', displayName: 'Client Secret', secret: true },
      { name: 'scope', displayName: 'Scope', secret: false, default: scope },
      { name: 'authUri', displayName: 'Auth URI', secret: false, default: 'https://accounts.google.com/o/oauth2/v2/auth' },
      { name: 'tokenUri', displayName: 'Token URI', secret: false, default: 'https://oauth2.googleapis.com/token' },
      { name: 'baseUrl', displayName: 'API Base URL', secret: false, default: baseUrl },
      { name: 'accessToken', displayName: 'Access Token', secret: true, hidden: true },
      { name: 'refreshToken', displayName: 'Refresh Token', secret: true, hidden: true },
      { name: 'expiresAt', displayName: 'Expires At', secret: false, hidden: true }],
  });
  return [
    mk('gmailOAuth2Api', 'Gmail OAuth2 API', 'Gmail API', 'https://www.googleapis.com/auth/gmail.readonly', 'https://gmail.googleapis.com', 'The default scope only reads mail; to send, label or delete use https://www.googleapis.com/auth/gmail.modify (or https://mail.google.com/ to delete permanently).'),
    mk('googleSheetsOAuth2Api', 'Google Sheets OAuth2 API', 'Google Sheets API', 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive.file', 'https://sheets.googleapis.com', 'The default scope reads and writes spreadsheets. To delete a spreadsheet or open files you did not create with this app, use https://www.googleapis.com/auth/drive.'),
    mk('googleDriveOAuth2Api', 'Google Drive OAuth2 API', 'Google Drive API', 'https://www.googleapis.com/auth/drive', 'https://www.googleapis.com', 'The default scope gives full Drive access; narrow it (for example drive.readonly or drive.file) if the workflow does not need it.'),
  ];
}

export const credentialType = (name: string) => CREDENTIAL_TYPES.find((t) => t.name === name);
/** Düzenleme formunda gizli alanlar için kullanılan yer tutucu: gelirse kayıtlı değer korunur. */
export const SECRET_PLACEHOLDER = '__n8n_BLANK_VALUE_e5362baf-c777-4d57-a609-6eaf1f9e87f6';
