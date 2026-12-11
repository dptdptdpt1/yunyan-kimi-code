<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue';
import { usePlugins } from '@moonshot-ai/app-client/composables';
import { PluginsPanel, useAnchoredMenu } from '@moonshot-ai/app-components';
import { Button, Icon, IconButton, Menu, MenuItem } from '@moonshot-ai/app-ui';
import WorkSkillsView from './WorkSkillsView.vue';
import WorkConnectorsView from './WorkConnectorsView.vue';
import { useWorkMode } from '../composables/useWorkMode';
import { canPickWorkspaceDirectory, pickNativeDirectory } from '../../lib/nativeWorkspacePicker';

const pickPluginDirectory = canPickWorkspaceDirectory() ? () => pickNativeDirectory({ title: '选择插件文件夹' }) : undefined;

defineEmits<{
  switchToCloudPlugins: [];
  openSkillFile: [path: string];
  tryPrompt: [prompt: string];
}>();

const { probeSupport } = usePlugins();
const { setNavTab } = useWorkMode();
const panel = ref<InstanceType<typeof PluginsPanel>>();
const backButton = ref<HTMLButtonElement>();
const activeCatalog = ref<'plugins' | 'skills' | 'connectors'>('plugins');
const skillsView = ref<InstanceType<typeof WorkSkillsView>>();
const connectorsView = ref<InstanceType<typeof WorkConnectorsView>>();
const addMenu = ref<InstanceType<typeof Menu> | null>(null);
const { open: addMenuOpen, menuStyle: addMenuStyle, toggleAnchored: toggleAddMenu, close: closeAddMenu } = useAnchoredMenu(addMenu);

async function addFrom(kind: 'plugin' | 'connector' | 'skill', openCustomInstall: () => void): Promise<void> {
  closeAddMenu();
  if (kind === 'plugin') {
    openCustomInstall();
    return;
  }
  activeCatalog.value = kind === 'connector' ? 'connectors' : 'skills';
  await nextTick();
  if (kind === 'connector') connectorsView.value?.openDiscover();
  else skillsView.value?.openDiscover();
}
const detailName = ref<string>();
async function onDetailsChange(name: string | undefined): Promise<void> {
  detailName.value = name;
  if (name !== undefined) {
    await nextTick();
    backButton.value?.focus();
  }
}
onMounted(() => {
  void probeSupport();
});
</script>

<template>
  <section class="work-plugins" aria-label="本地插件市场">
    <header class="work-plugins-bar">
      <nav v-if="activeCatalog === 'plugins' && detailName !== undefined" class="detail-breadcrumb" aria-label="插件详情导航">
        <button ref="backButton" type="button" @click="panel?.closeDetails()">插件</button>
        <Icon name="chevron-right" size="sm" />
        <span>{{ detailName }}</span>
      </nav>
      <nav v-else class="catalog-tabs" aria-label="工具目录">
        <button type="button" :class="{ 'current-tab': activeCatalog === 'plugins' }" :aria-pressed="activeCatalog === 'plugins'" @click="activeCatalog = 'plugins'">插件</button>
        <button type="button" :class="{ 'current-tab': activeCatalog === 'skills' }" :aria-pressed="activeCatalog === 'skills'" @click="activeCatalog = 'skills'">技能</button>
        <button type="button" :class="{ 'current-tab': activeCatalog === 'connectors' }" :aria-pressed="activeCatalog === 'connectors'" @click="activeCatalog = 'connectors'">连接器</button>
      </nav>
      <IconButton size="sm" label="关闭插件" @click="setNavTab('work')"><Icon name="close" /></IconButton>
    </header>
    <div v-show="activeCatalog === 'plugins'" class="work-plugins-body">
      <div class="work-plugins-content">
        <header v-if="detailName === undefined" class="work-plugins-heading"><h1>插件</h1><p>为云研装上你常用的工具，对话中输入 / 即可调用</p></header>
        <PluginsPanel ref="panel" presentation="work" custom-install-label="从链接或文件夹安装" :pick-directory="pickPluginDirectory" @details-change="onDetailsChange" @try-prompt="$emit('tryPrompt', $event)">
          <template #tools="{ openCustomInstall }">
            <Button size="sm" variant="secondary" class="work-plugins-add" :aria-expanded="addMenuOpen" aria-haspopup="menu" @click="toggleAddMenu($event, 'right')">添加<Icon name="chevron-down" size="sm" /></Button>
            <Teleport to="body">
              <Menu v-if="addMenuOpen" ref="addMenu" class="ui-menu-floating work-plugins-add-menu" :style="addMenuStyle" aria-label="添加">
                <MenuItem @click="addFrom('plugin', openCustomInstall)">从链接或文件夹安装插件</MenuItem>
                <MenuItem @click="addFrom('connector', openCustomInstall)">发现连接器</MenuItem>
                <MenuItem @click="addFrom('skill', openCustomInstall)">发现技能</MenuItem>
              </Menu>
            </Teleport>
          </template>
        </PluginsPanel>
      </div>
    </div>
    <WorkSkillsView v-if="activeCatalog === 'skills'" ref="skillsView" @open-file="$emit('openSkillFile', $event)" />
    <WorkConnectorsView v-if="activeCatalog === 'connectors'" ref="connectorsView" @open-plugins="activeCatalog = 'plugins'" />
  </section>
