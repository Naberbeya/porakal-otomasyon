<script setup lang="ts">
// Abonelikler — Monitor + Operate. Üstte izleme bandı (aylık eşdeğer, bu ay ödenen, yaklaşan/başarısız), kaynak bağlantı
// durumu, cam araç çubuğunda arama + süzgeç, ortada liste, sağda detay (kaynaklar, ödeme geçmişi, iptal akışı).
// Veri yalnız yerel kanıtlardan türetilir; boşsa boş görünür. Tasarım jetonları DESIGN.md → subscriptions-tokens.css.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  faArrowUpRightFromSquare, faCircleCheck, faCircleExclamation, faClock, faFileImport, faMagnifyingGlass, faShieldHalved, faXmark,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import '../styles/subscriptions-tokens.css';
import type { PaymentEvidence, Subscription, SubscriptionStatus } from '../../engine/lib/subscriptions';

type Overview = Awaited<ReturnType<typeof window.n8n.subscriptions.overview>>;
type Filter = 'all' | SubscriptionStatus;

const data = ref<Overview | null>(null);
const query = ref('');
const filter = ref<Filter>('all');
const category = ref('');
const selectedId = ref<string | null>(null);
const evidence = ref<Array<PaymentEvidence & { duplicateOf: string | null }>>([]);
const confirmOpen = ref(false);
const busy = ref(false);
const toast = ref<{ text: string; detail?: string[]; tone: 'ok' | 'warn' } | null>(null);
const cancelBtn = ref<HTMLButtonElement | null>(null);
let toastTimer: number | undefined;

const STATUS: Record<SubscriptionStatus, { label: string; tone: string }> = {
  active: { label: 'Aktif', tone: 'cyan' }, upcoming: { label: 'Yaklaşan', tone: 'amber' }, failed: { label: 'Başarısız', tone: 'coral' },
  needs_review: { label: 'Doğrulama bekliyor', tone: 'amber' }, canceled: { label: 'İptal edildi', tone: 'muted' }, trial: { label: 'Deneme', tone: 'cyan' },
};
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: 'all', label: 'Tümü' }, { key: 'active', label: 'Aktif' }, { key: 'upcoming', label: 'Yaklaşan' }, { key: 'failed', label: 'Başarısız' },
  { key: 'needs_review', label: 'Doğrulama bekliyor' }, { key: 'canceled', label: 'İptal edildi' },
];
const CADENCE: Record<string, string> = { monthly: 'ay', yearly: 'yıl', weekly: 'hafta' };
const SOURCE: Record<string, string> = { gmail: 'Gmail', drive: 'Google Drive', googlePlay: 'Google Play' };
const KIND: Record<string, string> = { payment: 'Ödeme', renewal: 'Yenileme', failed: 'Başarısız ödeme', trial: 'Deneme', refund: 'İade', cancellation: 'İptal' };
const BILLED: Record<string, string> = { direct: 'Doğrudan sağlayıcı', googlePlay: 'Google Play üzerinden', appStore: 'App Store üzerinden' };
const CONF: Record<string, string> = { high: 'Yüksek', medium: 'Orta', low: 'Düşük' };

const money = (a: number | null, c: string | null) => {
  if (a === null) return 'Tutar yok';
  if (!c) return a.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  try { return new Intl.NumberFormat('tr-TR', { style: 'currency', currency: c }).format(a); } catch { return `${a.toFixed(2)} ${c}`; }
};
const day = (iso: string | null, withYear = false) => (iso ? new Date(iso).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' }) : '—');
const daysLeft = (iso: string | null) => (iso && data.value ? Math.ceil((new Date(iso).getTime() - new Date(data.value.now).getTime()) / 86_400_000) : null);
const inDays = (n: number | null) => (n === null ? '' : n < 0 ? `${-n} gün geçti` : n === 0 ? 'bugün' : n === 1 ? 'yarın' : `${n} gün`);

const subs = computed(() => data.value?.subscriptions ?? []);
const report = computed(() => data.value?.report ?? null);
const totals = computed(() => report.value?.totals ?? []);
const primary = computed(() => totals.value[0] ?? null);
const categories = computed(() => [...new Set(subs.value.map((s) => s.category))].sort((a, b) => a.localeCompare(b, 'tr')));
const counts = computed(() => Object.fromEntries(FILTERS.map((f) => [f.key, f.key === 'all' ? subs.value.length : subs.value.filter((s) => s.status === f.key).length])) as Record<Filter, number>);
const visible = computed(() => {
  const q = query.value.trim().toLocaleLowerCase('tr');
  return subs.value.filter((s) => (filter.value === 'all' || s.status === filter.value) && (!category.value || s.category === category.value)
    && (!q || `${s.name} ${s.category} ${s.source.map((x) => SOURCE[x]).join(' ')}`.toLocaleLowerCase('tr').includes(q)));
});
const selected = computed<Subscription | null>(() => subs.value.find((s) => s.id === selectedId.value) ?? null);
const host = computed(() => { try { return selected.value?.managementUrl ? new URL(selected.value.managementUrl).hostname : ''; } catch { return ''; } });
// Geçmiş tekil olaylardır; aynı ödemenin başka kaynaktaki kopyası yalnız "Kaynaklar"da görünür.
const history = computed(() => evidence.value.filter((e) => !e.duplicateOf));

async function load() { data.value = await window.n8n.subscriptions.overview(); }
watch(selectedId, async (id) => { evidence.value = id ? await window.n8n.subscriptions.evidence(id) : []; });

function say(text: string, tone: 'ok' | 'warn' = 'ok', detail?: string[]) {
  toast.value = { text, tone, detail };
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toast.value = null; }, detail?.length ? 9000 : 4500);
}

