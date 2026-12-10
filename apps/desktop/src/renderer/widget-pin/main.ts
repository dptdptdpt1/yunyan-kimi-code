import '../uiPreferencesBoot';
import { createApp, type Component } from 'vue';
import { initClientApi } from '@moonshot-ai/app-client/client';
import { initServerAuth } from '@moonshot-ai/app-core/lib';
import { getKimiWebApi } from '../api';
import PinnedWidget from './PinnedWidget.vue';
import '@moonshot-ai/app-ui/style.css';
import './widget-pin.css';

initServerAuth();
initClientApi(getKimiWebApi());
createApp(PinnedWidget as Component).mount('#app');
