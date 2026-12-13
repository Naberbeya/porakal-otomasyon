/// <reference types="vite/client" />
import type { N8nApi } from '../main/preload';

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<object, object, unknown>;
  export default component;
}

declare global {
  interface Window {
    n8n: N8nApi;
  }
}
