<script setup lang="ts">
// Kimlik bilgisi oluştur/düzenle: önce tür seçimi (arama), sonra form. Gizli alanlar maskeli; kaydedilen gizli değer arayüze geri gelmez.
import { computed, onMounted, ref } from 'vue';
import { faXmark, faKey, faChevronLeft } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/vue-fontawesome';
import { CREDENTIAL_TYPES, credentialType, SECRET_PLACEHOLDER } from '../../credentials/types';

const props = defineProps<{ credentialId?: string; presetType?: string; allowedTypes?: string[] }>();
const emit = defineEmits<{ close: []; saved: [id: string] }>();

const typeName = ref(props.presetType ?? '');
const name = ref('');
const data = ref<Record<string, string>>({});
const search = ref('');
const error = ref('');
const busy = ref(false);
const available = ref(true);
const savedId = ref(props.credentialId ?? '');
const connected = ref(false);
const signing = ref(false);
const connectMsg = ref('');
const type = computed(() => credentialType(typeName.value));
const types = computed(() => CREDENTIAL_TYPES.filter((t) => (!props.allowedTypes || props.allowedTypes.includes(t.name)) && t.displayName.toLowerCase().includes(search.value.toLowerCase())));

function pick(t: string) {
  typeName.value = t;
  const def = credentialType(t)!;
  name.value = `${def.displayName} account`;
  data.value = Object.fromEntries(def.fields.map((f) => [f.name, f.default ?? '']));
}
onMounted(async () => {
  available.value = await window.n8n.credentials.available();
  if (props.credentialId) {
    const c = await window.n8n.credentials.get(props.credentialId);
    if (c) { typeName.value = c.type; name.value = c.name; data.value = c.data; connected.value = !!c.connected; }
  } else if (props.presetType) pick(props.presetType);
});