async function importFiles() {
  busy.value = true;
  try {
    const r = await window.n8n.subscriptions.importFiles();
    if (!r) return;
    await load();
    const parts = [`${r.added} kanıt eklendi`];
    if (r.alreadyStored) parts.push(`${r.alreadyStored} zaten vardı`);
    if (r.duplicates) parts.push(`${r.duplicates} tekrar ayıklandı`);
    if (r.skipped.length) parts.push(`${r.skipped.length} ileti atlandı`);
    say(parts.join(' · '), r.errors.length || (!r.added && !r.alreadyStored) ? 'warn' : 'ok', [...r.errors, ...r.skipped].slice(0, 6));
  } finally { busy.value = false; }
}

async function openConfirm() {
  if (!selected.value?.managementUrl) return;
  confirmOpen.value = true;
  await nextTick();
  cancelBtn.value?.focus();
}
async function openOfficial() {
  if (!selected.value) return;
  const r = await window.n8n.subscriptions.openManagement(selected.value.id);
  confirmOpen.value = false;
  if (r.ok) say(`Resmi sayfa tarayıcıda açıldı: ${new URL(r.url).hostname}. İptali orada siz onaylayın.`);
  else say(r.message, 'warn');
}
async function openSource(e: PaymentEvidence) {
  const r = await window.n8n.subscriptions.openSource(e.id);
  if (!r.ok) say(r.message, 'warn');
}

function onKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  if (confirmOpen.value) confirmOpen.value = false;
  else if (selectedId.value) selectedId.value = null;
}
onMounted(() => { void load(); window.addEventListener('keydown', onKey); });
onBeforeUnmount(() => { window.removeEventListener('keydown', onKey); window.clearTimeout(toastTimer); });
</script>

