<script setup lang="ts">
import { computed, ref } from 'vue';
import { Button, Input, Switch } from '@moonshot-ai/app-ui';
import { KHA_CONFIG_KEY, createKhaClient, khaBalanceText } from '../../api/khaClient';
import { khaErrorText } from '../../api/khaErrors';
import { useKhaChat } from '../composables/useKhaChat';
import { useKhaCatalog } from '../composables/useKhaCatalog';
import { useWorkMode } from '../composables/useWorkMode';

const { engineeringMode } = useWorkMode();
const { baseUrl, apiKey, error, balance, balanceError, refreshBalance, saveConfig, resetConfigToDefault, confirmLeaveCurrentTurn } = useKhaChat();
const catalog = useKhaCatalog();
const draftBaseUrl = ref(baseUrl.value);
const draftApiKey = ref(apiKey.value);
const usingDefaults = ref(localStorage.getItem(KHA_CONFIG_KEY) === null);
const testing = ref(false);
const tested = ref(false);
const connectionError = ref('');
const balanceText = computed(() => balance.value ? ` · 可用余额 ${khaBalanceText(balance.value.available, baseUrl.value)}` : '');
const defaultHint = computed(() => usingDefaults.value && Boolean(apiKey.value)
  && draftBaseUrl.value === baseUrl.value && draftApiKey.value === apiKey.value);

async function applyConfig(reset: boolean): Promise<boolean | 'cancelled'> {
  if (reset) {
    if (!await confirmLeaveCurrentTurn({ keepDraft: true })) return 'cancelled';
    return resetConfigToDefault();
  }
  const next = { baseUrl: draftBaseUrl.value.trim(), apiKey: draftApiKey.value.trim() };
  if (!next.baseUrl) throw new Error('请填写 KHA Base URL');
  if (!next.apiKey) throw new Error('请填写 KIMI_API_KEY');
  if (next.baseUrl === baseUrl.value && next.apiKey === apiKey.value) return true;
  await createKhaClient(next).listAgents();
  if (!await confirmLeaveCurrentTurn({ keepDraft: true })) return 'cancelled';
  return saveConfig(next);
}

async function testConnection(reset = false) {
  testing.value = true;
  tested.value = false;
  connectionError.value = '';
  try {
    const saved = await applyConfig(reset);
    if (saved === 'cancelled') return;
    if (!saved) {
      connectionError.value = error.value;
      return;
    }
    draftBaseUrl.value = baseUrl.value;
    draftApiKey.value = apiKey.value;
    usingDefaults.value = localStorage.getItem(KHA_CONFIG_KEY) === null;
    await Promise.all([catalog.loadCatalog(true), refreshBalance()]);
    connectionError.value = catalog.error.value;
    tested.value = catalog.connected.value && !connectionError.value;
  } catch (reason) {
    connectionError.value = `连接测试未通过，配置未保存：${khaErrorText(reason)}`;
  } finally {
    testing.value = false;
  }
}
</script>

<template>
  <section class="yunyan-settings" aria-label="云研设置">
    <div class="engineering-setting">
      <div>
        <h3>工程模式（开发者视图）</h3>
        <p>开启后显示终端、Git Diff、Inspector、远程控制及代码目录视图</p>
      </div>
      <Switch v-model="engineeringMode" label="工程模式（开发者视图）" />
    </div>
    <form class="connection-settings" aria-label="云端服务连接" @submit.prevent="testConnection()">
      <h3>云端服务连接</h3>
      <label>Base URL<Input v-model="draftBaseUrl" type="url" autocomplete="off" :disabled="testing" required /></label>
      <label>API Key（KIMI_API_KEY）<Input v-model="draftApiKey" type="password" autocomplete="off" :disabled="testing" /></label>
      <p v-if="defaultHint" class="default-hint">已使用默认环境配置</p>
      <div class="connection-actions">
        <Button type="submit" size="sm" :loading="testing" :disabled="testing">保存并测试连接</Button>
        <Button variant="ghost" size="sm" :disabled="testing" @click="testConnection(true)">恢复默认</Button>
      </div>
      <p v-if="connectionError" class="connection-error" role="alert">{{ connectionError }}</p>
      <template v-else-if="tested">
        <p class="connection-result" role="status">连接成功 · {{ catalog.agents.value.length }} 位专家 · {{ catalog.plugins.value.length }} 个插件{{ balanceText }}</p>
        <p v-if="balanceError" class="connection-error" role="alert">{{ balanceError }}</p>
        <p v-else-if="balance && balance.available <= 0" class="connection-error" role="alert">账户余额不足，无法发起对话，请充值后再试。</p>
      </template>
    </form>
  </section>
</template>

<style scoped>
.yunyan-settings { display: flex; flex-direction: column; gap: 28px; }
.yunyan-settings h3 { margin: 0; font-size: var(--text-sm); font-weight: 550; color: var(--color-text); }
.yunyan-settings p { margin: 6px 0 0; font-size: var(--text-xs); line-height: 1.6; color: var(--color-text-muted); }
.engineering-setting { display: flex; align-items: center; justify-content: space-between; gap: 24px; }
.connection-settings { display: flex; flex-direction: column; gap: 14px; }
.connection-settings label { display: flex; flex-direction: column; gap: 8px; font-size: var(--text-xs); color: var(--color-text-muted); }
.connection-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.connection-settings .connection-error { color: var(--color-danger); white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