</template>

<style scoped>
.work-plugins { display: flex; flex-direction: column; box-sizing: border-box; height: 100%; min-width: 0; min-height: 0; overflow: hidden; container-type: inline-size; background: light-dark(#fff, var(--color-surface)); color: var(--color-text); font-family: var(--font-ui); }
.work-plugins-bar { display: flex; flex: none; align-items: center; justify-content: space-between; height: 44px; padding: 0 12px; border-bottom: .5px solid var(--color-line); -webkit-app-region: drag; }
.work-plugins-bar :deep(button) { -webkit-app-region: no-drag; }
.catalog-tabs { display: flex; align-self: stretch; gap: 24px; }
.catalog-tabs button { padding: 0; border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 14px; cursor: pointer; }
.catalog-tabs button.current-tab { color: var(--color-text); border-bottom-color: var(--color-text); }
.current-tab { display: flex; align-items: center; align-self: stretch; border-bottom: 2px solid var(--color-text); font-size: 14px; }
.detail-breadcrumb { display: flex; align-items: center; gap: 12px; min-width: 0; font-size: 16px; }
.detail-breadcrumb button { padding: 6px; border: 0; border-radius: 8px; color: var(--color-text-muted); background: transparent; font: inherit; cursor: pointer; }
.detail-breadcrumb button:hover { background: var(--color-hover); }
.detail-breadcrumb span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
.work-plugins-content :deep(.plugin-details__header) { display: none; }
.work-plugins-content :deep(.plugin-details) { gap: 24px; }
.work-plugins-content :deep(.plugin-details__hero) { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px 24px; }
.work-plugins-content :deep(.plugin-details__hero > .plugin-icon) { grid-column: 1 / -1; width: 56px; height: 56px; border-radius: 12px; }
.work-plugins-content :deep(.plugin-details__name) { font-size: 20px; font-weight: 500; line-height: 28px; }
.work-plugins-content :deep(.plugin-details__tagline) { font-size: 14px; line-height: 20px; color: var(--color-text-faint); }
.work-plugins-content :deep(.plugin-details__content) { gap: 24px; }
.work-plugins-content :deep(.plugin-details__section) { gap: 8px; }
.work-plugins-content :deep(.plugin-details__description) { font-size: 14px; line-height: 20px; }
.work-plugins-content :deep(.plugin-details__section-title), .work-plugins-content :deep(.plugin-capabilities__group-title) { color: var(--color-text); font-size: 16px; font-weight: 500; line-height: 24px; }
.work-plugins-content :deep(.plugin-capabilities) { gap: 24px; }
.work-plugins-content :deep(.plugin-capabilities__title) { display: none; }
.work-plugins-content :deep(.plugin-capabilities__group) { gap: 8px; }
.work-plugins-content :deep(.plugin-capabilities__list) { gap: 0; }
.work-plugins-content :deep(.plugin-capabilities__item) { position: relative; align-items: center; gap: 4px 12px; padding: 16px 0; }
.work-plugins-content :deep(.plugin-capabilities__item + .plugin-capabilities__item)::before { content: ''; position: absolute; top: 0; left: 56px; right: 0; border-top: .5px solid var(--color-line); }
.work-plugins-content :deep(.plugin-capabilities__icon) { width: 44px; height: 44px; border-radius: 12px; background: var(--color-well); }
.work-plugins-content :deep(.plugin-capabilities__name) { font-size: 14px; font-weight: 400; line-height: 20px; }
.work-plugins-content :deep(.plugin-capabilities__description) { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; font-size: 14px; line-height: 20px; color: var(--color-text-faint); }
.work-plugins-heading { margin-bottom: 24px; }
h1 { margin: 0; font-size: 20px; font-weight: 500; line-height: 28px; }
.work-plugins-heading p { margin: 8px 0 0; color: var(--color-text-faint); font-size: 14px; line-height: 20px; }
.work-plugins-body { flex: 1; min-height: 0; overflow: auto; padding: 56px 32px 32px; }
.work-plugins-content { position: relative; max-width: 800px; margin: 0 auto; }
.work-plugins-content :deep(.pp-panel-title) { display: none; }
.work-plugins-content :deep(.pp-toolbar) { align-items: flex-start; gap: 16px; }
.work-plugins-content :deep(.pp-toolbar > .ui-seg) { gap: 8px; padding: 0; border: 0; background: transparent; }
.work-plugins-content :deep(.pp-toolbar .ui-seg__item) { height: 36px; padding: 0 12px; border-radius: 999px; font-size: 14px; font-weight: 400; }
.work-plugins-content :deep(.pp-toolbar .ui-seg__item.is-on) { background: var(--color-well); box-shadow: none; }
.work-plugins-content :deep(.pp-tools) { position: absolute; top: 8px; right: 0; max-width: 60%; flex-wrap: nowrap; }
.work-plugins-content :deep(.pp-tools > .ui-button) { border-radius: 999px; background: var(--color-well); color: var(--color-text); }
.work-plugins-content :deep(.pp-search) { width: 32px; transition: width 0.15s ease; }
.work-plugins-content :deep(.pp-search:focus-within), .work-plugins-content :deep(.pp-search:has(input:not(:placeholder-shown))) { width: 200px; }
.work-plugins-content :deep(.pp-search .ui-input) { box-sizing: border-box; width: 100%; min-width: 0; padding-right: 28px; border-color: transparent; border-radius: 12px; background: var(--color-well); font-size: 14px; line-height: 20px; }
.work-plugins-content :deep(.pp-search:not(:focus-within) .ui-input:placeholder-shown) { padding-inline: 0; }
.work-plugins-content :deep(.pp-search-icon) { left: 9px; }
.work-plugins-content :deep(.pp-search:not(:focus-within) .ui-input::placeholder) { color: transparent; }
.work-plugins-content :deep(.pp-section > .settings-group) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; border: 0; border-radius: 0; background: transparent; overflow: visible; }
.work-plugins-content :deep(.settings-group .plugin-row) { min-width: 0; border: .5px solid var(--color-line); border-radius: 16px; }
.work-plugins-content :deep(.plugin-actions) { padding: 12px 16px 12px 0; }
.work-plugins-content :deep(.plugin-actions > .ui-button) { border: 0; background: var(--color-well); color: var(--color-text); box-shadow: none; }
.work-plugins-content :deep(.plugin-details .plugin-actions > .ui-button--primary) { height: 32px; border-radius: 8px; background: var(--color-text); color: var(--color-surface); }
.work-plugins-content :deep(.plugin-row__summary) { min-height: 78px; align-items: center; gap: 0; }
.work-plugins-content :deep(.plugin-row__main) { align-items: center; gap: 10px; padding: 16px; border-radius: 16px; }
.work-plugins-content :deep(.plugin-row__main:hover .plugin-row__name) { color: var(--color-text); }
.work-plugins-content :deep(.plugin-row__title) { align-items: center; line-height: 24px; }
.work-plugins-content :deep(.plugin-row__name) { font-size: 16px; font-weight: 500; }
.work-plugins-content :deep(.plugin-row__version) { display: none; }
.work-plugins-content :deep(.plugin-row__description) { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; line-height: 20px; color: var(--color-text-faint); }
.work-plugins-content :deep(.plugin-icon--md) { box-sizing: border-box; width: 44px; height: 44px; border-radius: 12px; }
.work-plugins-content :deep(.sec-title) { font-size: 14px; font-weight: 400; color: var(--color-text-muted); }
@container (max-width: 720px) {
  .work-plugins-body { padding: 32px 16px; }
  .work-plugins-content :deep(.pp-tools) { position: static; max-width: 100%; }
  .work-plugins-content :deep(.pp-section > .settings-group) { grid-template-columns: minmax(0, 1fr); }
}
</style>