<template>
  <div class="subs" lang="tr" :class="{ 'has-detail': !!selected }" data-test-id="subscriptions-page">
    <div class="subs-scroll">
      <!-- MONITOR: izleme bandı -->
      <section class="band" data-test-id="subs-band" aria-label="Aylık özet">
        <div class="band-inner">
          <p class="eyebrow">Abonelikler · {{ report ? new Date(report.period + '-01T00:00:00Z').toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '' }}</p>
          <div class="band-main">
            <div class="total" data-test-id="subs-total">
              <span class="total-label">Aylık eşdeğer</span>
              <template v-if="primary">
                <span class="total-value">{{ money(primary.monthlyEquivalent, primary.currency) }}</span>
                <span class="total-sub">Bu ay ödenen {{ money(primary.paid, primary.currency) }} · {{ primary.paidCount }} ödeme · {{ primary.subscriptions }} abonelik</span>
                <span v-if="totals.length > 1" class="total-others" data-test-id="subs-other-currencies">
                  <span v-for="t in totals.slice(1)" :key="t.currency" class="other">{{ money(t.monthlyEquivalent, t.currency) }} <small>/ ay · ödenen {{ money(t.paid, t.currency) }}</small></span>
                </span>
              </template>
              <template v-else>
                <span class="total-value is-empty">—</span>
                <span class="total-sub">Henüz ödeme kanıtı yok</span>
              </template>
            </div>
            <button class="btn-invert" data-test-id="subs-import" :disabled="busy" @click="importFiles">
              <FontAwesomeIcon :icon="faFileImport" /> Makbuz içe aktar
            </button>
          </div>
          <div class="band-strip" data-test-id="subs-upcoming">
            <span class="strip-title"><FontAwesomeIcon :icon="faClock" /> Yaklaşan · {{ data?.upcomingDays ?? 14 }} gün</span>
            <template v-if="report?.upcoming.length">
              <button v-for="u in report.upcoming" :key="u.subscriptionId" class="up-chip" @click="selectedId = u.subscriptionId">
                <span class="up-days">{{ inDays(u.daysLeft) }}</span>
                <span class="up-name">{{ u.name }}</span>
                <span class="up-amt">{{ money(u.amount, u.currency) }}</span>
              </button>
            </template>
            <span v-else class="strip-empty">Önümüzdeki {{ data?.upcomingDays ?? 14 }} günde beklenen ödeme yok</span>
            <button v-if="report?.failed.length" class="up-chip is-failed" data-test-id="subs-failed-chip" @click="filter = 'failed'">
              <FontAwesomeIcon :icon="faCircleExclamation" /><span class="up-name">{{ report.failed.length }} başarısız ödeme</span>
            </button>
          </div>
        </div>
      </section>

      <!-- Kaynak bağlantıları -->
      <section class="sources" aria-label="Kaynaklar" data-test-id="subs-sources">
        <details v-for="s in data?.sources ?? []" :key="s.key" class="source" :class="'is-' + s.state" :data-source="s.key">
          <summary>
            <span class="source-name">{{ s.label }}</span>
            <span class="source-state">{{ s.stateLabel }}</span>
            <span v-if="s.key !== 'import' && s.evidence" class="source-count">{{ s.evidence }} kanıt (içe aktarılan)</span>
          </summary>
          <p class="source-detail">{{ s.detail }}</p>
        </details>
      </section>

      <!-- OPERATE: araç çubuğu + liste -->
      <div class="toolbar" data-test-id="subs-toolbar">
        <label class="search">
          <FontAwesomeIcon :icon="faMagnifyingGlass" class="search-ico" />
          <input v-model="query" type="search" placeholder="Abonelik ara" aria-label="Abonelik ara" data-test-id="subs-search" />
        </label>
        <div class="chips" role="tablist" aria-label="Durum süzgeci">
          <button v-for="f in FILTERS" :key="f.key" role="tab" class="chip" :class="{ on: filter === f.key }" :aria-selected="filter === f.key" :data-filter="f.key" @click="filter = f.key">
            {{ f.label }}<span class="chip-n">{{ counts[f.key] }}</span>
          </button>
        </div>
        <select v-model="category" class="cat" aria-label="Kategori" data-test-id="subs-category">
          <option value="">Tüm kategoriler</option>
          <option v-for="c in categories" :key="c" :value="c">{{ c }}</option>
        </select>
      </div>

      <main class="list" data-test-id="subs-list">
        <div v-if="data && !subs.length" class="empty" data-test-id="subs-empty">
          <FontAwesomeIcon :icon="faShieldHalved" class="empty-ico" />
          <h2>Henüz abonelik yok</h2>
          <p>Gmail ve Google Drive henüz bağlı değil, bu yüzden burada gösterilecek gerçek bir ödeme yok. Makbuz e-postalarını (.eml), Drive faturalarını ya da Gmail/Drive dışa aktarım JSON’unu içe aktarın; abonelikler, toplamlar ve yaklaşan ödemeler bunlardan hesaplanır.</p>
          <button class="btn-primary" :disabled="busy" @click="importFiles"><FontAwesomeIcon :icon="faFileImport" /> Makbuz içe aktar</button>
        </div>
        <p v-else-if="data && !visible.length" class="no-results" data-test-id="subs-no-results">Bu süzgeçle eşleşen abonelik yok.</p>
        <ul v-else class="rows">
          <li v-for="s in visible" :key="s.id">
            <button class="row" :class="{ selected: s.id === selectedId }" data-test-id="subs-row" :data-sub-id="s.id" @click="selectedId = s.id === selectedId ? null : s.id">
              <span class="row-main">
                <span class="row-name">{{ s.name }}</span>
                <span class="row-meta">{{ s.category }} · {{ s.billedVia === 'direct' ? s.source.map((x) => SOURCE[x]).join(', ') : BILLED[s.billedVia] }}</span>
              </span>
              <span class="pill" :class="'tone-' + STATUS[s.status].tone" data-test-id="subs-status">{{ STATUS[s.status].label }}</span>
              <span class="row-next">
                <span class="row-next-date">{{ s.nextBillingAt ? day(s.nextBillingAt) : '—' }}</span>
                <span class="row-meta">{{ s.nextBillingAt ? inDays(daysLeft(s.nextBillingAt)) : s.status === 'canceled' ? 'yenilenmeyecek' : 'tarih bilinmiyor' }}</span>
              </span>
              <span class="row-amt">
                <span class="num">{{ money(s.amount, s.currency) }}</span>
                <span class="row-meta">{{ CADENCE[s.cadence] ? '/ ' + CADENCE[s.cadence] : 'sıklık bilinmiyor' }}</span>
              </span>
            </button>
          </li>
        </ul>
      </main>
    </div>

    <!-- Detay -->
    <Transition name="sheet">
      <aside v-if="selected" class="detail" data-test-id="subs-detail" :aria-label="selected.name + ' ayrıntıları'">
        <header class="detail-head">
          <div>
            <p class="eyebrow dark">{{ selected.category }} · {{ BILLED[selected.billedVia] }}</p>
            <h2 class="detail-name">{{ selected.name }}</h2>
          </div>
          <button class="icon-btn" aria-label="Ayrıntıyı kapat" data-test-id="subs-detail-close" @click="selectedId = null"><FontAwesomeIcon :icon="faXmark" /></button>
        </header>
        <div class="detail-amt">
          <span class="num big">{{ money(selected.amount, selected.currency) }}</span>
          <span class="row-meta">{{ CADENCE[selected.cadence] ? '/ ' + CADENCE[selected.cadence] : 'sıklık bilinmiyor' }}</span>
          <span class="pill" :class="'tone-' + STATUS[selected.status].tone">{{ STATUS[selected.status].label }}</span>
        </div>

        <div v-if="selected.reviewReasons.length" class="review" data-test-id="subs-review">
          <strong><FontAwesomeIcon :icon="faCircleExclamation" /> Doğrulama bekliyor</strong>
          <ul><li v-for="r in selected.reviewReasons" :key="r">{{ r }}</li></ul>
        </div>

        <dl class="facts">
          <div><dt>İlk ödeme</dt><dd>{{ day(selected.firstPaidAt, true) }}</dd></div>
          <div><dt>Son ödeme</dt><dd>{{ day(selected.lastPaidAt, true) }}</dd></div>
          <div><dt>Sonraki yenileme</dt><dd>{{ day(selected.nextBillingAt, true) }}<small v-if="selected.nextBillingAt"> · {{ inDays(daysLeft(selected.nextBillingAt)) }}</small></dd></div>
          <div><dt>Aylık eşdeğer</dt><dd>{{ selected.monthlyEquivalent !== null ? money(selected.monthlyEquivalent, selected.currency) : '—' }}</dd></div>
          <div><dt>Ödeme sayısı</dt><dd>{{ selected.paymentCount }}</dd></div>
          <div><dt>Güven</dt><dd>{{ CONF[selected.confidence] }}</dd></div>
        </dl>

        <section class="block">
          <h3>Ödeme geçmişi</h3>
          <ol class="timeline" data-test-id="subs-history">
            <li v-for="e in history" :key="e.id" :class="{ failed: e.kind === 'failed' }">
              <span class="tl-date">{{ day(e.date, true) }}</span>
              <span class="tl-kind">{{ KIND[e.kind] }}</span>
              <span class="num">{{ money(e.amount, e.currency) }}</span>
            </li>
          </ol>
        </section>

        <section class="block">
          <h3>Kaynaklar</h3>
          <ul class="evidence" data-test-id="subs-sources-list">
            <li v-for="e in evidence" :key="e.id">
              <div class="ev-top">
                <span class="ev-src">{{ SOURCE[e.source] }}</span>
                <span class="ev-conf" :class="'c-' + e.confidence">güven: {{ CONF[e.confidence] }}</span>
              </div>
              <p class="ev-ref">{{ e.rawRef.subject || e.rawRef.fileName || e.refId }}</p>
              <p class="row-meta">{{ day(e.date, true) }} · {{ KIND[e.kind] }} · {{ money(e.amount, e.currency) }}<template v-if="e.duplicateOf"> · <strong class="ev-dup">aynı ödemenin kopyası (tekrar ayıklandı)</strong></template></p>
              <p v-if="e.reviewReasons.length" class="row-meta ev-why">Doğrulama: {{ e.reviewReasons.join('; ') }}</p>
              <p class="row-meta">{{ e.rawRef.fileName ? 'Dosya: ' + e.rawRef.fileName : '' }}{{ e.rawRef.messageId ? ' · Message-ID: ' + e.rawRef.messageId : '' }}{{ e.rawRef.driveId ? ' · Drive: ' + e.rawRef.driveId : '' }}</p>
              <button v-if="e.link" class="link-btn" @click="openSource(e)">{{ e.source === 'drive' ? 'Drive’da aç' : 'Gmail’de aç' }} <FontAwesomeIcon :icon="faArrowUpRightFromSquare" /></button>
            </li>
          </ul>
        </section>

        <section class="block cancel">
          <h3>İptal</h3>
          <template v-if="selected.managementUrl">
            <p class="row-meta">Sağlayıcının resmi sayfası (<strong>{{ host }}</strong>) tarayıcıda açılır. Porakal Otomasyon iptal etmez; son onayı orada siz verirsiniz.</p>
            <button class="btn-primary" data-test-id="subs-cancel-flow" @click="openConfirm">İptal akışını aç <FontAwesomeIcon :icon="faArrowUpRightFromSquare" /></button>
          </template>
          <template v-else>
            <p class="row-meta" data-test-id="subs-no-official">Bu sağlayıcı için doğrulanmış resmi yönetim bağlantısı yok. Sağlayıcının sitesine adresi kendiniz yazarak gidin; e-postadaki bağlantılara güvenmeyin.</p>
            <button class="btn-primary" disabled data-test-id="subs-cancel-flow">İptal akışını aç</button>
          </template>
        </section>
      </aside>
    </Transition>
    <div v-if="selected" class="sheet-scrim" @click="selectedId = null" />

    <!-- İptal onayı -->
    <Transition name="modal">
      <div v-if="confirmOpen && selected" class="scrim" @click.self="confirmOpen = false">
        <div class="modal" role="dialog" aria-modal="true" aria-labelledby="cancel-title" data-test-id="subs-cancel-confirm">
          <h2 id="cancel-title">İptal akışını aç</h2>
          <p class="modal-host" data-test-id="subs-cancel-host">{{ host }}</p>
          <ul class="modal-list">
            <li><FontAwesomeIcon :icon="faCircleCheck" /> Yalnız {{ selected.name }} için resmi {{ selected.billedVia === 'direct' ? 'sağlayıcı' : 'mağaza' }} sayfası tarayıcıda açılır.</li>
            <li><FontAwesomeIcon :icon="faCircleCheck" /> Porakal Otomasyon aboneliği iptal etmez, ödeme veya hesap bilgisini değiştirmez.</li>
            <li><FontAwesomeIcon :icon="faCircleCheck" /> Son onayı sağlayıcının sitesinde siz verirsiniz.</li>
          </ul>
          <p v-if="selected.manageHint" class="row-meta">Yol: {{ selected.manageHint }}</p>
          <div class="modal-actions">
            <button ref="cancelBtn" class="btn-ghost" data-test-id="subs-cancel-dismiss" @click="confirmOpen = false">Vazgeç</button>
            <button class="btn-primary" data-test-id="subs-cancel-open" @click="openOfficial">Resmi sayfayı aç <FontAwesomeIcon :icon="faArrowUpRightFromSquare" /></button>
          </div>
        </div>
      </div>
    </Transition>

    <Transition name="toast">
      <div v-if="toast" class="toast" :class="'t-' + toast.tone" role="status" data-test-id="subs-toast">
        <span>{{ toast.text }}</span>
        <ul v-if="toast.detail?.length"><li v-for="d in toast.detail" :key="d">{{ d }}</li></ul>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
