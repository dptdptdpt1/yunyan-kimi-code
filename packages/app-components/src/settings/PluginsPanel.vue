<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  EmptyState,
  Icon,
  IconButton,
  Input,
  SegmentedControl,
  Spinner,
} from '@moonshot-ai/app-ui';
import { usePlugins, type PluginViewModel } from '@moonshot-ai/app-client/composables';
import { connectEventsIfNeeded } from '@moonshot-ai/app-client/client';
import { hostsStore } from '@moonshot-ai/app-client/stores';
import AddPluginDialog from '../extensions/plugins/AddPluginDialog.vue';
import InstalledPlugins from '../extensions/plugins/InstalledPlugins.vue';
import PluginDetails from '../extensions/plugins/PluginDetails.vue';
import PluginMarketplace from '../extensions/plugins/PluginMarketplace.vue';
import PluginRow from '../extensions/plugins/PluginRow.vue';
import WebBridgeGuideDialog from '../extensions/plugins/WebBridgeGuideDialog.vue';
import { usePluginCapabilityGuides } from '../extensions/plugins/usePluginCapabilityGuides';
import { usePluginDetails, type PluginSourceView } from '../extensions/plugins/usePluginDetails';

const props = withDefaults(defineProps<{
  initialView?: PluginSourceView;
  initialPluginId?: string;
  presentation?: 'settings' | 'work';
  customInstallLabel?: string;
  pickDirectory?: () => Promise<string | undefined>;
}>(), { presentation: 'settings' });
const isWork = computed(() => props.presentation === 'work');

const emit = defineEmits<{
  detailsChange: [name: string | undefined];
  tryPrompt: [prompt: string];
}>();

const { t, locale } = useI18n();
const {
  state,
  rows,
  installedRows,
  officialRows,
  curatedRows,
  marketplaceRows,
  refresh,
  clearRowErrors,
} = usePlugins({ locale });

const {
  webBridgeGuideOpen,
  webBridgeChecking,
  cuPermissionWaiting,
  onPluginInstalled,
  openWebBridgeGuide,
  closeWebBridgeGuideLater,
  confirmWebBridgeGuideDone,
  selectWebBridgeBrowser,
  requestCuPermissionsFromDetail,
} = usePluginCapabilityGuides(rows);

onMounted(() => {
  clearRowErrors();
  connectEventsIfNeeded();
  void refresh(true);
  if (props.initialPluginId !== undefined) openInitialDetails(props.initialPluginId);
});

const activeView = ref<PluginSourceView>(props.initialView ?? 'marketplace');
const search = ref('');
const searchInput = ref<InstanceType<typeof Input>>();
const customOpen = ref(false);
const panelRef = ref<HTMLElement | null>(null);

const { selectedRow, openDetails: openSelectedDetails, closeDetails, clearDetails } = usePluginDetails({
  activeView,
  containerRef: panelRef,
  locale,
  onBeforeOpen: () => {
    customOpen.value = false;
  },
});

function openInitialDetails(pluginId: string): void {
  let stop: (() => void) | undefined;
  stop = watch(
    [() => state.loaded, () => state.loading, marketplaceRows],
    ([loaded, loading, available]) => {
      if (!loaded || loading) return;
      stop?.();
      const row = available.find((item) => item.id === pluginId);
      if (row !== undefined) void openDetails(row);
    },
    { immediate: true },
  );
}

const viewOptions = computed(() => [
  { value: 'marketplace', label: t('settings.plugins.marketplace') },
  { value: 'installed', label: t('settings.plugins.myPlugins') },
]);

function selectView(value: string): void {
  activeView.value = value === 'installed' ? 'installed' : 'marketplace';
}

watch(selectedRow, () => {
  emit('detailsChange', selectedRow.value?.displayName);
});

async function openDetails(row: PluginViewModel, view: PluginSourceView = activeView.value): Promise<void> {
  activeView.value = view;
  await openSelectedDetails(row);
}

