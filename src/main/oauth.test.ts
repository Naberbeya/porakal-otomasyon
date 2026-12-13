import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { connectGoogle, resolveGoogle } from './oauth';
import type { Vault } from './vault';

// Yerel sahte Google token ucu + sahte kasa (electron gerekmez). Gerçek Google'a istek atılmaz.
let server: http.Server; let base = '';
const forms: Array<Record<string, string>> = [];
let tokenReply: () => { status: number; json: unknown } = () => ({ status: 200, json: {} });
beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = ''; req.on('data', (c) => (raw += c));
    req.on('end', () => { forms.push(Object.fromEntries(new URLSearchParams(raw))); const o = tokenReply(); res.statusCode = o.status; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o.json)); });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { forms.length = 0; });

const fakeVault = (data: Record<string, string>) => {
  const state = { data: { ...data } };
  const vault = { resolve: (_id: string, type?: string) => (!type || type === 'gmailOAuth2Api' ? { type: 'gmailOAuth2Api', data: state.data } : null), setTokens: (_id: string, t: Record<string, string>) => { state.data = { ...state.data, ...t }; } };
  return { vault: vault as unknown as Vault, state };
};
const CRED = { clientId: 'cid', clientSecret: 'sec', scope: 'scope-x', authUri: 'http://placeholder/auth', baseUrl: base };

describe('Google OAuth', () => {
  it('connectGoogle: yetkilendirme adresi PKCE ile kurulur, kod belirtece çevrilir ve kasaya yazılır', async () => {
    tokenReply = () => ({ status: 200, json: { access_token: 'AT', refresh_token: 'RT', expires_in: 100 } });
    const { vault, state } = fakeVault({ ...CRED, tokenUri: `${base}/token` });
    let opened = '';
    await connectGoogle(vault, 'c1', async (url) => {
      opened = url; const u = new URL(url);
      void fetch(`${u.searchParams.get('redirect_uri')}?code=CODE&state=${u.searchParams.get('state')}`); // tarayıcının geri dönüşü
    });
    const u = new URL(opened);
    expect(u.searchParams.get('client_id')).toBe('cid'); expect(u.searchParams.get('scope')).toBe('scope-x'); expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(forms[0]).toMatchObject({ grant_type: 'authorization_code', code: 'CODE', client_secret: 'sec', client_id: 'cid' });
    expect(forms[0].redirect_uri).toBe(u.searchParams.get('redirect_uri'));
    expect(state.data.accessToken).toBe('AT'); expect(state.data.refreshToken).toBe('RT');
    expect(Number(state.data.expiresAt)).toBeGreaterThan(Date.now() + 90_000);
  });
  it('connectGoogle: yanlış state ve kullanıcı reddi hata verir; istemci bilgisi yoksa baştan reddeder', async () => {
    const a = fakeVault({ ...CRED, tokenUri: `${base}/token` });
    await expect(connectGoogle(a.vault, 'c1', async (url) => { const u = new URL(url); void fetch(`${u.searchParams.get('redirect_uri')}?code=X&state=yanlis`); })).rejects.toThrow('unexpected response');
    await expect(connectGoogle(a.vault, 'c1', async (url) => { const u = new URL(url); void fetch(`${u.searchParams.get('redirect_uri')}?error=access_denied`); })).rejects.toThrow('access_denied');
    const b = fakeVault({ ...CRED, clientId: '' });
    await expect(connectGoogle(b.vault, 'c1', async () => {})).rejects.toThrow('Client ID and Client Secret');
  });
  it('connectGoogle: belirteç ucu hata verirse Google\'ın açıklaması iletilir', async () => {
    tokenReply = () => ({ status: 400, json: { error: 'invalid_grant', error_description: 'Bad Request' } });
    const { vault } = fakeVault({ ...CRED, tokenUri: `${base}/token` });
    await expect(connectGoogle(vault, 'c1', async (url) => { const u = new URL(url); void fetch(`${u.searchParams.get('redirect_uri')}?code=C&state=${u.searchParams.get('state')}`); })).rejects.toThrow('Google token request failed: Bad Request');
  });
  it('resolveGoogle: süresi geçerliyse yenilemez; bitmişse yenileme belirteciyle yeniler ve yazar', async () => {
    const fresh = fakeVault({ ...CRED, tokenUri: `${base}/token`, accessToken: 'AT0', refreshToken: 'RT0', expiresAt: String(Date.now() + 600_000) });
    expect((await resolveGoogle(fresh.vault, 'c1'))!.accessToken).toBe('AT0'); expect(forms).toHaveLength(0);
    tokenReply = () => ({ status: 200, json: { access_token: 'AT1', expires_in: 3600 } });
    const old = fakeVault({ ...CRED, tokenUri: `${base}/token`, accessToken: 'AT0', refreshToken: 'RT0', expiresAt: String(Date.now() - 1000) });
    const r = await resolveGoogle(old.vault, 'c1');
    expect(forms[0]).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'RT0', client_id: 'cid', client_secret: 'sec' });
    expect(r!.accessToken).toBe('AT1'); expect(old.state.data.accessToken).toBe('AT1'); expect(old.state.data.refreshToken).toBe('RT0');
  });
  it('resolveGoogle: bağlanmamış kimlik bilgisi ve yenileme belirteci olmayan süresi dolmuş kayıt net hata verir', async () => {
    await expect(resolveGoogle(fakeVault({ ...CRED }).vault, 'c1')).rejects.toThrow('not connected yet');
    await expect(resolveGoogle(fakeVault({ ...CRED, accessToken: 'A', expiresAt: '1' }).vault, 'c1')).rejects.toThrow('no refresh token');
  });
});