/* Jetonlar: --subs-* (DESIGN.md'den üretilir). Yerel takma adlar temaya göre eşlenir. */
.subs {
  --bg: var(--subs-color-paper); --surface: var(--subs-color-surface); --text: var(--subs-color-text); --muted: var(--subs-color-text-muted);
  --line: var(--subs-color-line); --glass: var(--subs-color-glass-light); --band: var(--subs-color-ink);
  --cyan: var(--subs-color-cyan); --amber: var(--subs-color-amber); --coral: var(--subs-color-coral); --green: var(--subs-color-green);
  --ease: cubic-bezier(0.32, 0.72, 0, 1);
  position: absolute; inset: 0; display: flex; overflow: hidden;
  background: var(--bg); color: var(--text);
  font-family: system-ui, -apple-system, 'SF Pro Text', 'Helvetica Neue', sans-serif; font-size: 15px; line-height: 1.47;
  -webkit-font-smoothing: antialiased;
}
:global([data-theme=dark] .subs) {
  --bg: var(--subs-color-ink); --surface: var(--subs-color-ink-raised); --text: var(--subs-color-on-ink); --muted: var(--subs-color-on-ink-muted);
  --line: var(--subs-color-ink-line); --glass: var(--subs-color-glass-dark); --band: var(--subs-color-ink-raised);
  --cyan: var(--subs-color-cyan-bright); --amber: var(--subs-color-amber-bright); --coral: var(--subs-color-coral-bright); --green: var(--subs-color-green-bright);
}
@media (prefers-color-scheme: dark) {
  :global(body:not([data-theme]) .subs) {
    --bg: var(--subs-color-ink); --surface: var(--subs-color-ink-raised); --text: var(--subs-color-on-ink); --muted: var(--subs-color-on-ink-muted);
    --line: var(--subs-color-ink-line); --glass: var(--subs-color-glass-dark); --band: var(--subs-color-ink-raised);
    --cyan: var(--subs-color-cyan-bright); --amber: var(--subs-color-amber-bright); --coral: var(--subs-color-coral-bright); --green: var(--subs-color-green-bright);
  }
}
.subs-scroll { flex: 1; min-width: 0; overflow-y: auto; overflow-x: hidden; }
.num { font-variant-numeric: tabular-nums; font-weight: 600; }
.eyebrow { margin: 0; font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--subs-color-on-ink-muted); }
.eyebrow.dark { color: var(--muted); }
.row-meta { font-size: 12px; font-weight: 500; letter-spacing: 0.01em; color: var(--muted); }