/** Kaydet (yoksa oluştur), ardından Google girişini başlat; pencere açık kalır ve bağlanma durumu gösterilir. */
async function signIn() {
  error.value = ''; connectMsg.value = ''; signing.value = true;
  const plain = JSON.parse(JSON.stringify(data.value)) as Record<string, string>;
  try {
    if (savedId.value) await window.n8n.credentials.update(savedId.value, name.value, plain);
    else { savedId.value = await window.n8n.credentials.create(name.value, typeName.value, plain); emit('saved', savedId.value); }
    connectMsg.value = 'Waiting for Google sign-in in your browser…';
    connected.value = await window.n8n.credentials.oauthConnect(savedId.value);
    connectMsg.value = connected.value ? 'Connected' : '';
  } catch (e) { connectMsg.value = ''; error.value = String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
  finally { signing.value = false; }
}

async function save() {
  error.value = ''; busy.value = true;
  const plain = JSON.parse(JSON.stringify(data.value)) as Record<string, string>; // reaktif nesne IPC'den geçemez
  try {
    if (savedId.value) { await window.n8n.credentials.update(savedId.value, name.value, plain); emit('saved', savedId.value); }
    else emit('saved', await window.n8n.credentials.create(name.value, typeName.value, plain));
    emit('close');
  } catch (e) { error.value = String((e as Error).message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
  finally { busy.value = false; }
}
const isSecret = (f: { secret: boolean }) => f.secret;
const masked = (v: string) => v === SECRET_PLACEHOLDER;
</script>

<template>
  <div class="overlay" data-test-id="credential-modal" @mousedown.self="emit('close')" @keydown.esc.stop="emit('close')">
    <section class="modal" role="dialog" aria-label="Credential" tabindex="-1">
      <header>
        <button v-if="type && !credentialId && !presetType" class="icon-x" aria-label="Back" @click="typeName = ''"><FontAwesomeIcon :icon="faChevronLeft" /></button>
        <h2>{{ credentialId ? 'Edit credential' : type ? `New ${type.displayName} credential` : 'Add new credential' }}</h2>
        <span class="grow" />
        <button class="icon-x" aria-label="Close" @click="emit('close')"><FontAwesomeIcon :icon="faXmark" /></button>
      </header>

      <div v-if="!type" class="body">
        <input v-model="search" class="input full" placeholder="Search for app or service" aria-label="Search credential types" data-test-id="credential-type-search">
        <ul class="types">
          <li v-for="t in types" :key="t.name"><button class="type" :data-test-id="`credential-type-${t.name}`" @click="pick(t.name)"><FontAwesomeIcon :icon="faKey" /><span><b>{{ t.displayName }}</b><small>{{ t.description }}</small></span></button></li>
          <li v-if="!types.length" class="none">No credential type matches</li>
        </ul>
      </div>

      <div v-else class="body">
        <p v-if="!available" class="warn" data-test-id="credential-unavailable">Secure storage is not available on this system, so credentials cannot be saved.</p>
        <div class="field"><label class="field-label" for="cred-name">Credential name</label><input id="cred-name" v-model="name" class="input full" data-test-id="credential-name"></div>
        <p v-if="type.help" class="help" data-test-id="credential-help">{{ type.help }}</p>
        <div v-for="f in type.fields.filter((x) => !x.hidden)" :key="f.name" class="field">
          <label class="field-label" :for="`cred-${f.name}`">{{ f.displayName }}</label>
          <input :id="`cred-${f.name}`" v-model="data[f.name]" class="input full" :type="isSecret(f) ? 'password' : 'text'" :placeholder="masked(data[f.name]) ? '●●●●●●●● (saved)' : f.placeholder" :data-test-id="`credential-field-${f.name}`" autocomplete="off" @focus="masked(data[f.name]) && (data[f.name] = '')">
        </div>
        <div v-if="type.oauth" class="oauth" data-test-id="credential-oauth">
          <button class="btn btn-outline" :disabled="signing || !available" data-test-id="credential-signin" @click="signIn">Sign in with Google</button>
          <span v-if="connected && !signing" class="ok" data-test-id="credential-connected">● Connected</span>
          <span v-else-if="connectMsg" class="subtle" data-test-id="credential-connect-msg">{{ connectMsg }}</span>
          <span v-else class="subtle">Not connected</span>
        </div>
        <p v-if="error" class="err" data-test-id="credential-error">{{ error }}</p>
        <footer><button class="btn btn-outline" @click="emit('close')">Cancel</button><button class="btn btn-brand" :disabled="busy || !available" data-test-id="credential-save" @click="save">Save</button></footer>
      </div>
    </section>
  </div>
</template>

<style scoped>
.overlay { position: fixed; inset: 0; z-index: 80; display: flex; align-items: center; justify-content: center; background: color-mix(in oklch, var(--canvas--color--background) 55%, transparent); backdrop-filter: blur(2px); }
.modal { width: min(520px, calc(100% - 32px)); max-height: calc(100% - 48px); display: flex; flex-direction: column; background: var(--background--surface); border: var(--border); border-radius: var(--radius--md); box-shadow: var(--shadow--xl); outline: none; }
header { display: flex; align-items: center; gap: var(--spacing--2xs); padding: var(--spacing--sm) var(--spacing--sm) 0; }
h2 { font-size: var(--font-size--lg); font-weight: var(--font-weight--medium); }
.grow { flex: 1; }
.body { display: flex; flex-direction: column; gap: var(--spacing--xs); padding: var(--spacing--sm); overflow: auto; }
.types { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.type { width: 100%; display: flex; align-items: center; gap: var(--spacing--xs); padding: 10px var(--spacing--xs); border-radius: var(--radius--xs); text-align: left; transition: background-color var(--duration--snappy); }
.type:hover { background: var(--background--hover); }
.type span { display: flex; flex-direction: column; } .type small { color: var(--text-color--subtle); font-size: var(--font-size--xs); }
.none { padding: var(--spacing--sm); text-align: center; color: var(--text-color--subtler); font-size: var(--font-size--sm); }
.help { font-size: var(--font-size--xs); line-height: 1.5; color: var(--text-color--subtle); background: var(--color--background--light-2); border-radius: var(--radius--xs); padding: var(--spacing--2xs) var(--spacing--xs); }
.oauth { display: flex; align-items: center; gap: var(--spacing--xs); font-size: var(--font-size--sm); }
.oauth .ok { color: var(--color--green-600, #22a559); font-weight: var(--font-weight--medium); }
.oauth .subtle { color: var(--text-color--subtle); }
.warn, .err { font-size: var(--font-size--sm); color: var(--color--red-500, #e5484d); }
footer { display: flex; justify-content: flex-end; gap: var(--spacing--2xs); margin-top: var(--spacing--2xs); }
</style>
