<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  Icon,
  IconButton,
  Input,
  SegmentedControl,
  Spinner,
} from '@moonshot-ai/app-ui';
import {
  CUSTOM_INSTALL_ROW_ID,
  usePlugins,
  type PluginViewModel,
} from '@moonshot-ai/app-client/composables';
import { connectEventsIfNeeded } from '@moonshot-ai/app-client/client';
import { hostsStore } from '@moonshot-ai/app-client/stores';
import PluginDetails from './PluginDetails.vue';
import PluginRow from './PluginRow.vue';
import WebBridgeGuideDialog from './WebBridgeGuideDialog.vue';
import { pluginErrorMessage } from './pluginErrorMessage';
import { usePluginCapabilityGuides } from './usePluginCapabilityGuides';

const props = withDefaults(defineProps<{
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
  marketplaceRows,
  officialRows,
  curatedRows,
  installedRows,
  installedGroups,
  refresh,
  installSource,
  clearRowErrors,
  busyKey,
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
});

type PluginView = 'marketplace' | 'installed';

const activeView = ref<PluginView>('marketplace');
const selectedRowId = ref<string | null>(null);
const search = ref('');
const searchInput = ref<InstanceType<typeof Input>>();
const customOpen = ref(false);
const customSource = ref('');
const customTrusted = ref(false);
const customPickError = ref('');

watch(customOpen, (open) => {
  if (!open) return;
  customTrusted.value = false;
  customPickError.value = '';
});

function openCustomInstall(): void {
  customOpen.value = true;
}

async function pickCustomDirectory(): Promise<void> {
  if (!props.pickDirectory) return;
  customPickError.value = '';
  try {
    const picked = await props.pickDirectory();
    if (picked !== undefined) customSource.value = picked;
  } catch (error) {
    customPickError.value = t('settings.plugins.customPickFailed', { reason: error instanceof Error ? error.message : String(error) });
  }
}
const panelRef = ref<HTMLElement | null>(null);
let detailsReturnRowId: string | null = null;

function selectionId(row: PluginViewModel, view: PluginView): string {
  return view === 'installed' ? (row.installedPlugin?.id ?? row.id) : row.id;
}

const selectedRow = computed(() =>
  selectedRowId.value === null
    ? undefined
    : (activeView.value === 'installed' ? installedRows.value : marketplaceRows.value)
      .find((row) => selectionId(row, activeView.value) === selectedRowId.value),
);

watch(selectedRow, () => {
  emit('detailsChange', selectedRow.value?.displayName);
  if (selectedRowId.value !== null && selectedRow.value === undefined) {
    void closeDetails();
  }
});

const viewOptions = computed(() => [
  { value: 'marketplace', label: t('settings.plugins.marketplace') },
  { value: 'installed', label: t('settings.plugins.myPlugins') },
]);

function selectView(value: string): void {
  activeView.value = value === 'installed' ? 'installed' : 'marketplace';
}

function matchesSearch(row: PluginViewModel): boolean {
  const query = search.value.trim().toLocaleLowerCase();
  if (query === '') return true;
  return [row.displayName, row.shortDescription ?? '']
    .some((value) => value.toLocaleLowerCase().includes(query));
}

const visibleOfficialRows = computed(() => officialRows.value.filter(matchesSearch));
const visibleCuratedRows = computed(() => curatedRows.value.filter(matchesSearch));
const marketplaceSections = computed(() => [
  { key: 'official', title: t('settings.plugins.official'), rows: visibleOfficialRows.value },
  { key: 'curated', title: t('settings.plugins.curated'), rows: visibleCuratedRows.value },
]);
const installedSections = computed(() => [
  { key: 'custom', title: t('settings.plugins.custom'), rows: installedGroups.value.custom },
  { key: 'marketplace', title: t('settings.plugins.marketplaceGroup'), rows: installedGroups.value.marketplace },
]);