/* --- İzleme bandı (her zaman siyah) --- */
.band { background: var(--band); color: var(--subs-color-on-ink); }
.band-inner { max-width: var(--subs-spacing-list-max); margin: 0 auto; padding: var(--subs-spacing-3xl) var(--subs-spacing-2xl) var(--subs-spacing-xl); display: flex; flex-direction: column; gap: var(--subs-spacing-xl); }
.band-main { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--subs-spacing-xl); flex-wrap: wrap; }
.total { display: flex; flex-direction: column; gap: var(--subs-spacing-xs); min-width: 0; }
.total-label { font-size: 17px; font-weight: 600; letter-spacing: -0.01em; color: var(--subs-color-on-ink-muted); }
.total-value { font-size: clamp(40px, 6vw, 56px); font-weight: 700; line-height: 1.05; letter-spacing: -0.03em; font-variant-numeric: tabular-nums; }
.total-value.is-empty { color: var(--subs-color-on-ink-muted); }
.total-sub { font-size: 15px; color: var(--subs-color-on-ink-muted); }
.total-others { display: flex; gap: var(--subs-spacing-lg); flex-wrap: wrap; margin-top: var(--subs-spacing-xs); }
.other { font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; }
.other small { font-size: 12px; font-weight: 500; color: var(--subs-color-on-ink-muted); }
.band-strip { display: flex; align-items: center; gap: var(--subs-spacing-sm); overflow-x: auto; padding-bottom: 2px; scrollbar-width: none; }
.strip-title { flex: none; display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--subs-color-on-ink-muted); margin-right: var(--subs-spacing-sm); }
.strip-empty { font-size: 13px; color: var(--subs-color-on-ink-muted); }
.up-chip {
  flex: none; display: inline-flex; align-items: baseline; gap: var(--subs-spacing-sm); padding: 10px var(--subs-spacing-md);
  border-radius: var(--subs-rounded-md); background: var(--subs-color-ink-raised); color: var(--subs-color-on-ink); border: 1px solid var(--subs-color-ink-line);
  transition: transform 120ms ease-out, background-color 160ms ease-out;
}
:global([data-theme=dark] .subs .up-chip) { background: var(--subs-color-ink); }
.up-chip:hover { background: var(--subs-color-ink-line); }
.up-chip:active { transform: scale(0.97); }
.up-days { font-size: 12px; font-weight: 700; color: var(--subs-color-amber-bright); font-variant-numeric: tabular-nums; }
.up-name { font-size: 13px; font-weight: 600; }
.up-amt { font-size: 13px; color: var(--subs-color-on-ink-muted); font-variant-numeric: tabular-nums; }
.up-chip.is-failed { color: var(--subs-color-coral-bright); align-items: center; border-color: color-mix(in srgb, var(--subs-color-coral-bright) 45%, transparent); }

