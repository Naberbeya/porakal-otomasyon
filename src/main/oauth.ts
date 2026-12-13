// Google OAuth2 (yetkilendirme kodu + PKCE, yerel döngü adresi): kullanıcının kendi OAuth istemcisiyle çalışır; istemci sırrı ve belirteçler yalnız kasada tutulur.
import crypto from 'node:crypto';
import http from 'node:http';
import type { Vault } from './vault';
import { isGoogleOAuthType } from '../credentials/types';

const b64url = (b: Buffer) => b.toString('base64url');

async function tokenRequest(tokenUri: string, form: Record<string, string>): Promise<{ access_token: string; refresh_token?: string; expires_in?: number }> {
  const res = await fetch(tokenUri, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form), signal: AbortSignal.timeout(30_000) });
  const j = (await res.json().catch(() => ({}))) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google token request failed: ${j.error_description ?? j.error ?? `HTTP ${res.status}`}`);
  return j as { access_token: string; refresh_token?: string; expires_in?: number };
}

/** Tarayıcıda Google girişini başlatır, geri dönüşü yerel bir sunucuyla yakalar ve belirteçleri kimlik bilgisine yazar. */
export async function connectGoogle(vault: Vault, id: string, openUrl: (url: string) => void | Promise<void>): Promise<void> {
  const cred = vault.resolve(id);
  if (!cred || !isGoogleOAuthType(cred.type)) throw new Error('Google OAuth2 credential not found');
  const d = cred.data;
  if (!d.clientId?.trim() || !d.clientSecret?.trim()) throw new Error('Enter the Client ID and Client Secret, save the credential, then sign in');
  const verifier = b64url(crypto.randomBytes(32));
  const state = b64url(crypto.randomBytes(16));
  const code = await new Promise<{ code: string; redirect: string }>((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (u.pathname !== '/oauth2/callback') { res.writeHead(404).end(); return; }
      const err = u.searchParams.get('error');
      const ok = !err && u.searchParams.get('state') === state && !!u.searchParams.get('code');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8"><title>Porakal Otomasyon</title><body style="font:16px system-ui;padding:48px;text-align:center"><h2>${ok ? 'Bağlandı' : 'Bağlanamadı'}</h2><p>${ok ? 'Bu sekmeyi kapatıp Porakal Otomasyon\'a dönebilirsiniz.' : 'Porakal Otomasyon\'a dönüp tekrar deneyin.'}</p></body>`);
      const port = (server.address() as { port: number }).port; // close() sonrası address() null döner
      clearTimeout(timer); server.close();
      if (err) reject(new Error(`Google sign-in was not completed: ${err}`));
      else if (!ok) reject(new Error('Google sign-in returned an unexpected response'));
      else resolve({ code: u.searchParams.get('code')!, redirect: `http://127.0.0.1:${port}/oauth2/callback` });
    });
    const timer = setTimeout(() => { server.close(); reject(new Error('Google sign-in timed out after 3 minutes')); }, 180_000);
    server.once('error', reject);
    server.listen(0, '127.0.0.1', async () => {
      const port = (server.address() as { port: number }).port;
      const url = new URL(d.authUri || 'https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: d.clientId.trim(), redirect_uri: `http://127.0.0.1:${port}/oauth2/callback`, response_type: 'code', scope: d.scope || 'https://www.googleapis.com/auth/gmail.readonly',
        access_type: 'offline', prompt: 'consent', state, code_challenge: b64url(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
      }).toString();
      try { await openUrl(url.toString()); } catch (e) { clearTimeout(timer); server.close(); reject(e as Error); }
    });
  });
  const t = await tokenRequest(d.tokenUri || 'https://oauth2.googleapis.com/token', {
    code: code.code, client_id: d.clientId.trim(), client_secret: d.clientSecret, redirect_uri: code.redirect, grant_type: 'authorization_code', code_verifier: verifier,
  });
  vault.setTokens(id, { accessToken: t.access_token, ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}), expiresAt: String(Date.now() + (t.expires_in ?? 3600) * 1000) });
}

/** Çalışma anı: erişim belirteci bitmişse (60 sn pay) yenileme belirteciyle yeniler ve kasaya yazar. */
export async function resolveGoogle(vault: Vault, id: string): Promise<Record<string, string> | null> {
  const c = vault.resolve(id);
  if (!c || !isGoogleOAuthType(c.type)) return null;
  const d = c.data;
  if (!d.accessToken && !d.refreshToken) throw new Error('The Google credential is not connected yet. Open it and press “Sign in with Google”.');
  if (d.accessToken && Number(d.expiresAt || 0) - Date.now() > 60_000) return d;
  if (!d.refreshToken) throw new Error('The Google access token expired and there is no refresh token. Sign in with Google again in the credential.');
  const t = await tokenRequest(d.tokenUri || 'https://oauth2.googleapis.com/token', { client_id: d.clientId, client_secret: d.clientSecret, refresh_token: d.refreshToken, grant_type: 'refresh_token' });
  const patch = { accessToken: t.access_token, expiresAt: String(Date.now() + (t.expires_in ?? 3600) * 1000), ...(t.refresh_token ? { refreshToken: t.refresh_token } : {}) };
  vault.setTokens(id, patch);
  return { ...d, ...patch };
}
