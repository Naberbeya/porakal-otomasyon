// Kimlik bilgisi kasası: veriler işletim sistemi anahtarlığıyla (Electron safeStorage) şifrelenir; arayüze asla düz metin gizli değer gitmez.
import { safeStorage } from 'electron';
import { credentialType, SECRET_PLACEHOLDER } from '../credentials/types';
import type { CredentialListItem } from '../shared/types';
import type { Store } from '../store/db';

export class Vault {
  constructor(private store: Store) {}

  available() { return safeStorage.isEncryptionAvailable(); }

  private seal(data: Record<string, string>): string {
    if (!this.available()) throw new Error('Secure storage is not available on this system, credentials cannot be saved');
    return safeStorage.encryptString(JSON.stringify(data)).toString('base64');
  }
  private open(blob: string): Record<string, string> {
    return JSON.parse(safeStorage.decryptString(Buffer.from(blob, 'base64')));
  }

  list(): CredentialListItem[] { return this.store.listCredentials(); }

  /** Düzenleme formu için: gizli alanlar yer tutucuyla maskelenir. */
  getForEdit(id: string) {
    const r = this.store.getCredentialRaw(id);
    if (!r) return null;
    const t = credentialType(r.type);
    const data = this.open(r.data);
    const connected = !!(data.refreshToken || data.accessToken);
    for (const f of t?.fields ?? []) if (f.secret && data[f.name]) data[f.name] = SECRET_PLACEHOLDER;
    return { id: r.id, name: r.name, type: r.type, data, connected };
  }

  private clean(type: string, data: Record<string, string>, prev?: Record<string, string>): Record<string, string> {
    const t = credentialType(type);
    if (!t) throw new Error(`Unknown credential type '${type}'`);
    const out: Record<string, string> = {};
    for (const f of t.fields) {
      let v = String(data[f.name] ?? f.default ?? '');
      if ((f.secret && v === SECRET_PLACEHOLDER) || (f.hidden && !v)) v = prev?.[f.name] ?? '';
      out[f.name] = v;
    }
    return out;
  }

  create(name: string, type: string, data: Record<string, string>): string {
    if (!name.trim()) throw new Error('Credential name is required');
    return this.store.createCredential(name.trim(), type, this.seal(this.clean(type, data)));
  }

  update(id: string, name: string, data: Record<string, string>) {
    const r = this.store.getCredentialRaw(id);
    if (!r) throw new Error('Credential not found');
    if (!name.trim()) throw new Error('Credential name is required');
    this.store.updateCredential(id, { name: name.trim(), data: this.seal(this.clean(r.type, data, this.open(r.data))) });
  }

  /** OAuth belirteçlerini (erişim/yenileme/bitiş) mevcut kimlik bilgisine yazar; diğer alanlar korunur. */
  setTokens(id: string, tokens: Record<string, string>) {
    const r = this.store.getCredentialRaw(id);
    if (!r) throw new Error('Credential not found');
    this.store.updateCredential(id, { data: this.seal({ ...this.open(r.data), ...tokens }) });
  }

  remove(id: string) { return this.store.deleteCredential(id); }

  /** Çalışma anı: yalnız yürütücüye çözülmüş değer verilir (yazdırılmaz/arayüze gönderilmez). */
  resolve(id: string, expectedType?: string): { type: string; data: Record<string, string> } | null {
    const r = this.store.getCredentialRaw(id);
    if (!r || (expectedType && r.type !== expectedType)) return null;
    return { type: r.type, data: this.open(r.data) };
  }
}