const workSections = computed(() => [
  { key: 'installed', title: t('settings.plugins.installed'), rows: installedRows.value.filter(matchesSearch), view: 'installed' as const },
  ...marketplaceSections.value.map((section) => ({ ...section, view: 'marketplace' as const })),
]);
const workCategory = ref('installed');
function selectWorkCategory(key: string): void {
  workCategory.value = key;
  panelRef.value?.querySelector<HTMLElement>(`[data-category="${key}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

const customBusy = computed(() => state.busy[busyKey(CUSTOM_INSTALL_ROW_ID, 'install')] === true);
const customError = computed(() => pluginErrorMessage(state.rowErrors[CUSTOM_INSTALL_ROW_ID], t));

async function submitCustom(): Promise<void> {
  const source = customSource.value.trim();
  if (source === '' || customBusy.value || !customTrusted.value) return;
  const before = new Set(installedRows.value.map((row) => row.id));
  await installSource(source);
  if (state.rowErrors[CUSTOM_INSTALL_ROW_ID] === undefined) {
    customSource.value = '';
    customOpen.value = false;
    const installed = installedRows.value.find((row) => !before.has(row.id));
    if (installed) await openDetails(installed, 'installed');
    else {
      activeView.value = 'installed';
      selectedRowId.value = null;
    }
  }
}

async function openDetails(row: PluginViewModel, view: PluginView = activeView.value): Promise<void> {
  activeView.value = view;
  detailsReturnRowId = row.id;
  customOpen.value = false;
  selectedRowId.value = selectionId(row, activeView.value);
  await nextTick();
  panelRef.value
    ?.querySelector<HTMLButtonElement>('.plugin-details__header .ui-icon-button')
    ?.focus();
}

async function closeDetails(): Promise<void> {
  selectedRowId.value = null;
  await nextTick();
  const rowButton = [
    ...(panelRef.value?.querySelectorAll<HTMLButtonElement>('[data-plugin-row]') ?? []),
  ].find((button) => button.dataset.pluginRow === detailsReturnRowId);
  const selectedTab = panelRef.value?.querySelector<HTMLButtonElement>(
    '[role="tab"][aria-selected="true"], .pp-categories [aria-pressed="true"]',
  );
  (rowButton ?? selectedTab)?.focus();
  detailsReturnRowId = null;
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
        <SegmentedControl v-else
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
            <Button size="sm" variant="ghost" @click="openCustomInstall">
              <Icon name="plus" size="md" />
              {{ customInstallLabel ?? t('settings.plugins.customInstall') }}
            </Button>
          </slot>
        </div>
      </div>
      <Dialog
        v-if="customOpen"
        :open="true"
        :title="t('settings.plugins.customInstall')"
        size="md"
        initial-focus="input"
        :close-on-overlay="!customBusy"
        :close-on-esc="!customBusy"
        :hide-close="customBusy"
        @close="customOpen = false"
      >
        <form id="plugin-custom-install-form" class="pp-custom-form" @submit.prevent="submitCustom">
          <div class="pp-custom-source">
            <Input
              v-model="customSource"
              :disabled="customBusy"
              :placeholder="t('settings.plugins.customInstallPlaceholder')"
              :aria-label="t('settings.plugins.customInstall')"
            />
            <Button v-if="pickDirectory" type="button" variant="secondary" :disabled="customBusy" @click="pickCustomDirectory">
              {{ t('settings.plugins.customPickDirectory') }}
            </Button>
          </div>
          <p class="pp-custom-hint">{{ t('settings.plugins.customInstallHint') }}</p>
          <div class="pp-custom-warning" role="note">
            <Icon name="alert-triangle" size="sm" />
            <span>{{ t('settings.plugins.customInstallWarning') }}</span>
          </div>
          <Checkbox v-model="customTrusted" :disabled="customBusy" class="pp-custom-trust">{{ t('settings.plugins.customInstallTrust') }}</Checkbox>
          <p v-if="customPickError" class="pp-error" role="alert">{{ customPickError }}</p>
          <p v-if="customError" class="pp-error" role="alert">{{ customError }}</p>
        </form>
        <template #foot>
          <Button variant="secondary" :disabled="customBusy" @click="customOpen = false">
            {{ t('common.cancel') }}
          </Button>
          <Button
            variant="primary"
            type="submit"
            form="plugin-custom-install-form"
            :loading="customBusy"
            :disabled="customSource.trim() === '' || !customTrusted"
          >
            {{ t('settings.plugins.install') }}
          </Button>
        </template>
      </Dialog>
      <div v-if="state.catalogError || state.capabilitiesLoadFailed" class="pp-notice" role="status">
        <span>{{ t('settings.plugins.catalogUnavailable') }}</span>
        <Button size="sm" variant="ghost" @click="refresh(true)">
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
      <Button size="sm" variant="secondary" @click="refresh(true)">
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

    <template v-else>
      <div v-if="isWork" class="pp-view">
        <section v-for="section in workSections" :key="section.key" class="pp-section" :data-category="section.key">
          <h3 v-if="section.key !== 'installed'" class="sec-title">{{ section.title }}</h3>
          <div v-if="section.rows.length" class="settings-group">
            <PluginRow v-for="row in section.rows" :key="row.id" :row="row" @details="openDetails(row, section.view)" @installed="onPluginInstalled" />
          </div>
          <EmptyState v-else :title="t(search.trim() ? 'settings.plugins.searchEmpty' : section.key === 'installed' ? 'settings.plugins.installedEmpty' : 'settings.plugins.empty')" />
        </section>
      </div>
      <div v-else-if="activeView === 'marketplace'" class="pp-view">
        <section
          v-for="section in marketplaceSections"
          v-show="section.rows.length > 0"
          :key="section.key"
          class="pp-section"
        >
          <h3 class="sec-title">{{ section.title }}</h3>
          <div class="settings-group settings-group-divided">
            <PluginRow
              v-for="row in section.rows"
              :key="row.id"
              :row="row"
              @details="openDetails(row)"
              @installed="onPluginInstalled"
            />
          </div>
        </section>
        <EmptyState
          v-if="visibleOfficialRows.length === 0 && visibleCuratedRows.length === 0"
          :title="t(search.trim() ? 'settings.plugins.searchEmpty' : 'settings.plugins.empty')"
        />
      </div>

      <div v-else class="pp-view">
        <section
          v-for="section in installedSections"
          v-show="section.rows.length > 0"
          :key="section.key"
          class="pp-section pp-installed-section"
          :data-origin="section.key"
        >
          <h3 class="sec-title">{{ section.title }}</h3>
          <div class="settings-group settings-group-divided">
            <PluginRow
              v-for="row in section.rows"
              :key="row.id"
              :row="row"
              @details="openDetails(row)"
            />
          </div>
        </section>
        <EmptyState
          v-if="installedRows.length === 0"
          :title="t('settings.plugins.installedEmpty')"
        />
      </div>

    </template>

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
.plugins-panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.pp-panel-title,
.sec-title {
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

.pp-custom-form {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.pp-custom-hint,
.pp-error {
  margin: 0;
  font-size: var(--text-xs);
  line-height: var(--leading-relaxed);
}

.pp-custom-source {
  display: flex;
  gap: 8px;
}
.pp-custom-source > :first-child {
  flex: 1;
  min-width: 0;
}
.pp-custom-warning {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-lg, 8px);
  background: color-mix(in srgb, var(--color-warning, #d97706) 10%, transparent);
  color: var(--color-text);
  font-size: 12px;
  line-height: 18px;
}
.pp-custom-warning :deep(svg) {
  flex: none;
  margin-top: 1px;
  color: var(--color-warning, #d97706);
}
.pp-custom-trust {
  font-size: 13px;
}
.pp-custom-hint {
  color: var(--color-text-faint);
}

.pp-error {
  color: var(--color-danger);
}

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

.pp-view,
.pp-section {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.pp-view {
  gap: var(--space-4);
}


</style>
