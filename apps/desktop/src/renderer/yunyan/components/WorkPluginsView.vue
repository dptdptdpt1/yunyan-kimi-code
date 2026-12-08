<script setup lang="ts">
import { onMounted } from 'vue';
import { usePlugins } from '@moonshot-ai/app-client/composables';
import { PluginsPanel } from '@moonshot-ai/app-components';
import { Badge, Button } from '@moonshot-ai/app-ui';

const emit = defineEmits<{
  switchToCloudPlugins: [];
}>();

const { probeSupport } = usePlugins();
onMounted(() => {
  void probeSupport();
});
</script>

<template>
  <section class="work-plugins" aria-label="本地插件市场">
    <header class="work-plugins-heading">
      <div class="heading-copy">
        <div class="title-line"><h1>本地插件市场</h1><Badge>Work · 本地底座</Badge></div>
        <p>来自 KCD 官方插件市场与自定义/企业受管源，运行在本地工作区（如 Kimi Datasource、浏览器扩展、Word/Excel/PDF）；云端 KHA 金融库请切换至 Chat 模式查看。</p>
      </div>
      <Button class="cloud-plugins-button" variant="secondary" size="sm" trailing-icon="chevron-right" @click="emit('switchToCloudPlugins')">前往云端 KHA 插件</Button>
    </header>
    <div class="work-plugins-body">
      <PluginsPanel />
    </div>
  </section>
</template>

<style scoped>
.work-plugins { display: flex; flex-direction: column; box-sizing: border-box; height: 100%; min-width: 0; min-height: 0; overflow: hidden; background: var(--color-surface); color: var(--color-text); font-family: var(--font-ui); }
.work-plugins-heading { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; flex-shrink: 0; gap: var(--space-4); padding: var(--space-6); border-bottom: 1px solid var(--color-line); }
.heading-copy { flex: 1 1 420px; min-width: 0; }
.title-line { display: flex; align-items: center; flex-wrap: wrap; gap: var(--space-3); }
h1 { margin: 0; font-size: var(--text-xl); font-weight: 600; letter-spacing: -0.02em; }
.heading-copy p { margin: var(--space-2) 0 0; color: var(--color-text-muted); font-size: var(--text-sm); line-height: 1.6; }
.cloud-plugins-button { flex-shrink: 0; }
.work-plugins-body { flex: 1; min-height: 0; overflow: auto; padding: var(--space-6); }
@media (max-width: 720px) {
  .work-plugins-heading, .work-plugins-body { padding: var(--space-4); }
}
</style>