/* --- Düğmeler --- */
.btn-invert, .btn-primary, .btn-ghost {
  display: inline-flex; align-items: center; justify-content: center; gap: var(--subs-spacing-sm); height: 40px; padding: 0 20px;
  border-radius: var(--subs-rounded-full); font-size: 15px; font-weight: 600; letter-spacing: -0.01em;
  transition: transform 100ms ease-out, background-color 160ms ease-out, opacity 160ms;
}
.btn-invert { background: var(--subs-color-on-ink); color: var(--subs-color-ink); }
.btn-invert:hover { background: #fff; }
.btn-primary { background: var(--text); color: var(--bg); }
.btn-primary:hover { opacity: 0.88; }
.btn-ghost { background: color-mix(in srgb, var(--text) 8%, transparent); color: var(--text); }
.btn-ghost:hover { background: color-mix(in srgb, var(--text) 14%, transparent); }
.btn-invert:active, .btn-primary:active, .btn-ghost:active { transform: scale(0.97); }
.btn-invert:disabled, .btn-primary:disabled { opacity: 0.4; cursor: not-allowed; transform: none; }
:is(.btn-invert, .btn-primary, .btn-ghost, .chip, .row, .up-chip, .icon-btn, .link-btn):focus-visible { outline: 2px solid var(--cyan); outline-offset: 2px; }

/* --- Kaynaklar --- */
.sources { max-width: var(--subs-spacing-list-max); margin: 0 auto; padding: var(--subs-spacing-xl) var(--subs-spacing-2xl) 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: var(--subs-spacing-md); align-items: start; }
.source { background: var(--surface); border-radius: var(--subs-rounded-lg); padding: var(--subs-spacing-md) var(--subs-spacing-lg); border: 1px solid transparent; }
.source[open] { border-color: var(--line); }
.source summary { list-style: none; cursor: pointer; display: flex; flex-direction: column; gap: 2px; }
.source summary::-webkit-details-marker { display: none; }
.source-name { font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
.source-state { font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 6px; }
.source-state::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
.is-awaiting .source-state, .is-via-gmail .source-state { color: var(--amber); }
.is-ready .source-state { color: var(--green); }
.source-count { font-size: 12px; color: var(--muted); }
.source-detail { margin: var(--subs-spacing-sm) 0 0; font-size: 13px; color: var(--muted); line-height: 1.45; }

/* --- Cam araç çubuğu (yapışkan, içerik altından akar) --- */
.toolbar {
  position: sticky; top: 0; z-index: 3; margin-top: var(--subs-spacing-xl);
  display: flex; align-items: center; gap: var(--subs-spacing-md); flex-wrap: wrap;
  padding: var(--subs-spacing-md) max(var(--subs-spacing-2xl), calc((100% - var(--subs-spacing-list-max)) / 2 + var(--subs-spacing-2xl)));
  background: var(--glass); backdrop-filter: blur(20px) saturate(180%); -webkit-backdrop-filter: blur(20px) saturate(180%);
  box-shadow: 0 1px 0 color-mix(in srgb, var(--line) 60%, transparent);
}
.search { position: relative; flex: 1 1 200px; max-width: 320px; }
.search-ico { position: absolute; left: 12px; top: 50%; transform: translateY(-50%); font-size: 13px; color: var(--muted); }
.search input {
  width: 100%; height: 36px; padding: 0 12px 0 34px; border-radius: var(--subs-rounded-full); border: 1px solid transparent;
  background: color-mix(in srgb, var(--text) 7%, transparent); color: var(--text); font: inherit; font-size: 15px;
}
.search input:focus { outline: none; border-color: var(--cyan); background: var(--surface); }
.chips { display: flex; gap: 6px; flex-wrap: wrap; }
.chip {
  height: 32px; padding: 0 12px; border-radius: var(--subs-rounded-full); display: inline-flex; align-items: center; gap: 6px;
  font-size: 13px; font-weight: 600; color: var(--text); background: var(--surface); border: 1px solid var(--line);
  transition: transform 100ms ease-out, background-color 160ms, color 160ms;
}
.chip:hover { border-color: color-mix(in srgb, var(--text) 35%, transparent); }
.chip:active { transform: scale(0.96); }
.chip.on { background: var(--text); color: var(--bg); border-color: var(--text); }
.chip-n { font-size: 12px; font-weight: 500; opacity: 0.7; font-variant-numeric: tabular-nums; }
.cat { height: 32px; border-radius: var(--subs-rounded-full); border: 1px solid var(--line); background: var(--surface); color: var(--text); padding: 0 12px; font: inherit; font-size: 13px; }

/* --- Liste --- */
.list { max-width: var(--subs-spacing-list-max); margin: 0 auto; padding: var(--subs-spacing-lg) var(--subs-spacing-2xl) var(--subs-spacing-4xl); }
.rows { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--subs-spacing-sm); }
.row {
  position: relative; width: 100%; text-align: left; display: grid; grid-template-columns: minmax(0, 1fr) auto 120px 130px; align-items: center; gap: var(--subs-spacing-lg);
  padding: var(--subs-spacing-lg) var(--subs-spacing-xl); border-radius: var(--subs-rounded-lg); background: var(--surface); color: var(--text);
  transition: transform 120ms ease-out, box-shadow 200ms var(--ease);
}
.row:hover { box-shadow: 0 4px 18px rgba(0, 0, 0, 0.07); }
.row:active { transform: scale(0.99); }
.row.selected { box-shadow: inset 4px 0 0 var(--text), 0 4px 18px rgba(0, 0, 0, 0.07); }
.row-main { display: flex; flex-direction: column; min-width: 0; }
.row-name { font-size: 17px; font-weight: 600; letter-spacing: -0.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-main .row-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row-next, .row-amt { display: flex; flex-direction: column; align-items: flex-end; text-align: right; }
.row-next-date { font-weight: 600; font-variant-numeric: tabular-nums; }
.pill { justify-self: start; display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: var(--subs-rounded-full); font-size: 12px; font-weight: 600; white-space: nowrap; }
.tone-cyan { color: var(--cyan); background: color-mix(in srgb, var(--cyan) 13%, transparent); }
.tone-amber { color: var(--amber); background: color-mix(in srgb, var(--amber) 14%, transparent); }
.tone-coral { color: var(--coral); background: color-mix(in srgb, var(--coral) 13%, transparent); }
.tone-muted { color: var(--muted); background: color-mix(in srgb, var(--muted) 14%, transparent); }
.empty { text-align: center; max-width: 520px; margin: var(--subs-spacing-3xl) auto; display: flex; flex-direction: column; align-items: center; gap: var(--subs-spacing-md); }
.empty h2 { margin: 0; font-size: 28px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.14; }
.empty p { margin: 0 0 var(--subs-spacing-sm); color: var(--muted); }
.empty-ico { font-size: 34px; color: var(--muted); }
.no-results { text-align: center; color: var(--muted); padding: var(--subs-spacing-3xl) 0; }

/* --- Detay paneli (paralel, scrim'siz; dar pencerede sayfa) --- */
.detail {
  flex: none; width: var(--subs-spacing-detail-width); overflow-y: auto; padding: var(--subs-spacing-xl);
  display: flex; flex-direction: column; gap: var(--subs-spacing-xl);
  background: var(--glass); backdrop-filter: blur(20px) saturate(180%); -webkit-backdrop-filter: blur(20px) saturate(180%);
  border-left: 1px solid color-mix(in srgb, var(--line) 70%, transparent); box-shadow: -12px 0 40px rgba(0, 0, 0, 0.06);
}
.detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: var(--subs-spacing-md); }
.detail-name { margin: 4px 0 0; font-size: 28px; font-weight: 600; letter-spacing: -0.02em; line-height: 1.14; }
.icon-btn { width: 32px; height: 32px; flex: none; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; color: var(--muted); background: color-mix(in srgb, var(--text) 7%, transparent); transition: transform 100ms ease-out; }
.icon-btn:hover { color: var(--text); }
.icon-btn:active { transform: scale(0.92); }
.detail-amt { display: flex; align-items: baseline; gap: var(--subs-spacing-sm); flex-wrap: wrap; }
.num.big { font-size: 34px; letter-spacing: -0.02em; line-height: 1.1; }
.review { border-radius: var(--subs-rounded-md); padding: var(--subs-spacing-md) var(--subs-spacing-lg); color: var(--amber); background: color-mix(in srgb, var(--amber) 12%, transparent); font-size: 13px; }
.review ul { margin: 6px 0 0; padding-left: 18px; color: var(--text); }
.facts { margin: 0; display: grid; grid-template-columns: 1fr 1fr; gap: var(--subs-spacing-md) var(--subs-spacing-lg); }
.facts dt { font-size: 12px; font-weight: 500; color: var(--muted); }
.facts dd { margin: 2px 0 0; font-weight: 600; font-variant-numeric: tabular-nums; }
.facts small { font-weight: 500; color: var(--muted); }
.block h3 { margin: 0 0 var(--subs-spacing-sm); font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--muted); }
.timeline { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.timeline li { display: grid; grid-template-columns: 1fr auto auto; gap: var(--subs-spacing-md); padding: 10px 0; border-bottom: 1px solid color-mix(in srgb, var(--line) 70%, transparent); font-size: 13px; }
.timeline li:last-child { border-bottom: 0; }
.tl-kind { color: var(--muted); }
.timeline li.failed .tl-kind, .timeline li.failed .num { color: var(--coral); }
.evidence { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--subs-spacing-sm); }
.evidence li { background: var(--surface); border-radius: var(--subs-rounded-md); padding: var(--subs-spacing-md); display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.ev-top { display: flex; justify-content: space-between; gap: var(--subs-spacing-sm); font-size: 12px; font-weight: 600; }
.ev-conf.c-high { color: var(--green); } .ev-conf.c-medium, .ev-conf.c-low { color: var(--amber); }
.ev-ref { margin: 0; font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
.evidence .row-meta { margin: 0; overflow-wrap: anywhere; }
.ev-dup { color: var(--text); font-weight: 600; }
.ev-why { color: var(--amber); }
.link-btn { align-self: flex-start; margin-top: 4px; font-size: 13px; font-weight: 600; color: var(--cyan); display: inline-flex; gap: 6px; align-items: center; }
.link-btn:hover { text-decoration: underline; }
.cancel { display: flex; flex-direction: column; gap: var(--subs-spacing-md); }
.cancel .row-meta { margin: 0; font-size: 13px; line-height: 1.45; }
.sheet-scrim { display: none; }

.sheet-enter-active, .sheet-leave-active { transition: transform 320ms var(--ease), opacity 220ms ease-out; }
.sheet-enter-from, .sheet-leave-to { transform: translateX(24px); opacity: 0; }

/* --- Onay penceresi --- */
.scrim { position: absolute; inset: 0; z-index: 20; background: var(--subs-color-scrim); display: flex; align-items: center; justify-content: center; padding: var(--subs-spacing-xl); }
.modal {
  width: min(440px, 100%); background: var(--surface); color: var(--text); border-radius: var(--subs-rounded-xl); padding: var(--subs-spacing-2xl);
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.35); display: flex; flex-direction: column; gap: var(--subs-spacing-md);
}
.modal h2 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }
.modal-host { margin: 0; font-size: 17px; font-weight: 700; color: var(--cyan); overflow-wrap: anywhere; }
.modal-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--subs-spacing-sm); font-size: 14px; }
.modal-list svg { color: var(--green); margin-right: 6px; }
.modal-actions { display: flex; justify-content: flex-end; gap: var(--subs-spacing-sm); margin-top: var(--subs-spacing-sm); flex-wrap: wrap; }
.modal-enter-active, .modal-leave-active { transition: opacity 200ms ease-out; }
.modal-enter-active .modal, .modal-leave-active .modal { transition: transform 260ms var(--ease); }
.modal-enter-from, .modal-leave-to { opacity: 0; }
.modal-enter-from .modal, .modal-leave-to .modal { transform: scale(0.96); }

