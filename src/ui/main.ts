import { createApp } from 'vue';
import { createPinia } from 'pinia';
import App from './App.vue';
import { router } from './router';
import './styles/tokens.css';
import './styles/porakal.css';
import './styles/base.css';
import './styles/forms.css';

createApp(App).use(createPinia()).use(router).mount('#app');
