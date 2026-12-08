<script setup lang="ts">
import { onMounted } from 'vue';
import { usePlugins } from '@moonshot-ai/app-client/composables';
import { PluginsPanel } from '@moonshot-ai/app-components';

defineEmits<{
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
      <h1>插件市场</h1>
    </header>
    <div class="work-plugins-body">
      <PluginsPanel />
    </div>
  </section>
</template>

<style scoped>
.work-plugins { display: flex; flex-direction: column; box-sizing: border-box; height: 100%; min-width: 0; min-height: 0; overflow: hidden; background: var(--color-surface); color: var(--color-text); font-family: var(--font-ui); }
.work-plugins-heading { flex-shrink: 0; padding: var(--space-6); border-bottom: 1px solid var(--color-line); }
h1 { margin: 0; font-size: var(--text-xl); font-weight: 600; letter-spacing: -0.02em; }
.work-plugins-body { flex: 1; min-height: 0; overflow: auto; padding: var(--space-6); }
@media (max-width: 720px) {
  .work-plugins-heading, .work-plugins-body { padding: var(--space-4); }
}
</style>