/* --- Bildirim --- */
.toast {
  position: absolute; left: 50%; bottom: var(--subs-spacing-xl); transform: translateX(-50%); z-index: 30; max-width: min(560px, calc(100% - 32px));
  padding: var(--subs-spacing-md) var(--subs-spacing-lg); border-radius: var(--subs-rounded-md); font-size: 13px; font-weight: 600;
  /* Metin içeriğin üstünde okunur kalmalı: neredeyse opak koyu malzeme. */
  background: color-mix(in srgb, var(--subs-color-ink-raised) 95%, transparent); color: var(--subs-color-on-ink); backdrop-filter: blur(20px) saturate(180%); -webkit-backdrop-filter: blur(20px) saturate(180%);
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25); pointer-events: none;
}
.toast.t-warn { box-shadow: inset 3px 0 0 var(--subs-color-amber-bright), 0 10px 30px rgba(0, 0, 0, 0.25); }
.toast ul { margin: 6px 0 0; padding-left: 18px; font-weight: 400; color: var(--subs-color-on-ink-muted); }
.toast-enter-active, .toast-leave-active { transition: opacity 200ms ease-out, transform 260ms var(--ease); }
.toast-enter-from, .toast-leave-to { opacity: 0; transform: translate(-50%, 8px); }

/* --- Dar pencere --- */
@media (max-width: 980px) {
  .detail { position: absolute; top: 0; right: 0; bottom: 0; z-index: 10; width: min(var(--subs-spacing-detail-width), 92%); background: var(--surface); backdrop-filter: none; -webkit-backdrop-filter: none; box-shadow: -20px 0 60px rgba(0, 0, 0, 0.2); }
  .sheet-scrim { display: block; position: absolute; inset: 0; z-index: 9; background: var(--subs-color-scrim); }
  .row { grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'main pill' 'next amt'; row-gap: var(--subs-spacing-sm); }
  .row-main { grid-area: main; } .row .pill { grid-area: pill; justify-self: end; } .row-next { grid-area: next; align-items: flex-start; text-align: left; } .row-amt { grid-area: amt; }
}
@media (max-width: 700px) {
  .band-inner, .sources, .list { padding-left: var(--subs-spacing-lg); padding-right: var(--subs-spacing-lg); }
  .toolbar { padding-left: var(--subs-spacing-lg); padding-right: var(--subs-spacing-lg); }
  .search { max-width: none; flex-basis: 100%; }
}

@media (prefers-reduced-motion: reduce) {
  .sheet-enter-from, .sheet-leave-to { transform: none; }
  .modal-enter-from .modal, .modal-leave-to .modal { transform: none; }
  .toast-enter-from, .toast-leave-to { transform: translateX(-50%); }
  .row:active, .chip:active, .up-chip:active, .btn-invert:active, .btn-primary:active, .btn-ghost:active { transform: none; }
}
@media (prefers-reduced-transparency: reduce) {
  .toolbar, .detail, .toast { backdrop-filter: none; -webkit-backdrop-filter: none; background: var(--surface); }
  .toast { background: var(--subs-color-ink-raised); }
}
@media (prefers-contrast: more) {
  .row, .source, .chip, .evidence li { border: 1px solid var(--text); }
}
</style>