function matchesSearch(row: PluginViewModel): boolean {
  const query = search.value.trim().toLocaleLowerCase();
  if (query === '') return true;
  return [row.displayName, row.shortDescription ?? '']
    .some((value) => value.toLocaleLowerCase().includes(query));
}

const workSections = computed(() => [
  { key: 'installed', title: t('settings.plugins.installed'), rows: installedRows.value.filter(matchesSearch), view: 'installed' as const },
  { key: 'official', title: t('settings.plugins.official'), rows: officialRows.value.filter(matchesSearch), view: 'marketplace' as const },
  { key: 'curated', title: t('settings.plugins.curated'), rows: curatedRows.value.filter(matchesSearch), view: 'marketplace' as const },
]);
const workCategory = ref('installed');
function selectWorkCategory(key: string): void {
  workCategory.value = key;
  panelRef.value?.querySelector<HTMLElement>(`[data-category="${key}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function openCustomInstall(): void {
  customOpen.value = true;
}

async function onCustomInstalled(row: PluginViewModel | undefined): Promise<void> {
  customOpen.value = false;
  if (row) {
    await openDetails(row, 'installed');
    return;
  }
  activeView.value = 'installed';
  clearDetails();
}

defineExpose({ closeDetails });
</script>

<template>
  <section ref="panelRef" class="sec plugins-panel">
    <h3 class="pp-panel-title">{{ t('settings.tabs.plugins') }}</h3>
    <p v-if="hostsStore().hosts.length > 0" class="pp-scope-hint">{{ t('settings.plugins.localOnlyHint') }}</p>

    <template v-if="selectedRow === undefined">
      <div class="pp-toolbar">
        <nav v-if="isWork" class="pp-categories" :aria-label="t('settings.tabs.plugins')">
          <button v-for="section in workSections" :key="section.key" type="button" :aria-pressed="workCategory === section.key" @click="selectWorkCategory(section.key)">{{ section.title }}</button>
        </nav>
        <SegmentedControl
          v-else
          :model-value="activeView"
          :options="viewOptions"
          size="sm"
          @update:model-value="selectView"
        />
        <div class="pp-tools">
          <div
            class="pp-search"
            :class="{ 'pp-search--hidden': !isWork && activeView !== 'marketplace' }"
            :aria-hidden="!isWork && activeView !== 'marketplace'"
            :inert="isWork || activeView === 'marketplace' ? undefined : true"
          >
            <Icon name="search" size="sm" class="pp-search-icon" />
            <Input
              ref="searchInput"
              v-model="search"
              size="sm"
              :disabled="!isWork && activeView !== 'marketplace'"
              :placeholder="t('settings.plugins.searchPlaceholder')"
              :aria-label="t('settings.plugins.searchPlaceholder')"
            />
            <IconButton v-if="search" class="pp-search-clear" size="xs" :label="t('sidebar.searchClear')" @click="search = ''; searchInput?.focus()"><Icon name="close" size="sm" /></IconButton>
          </div>
          <slot name="tools" :open-custom-install="openCustomInstall">
            <Button variant="outline" @click="openCustomInstall">
              <Icon name="plus" size="md" />
              {{ customInstallLabel ?? t('settings.plugins.customInstall') }}
            </Button>
          </slot>
        </div>
      </div>
      <AddPluginDialog
        :open="customOpen"
        :pick-directory="pickDirectory"
        @close="customOpen = false"
        @installed="onCustomInstalled"
      />
      <div v-if="state.catalogError || state.capabilitiesLoadFailed" class="pp-notice" role="status">
        <span>{{ t('settings.plugins.catalogUnavailable') }}</span>
        <Button variant="secondary" @click="refresh(true)">
          {{ t('settings.plugins.retry') }}
        </Button>
      </div>
    </template>

    <div v-if="state.loading && !state.loaded" class="pp-loading">
      <Spinner size="sm" />
      <span>{{ t('common.loading') }}</span>
    </div>

    <div v-else-if="state.error" class="pp-load-error" role="alert">
      <span class="pp-load-error-text">{{ state.error }}</span>
      <Button variant="secondary" @click="refresh(true)">
        {{ t('settings.plugins.retry') }}
      </Button>
    </div>

    <PluginDetails
      v-else-if="selectedRow"
      :row="selectedRow"
      :source-view="activeView"
      :cu-permission-waiting="cuPermissionWaiting"
      :try-prompts="isWork"
      @back="closeDetails"
      @try-prompt="emit('tryPrompt', $event)"
      @installed="onPluginInstalled"
      @open-webbridge-guide="openWebBridgeGuide('detail')"
      @request-cu-permissions="requestCuPermissionsFromDetail"
    />

    <div v-else-if="isWork" class="pp-view">
      <section v-for="section in workSections" :key="section.key" class="pp-section" :data-category="section.key">
        <h3 v-if="section.key !== 'installed'" class="sec-title">{{ section.title }}</h3>
        <div v-if="section.rows.length" class="settings-group">
          <PluginRow v-for="row in section.rows" :key="row.id" :row="row" @details="openDetails(row, section.view)" @installed="onPluginInstalled" />
        </div>
        <EmptyState v-else :title="t(search.trim() ? 'settings.plugins.searchEmpty' : section.key === 'installed' ? 'settings.plugins.installedEmpty' : 'settings.plugins.empty')" />
      </section>
    </div>

    <PluginMarketplace
      v-else-if="activeView === 'marketplace'"
      :search="search"
      @details="openDetails"
      @installed="onPluginInstalled"
    />

    <InstalledPlugins
      v-else
      @details="openDetails"
    />

    <WebBridgeGuideDialog
      :open="webBridgeGuideOpen"
      :checking="webBridgeChecking"
      @later="closeWebBridgeGuideLater"
      @done="confirmWebBridgeGuideDone"
      @select-browser="selectWebBridgeBrowser"
    />
  </section>
</template>

<style scoped src="./settings-common.css"></style>

<style scoped>
.pp-categories { display: flex; gap: 8px; overflow-x: auto; }
.pp-categories button { flex: none; height: 36px; padding: 0 12px; border: 0; border-radius: 999px; background: transparent; color: var(--color-text-muted); font: inherit; font-size: 14px; cursor: pointer; }
.pp-categories button[aria-pressed="true"] { background: var(--color-well); color: var(--color-text); }
.pp-categories button:hover { background: var(--color-hover); }
.pp-view { display: flex; flex-direction: column; gap: var(--space-4); }
.pp-section { display: flex; flex-direction: column; gap: var(--space-3); }
.plugins-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.pp-panel-title {
  margin: 0;
  color: var(--color-text);
  font-family: var(--font-ui);
  font-size: var(--text-base);
  font-weight: var(--weight-medium);
}

.pp-scope-hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
}

.pp-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.pp-tools {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.pp-search {
  position: relative;
  width: 200px;
}

.pp-search--hidden {
  visibility: hidden;
}

.pp-search-icon {
  position: absolute;
  top: 50%;
  left: var(--space-3);
  z-index: 1;
  color: var(--color-text-faint);
  pointer-events: none;
  transform: translateY(-50%);
}

.pp-search :deep(.ui-input) {
  padding-left: 30px;
}
.pp-search:has(.pp-search-clear) :deep(.ui-input) { padding-right: 28px; }
.pp-search-clear { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); color: var(--color-text-faint); }

.pp-notice,
.pp-load-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border: var(--p-hairline) solid var(--color-line);
  border-radius: var(--radius-xl);
  background: var(--color-surface-raised);
  font-size: var(--text-xs);
}

.pp-notice {
  color: var(--color-text-muted);
}

.pp-load-error-text {
  color: var(--color-danger);
  font-size: var(--text-sm);
}

.pp-loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  padding: var(--space-6) 0;
  color: var(--color-text-muted);
  font-size: var(--text-base);
}
</style>
