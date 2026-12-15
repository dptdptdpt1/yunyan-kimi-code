<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Badge, Icon, IconButton, Link, Spinner } from '@moonshot-ai/app-ui';
import {
  isKimiCuMacCapability,
  isKimiCuPermissionMissing,
  isMembershipCreditPlugin,
  isWebBridgeExtensionDisconnected,
  pluginUsesInstalledCapabilities,
  readKimiCuPermissions,
  usePlugins,
  useMcpAuthorization,
  type PluginViewModel,
} from '@moonshot-ai/app-client/composables';
import type { AppPluginCapabilities } from '@moonshot-ai/app-core/api';
import PluginActions from './PluginActions.vue';
import PluginCapabilities from './PluginCapabilities.vue';
import PluginIcon from './PluginIcon.vue';
import PluginMembershipBadge from './PluginMembershipBadge.vue';
import PluginStatus from './PluginStatus.vue';

const props = withDefaults(defineProps<{
  row: PluginViewModel;
  sourceView: 'marketplace' | 'installed';
  cuPermissionWaiting?: boolean;
  tryPrompts?: boolean;
}>(), {
  cuPermissionWaiting: false,
  tryPrompts: false,
});
const emit = defineEmits<{
  back: [];
  installed: [row: PluginViewModel];
  openWebbridgeGuide: [];
  requestCuPermissions: [];
  tryPrompt: [prompt: string];
}>();
const { t, locale } = useI18n();
const { loadPluginCapabilities } = usePlugins({ locale });

const originLabel = computed(() => {
  if (props.sourceView === 'installed' && props.row.installedPlugin?.origin === 'custom') {
    return t('settings.plugins.custom');
  }
  if (props.row.official) return t('settings.plugins.official');
  if (props.row.catalogEntry !== undefined) return t('settings.plugins.curated');
  if (props.row.installedPlugin?.origin === 'marketplace') {
    return t('settings.plugins.marketplaceGroup');
  }
  return t('settings.plugins.custom');
});
const breadcrumbParent = computed(() =>
  props.sourceView === 'installed'
    ? t('settings.plugins.myPlugins')
    : t('settings.plugins.marketplaceGroup'),
);
const officialBadge = computed(() => originLabel.value === t('settings.plugins.official'));
const membershipPlugin = computed(() => isMembershipCreditPlugin(props.row));
const showWebBridgeBadge = computed(() => isWebBridgeExtensionDisconnected(props.row));
const showCuWaitingBadge = computed(() =>
  props.cuPermissionWaiting &&
  isKimiCuMacCapability(props.row) &&
  props.row.installedPlugin?.enabled === true &&
  !readKimiCuPermissions(props.row).granted,
);
const showCuPermissionBadge = computed(() =>
  !showCuWaitingBadge.value && isKimiCuPermissionMissing(props.row),
);

const PLATFORM_LABELS: Record<string, string> = { darwin: 'macOS', win32: 'Windows', linux: 'Linux', cloud: 'cloud' };
const keywords = computed(() => props.row.catalogEntry?.keywords ?? []);
const platforms = computed(() => (props.row.catalogEntry?.platforms ?? [])
  .map((platform) => platform === 'cloud' ? t('settings.plugins.platformCloud') : PLATFORM_LABELS[platform] ?? platform));
const usable = computed(() => props.row.installedPlugin?.enabled === true);
const examplePrompts = computed(() => {
  const name = props.row.displayName;
  const skills = capabilities.value?.skills ?? [];
  if (skills.length) {
    return skills.slice(0, 3).map((skill) => {
      const label = skill.displayName ?? skill.name;
      return { key: skill.name, label, description: skill.description, prompt: t('settings.plugins.tryPromptSkill', { plugin: name, skill: label }) };
    });
  }
  if ((capabilities.value?.mcpServers.length ?? 0) > 0) {
    return [{ key: name, label: name, description: props.row.shortDescription, prompt: t('settings.plugins.tryPromptPlugin', { plugin: name }) }];
  }
  return [];
});

const capabilities = ref<AppPluginCapabilities>();
const capabilitiesLoading = ref(false);
const capabilitiesError = ref<string>();
let capabilitiesGeneration = 0;
const capabilitiesKey = computed(() =>
  [
    props.row.id,
    props.row.installedPlugin?.id ?? '',
    props.row.installedPlugin?.version ?? '',
    props.row.catalogEntry?.version ?? '',
    props.sourceView,
    locale.value,
  ].join(':'),
);

async function loadCapabilities(): Promise<void> {
  const generation = ++capabilitiesGeneration;
  capabilitiesLoading.value = true;
  capabilitiesError.value = undefined;
  capabilities.value = undefined;
  try {
    const result = await loadPluginCapabilities(props.row, props.sourceView);
    if (generation === capabilitiesGeneration) capabilities.value = result;
  } catch (error) {
    if (generation !== capabilitiesGeneration) return;
    capabilitiesError.value = error instanceof Error ? error.message : String(error);
  } finally {
    if (generation === capabilitiesGeneration) capabilitiesLoading.value = false;
  }
}

watch(capabilitiesKey, loadCapabilities, { immediate: true });

const {
  states: authorization,
  refresh: refreshAuthorization,
  authorize,
  cancel,
  reset,
} = useMcpAuthorization();
const pluginId = computed(() =>
  pluginUsesInstalledCapabilities(props.row, props.sourceView)
    ? props.row.installedPlugin!.id
    : undefined,
);
const authorizationRefreshError = ref<string>();
const authorizationError = computed(() =>
  authorizationRefreshError.value ??
  (pluginId.value === undefined ? undefined : authorization[pluginId.value]?.discoveryError),
);

async function refreshAuthorizationStatuses(): Promise<void> {
  authorizationRefreshError.value = undefined;
  if (pluginId.value === undefined) return;
  try {
    await refreshAuthorization(pluginId.value);
  } catch (error) {
    authorizationRefreshError.value = error instanceof Error ? error.message : String(error);
  }
}

watch([pluginId, () => props.row.installedPlugin?.version], () => {
  void refreshAuthorizationStatuses();
}, { immediate: true });
</script>

<template>
  <section class="plugin-details">
    <header class="plugin-details__header">
      <IconButton
        size="sm"
        :label="t('settings.plugins.back')"
        :tooltip="t('settings.plugins.back')"
        @click="emit('back')"
      >
        <Icon name="arrow-left" size="md" />
      </IconButton>
      <h3 class="plugin-details__title">{{ breadcrumbParent }} / {{ row.displayName }}</h3>
    </header>

    <div class="plugin-details__hero">
      <PluginIcon :src="row.iconUrl" size="lg" />
      <div class="plugin-details__identity">
        <div class="plugin-details__name-line">
          <h4 class="plugin-details__name">{{ row.displayName }}</h4>
          <Badge size="sm" variant="neutral" :class="{ 'plugin-details__badge--official': officialBadge }">
            {{ originLabel }}
          </Badge>
          <PluginMembershipBadge v-if="membershipPlugin" />
          <Badge
            v-if="row.installedPlugin?.managed"
            size="sm"
            variant="info"
            :title="t('settings.plugins.managedReadonly')"
          >
            {{ t('settings.plugins.managed') }}
          </Badge>
          <button
            v-if="showWebBridgeBadge"
            type="button"
            class="plugin-details__status-badge"
            @click="emit('openWebbridgeGuide')"
          >
            <Badge size="sm" variant="warning">
              {{ t('settings.plugins.webbridgeDisconnected') }}
            </Badge>
          </button>
          <Badge
            v-else-if="showCuWaitingBadge"
            size="sm"
            variant="warning"
            class="plugin-details__status-waiting"
          >
            <Spinner size="sm" />
            {{ t('settings.plugins.cuPermissionWaiting') }}
          </Badge>
          <button
            v-else-if="showCuPermissionBadge"
            type="button"
            class="plugin-details__status-badge"
            @click="emit('requestCuPermissions')"
          >
            <Badge size="sm" variant="warning">
              {{ t('settings.plugins.cuPermissionMissing') }}
            </Badge>
          </button>
        </div>
        <p v-if="platforms.length" class="plugin-details__meta">{{ originLabel }} · {{ platforms.join(' · ') }}</p>
        <p v-if="row.shortDescription" class="plugin-details__tagline">{{ row.shortDescription }}</p>
      </div>
      <PluginActions :row="row" @installed="emit('installed', $event)" />
    </div>

    <PluginStatus :row="row" />

    <div class="plugin-details__content">
      <section v-if="tryPrompts && examplePrompts.length" class="plugin-details__try" :aria-label="t('settings.plugins.tryPrompts')">
        <h4 class="plugin-details__section-title">{{ t('settings.plugins.tryPrompts') }}</h4>
        <button
          v-for="item in examplePrompts"
          :key="item.key"
          type="button"
          class="plugin-details__try-item"
          :disabled="!usable"
          @click="emit('tryPrompt', item.prompt)"
        >
          <PluginIcon :src="row.iconUrl" />
          <span class="plugin-details__try-text"><strong>{{ item.label }}</strong><span v-if="item.description">{{ item.description }}</span></span>
          <Icon name="arrow-right" size="sm" />
        </button>
        <p v-if="!usable" class="plugin-details__try-hint">{{ t('settings.plugins.tryPromptsNeedInstall') }}</p>
      </section>
      <section v-if="row.longDescription || keywords.length" class="plugin-details__section">
        <h4 class="plugin-details__section-title">{{ t('settings.plugins.introduction') }}</h4>
        <p v-if="row.longDescription" class="plugin-details__description">{{ row.longDescription }}</p>
        <ul v-if="keywords.length" class="plugin-details__keywords">
          <li v-for="keyword in keywords" :key="keyword">{{ keyword }}</li>
        </ul>
      </section>
      <PluginCapabilities
        :capabilities="capabilities"
        :loading="capabilitiesLoading"
        :error="capabilitiesError"
        :plugin-id="pluginId"
        :authorization="authorization"
        :authorization-error="authorizationError"
        @authorize="authorize"
        @cancel="cancel"
        @reset="reset"
        @retry="refreshAuthorizationStatuses"
        @retry-capabilities="loadCapabilities"
      />
      <section class="plugin-details__section">
        <h4 class="plugin-details__section-title">{{ t('settings.plugins.information') }}</h4>
        <dl class="plugin-details__info">
          <dt>{{ t('settings.plugins.source') }}</dt><dd>{{ originLabel }}</dd>
          <template v-if="platforms.length"><dt>{{ t('settings.plugins.platforms') }}</dt><dd>{{ platforms.join(' · ') }}</dd></template>
          <template v-if="row.catalogEntry?.homepage">
            <dt>{{ t('settings.plugins.homepage') }}</dt>
            <dd><Link :href="row.catalogEntry.homepage" external variant="muted" class="plugin-details__homepage">{{ row.catalogEntry.homepage }}<Icon name="external-link" size="sm" /></Link></dd>
          </template>
        </dl>
      </section>
    </div>
  </section>
</template>

<style scoped>
.plugin-details {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  -webkit-user-select: text;
  user-select: text;
}

.plugin-details__header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.plugin-details__title,
.plugin-details__name,
.plugin-details__description,
.plugin-details__section-title {
  margin: 0;
}

.plugin-details__title {
  color: var(--color-text-muted);
  font-size: var(--text-base);
  font-weight: var(--weight-regular);
}

.plugin-details__hero {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: var(--space-3);
}

.plugin-details__hero > :deep(.plugin-actions) {
  flex: none;
  padding: 0;
}

.plugin-details__identity {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}

.plugin-details__name-line {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.plugin-details__name {
  color: var(--color-text);
  font-size: var(--text-lg);
  font-weight: var(--weight-medium);
}

.plugin-details__badge--official {
  background: var(--color-text);
  color: var(--color-surface);
}

.plugin-details__status-badge {
  display: inline-flex;
  padding: 0;
  border: none;
  border-radius: var(--radius-full);
  background: transparent;
  cursor: pointer;
}

.plugin-details__status-badge:hover :deep(.ui-badge) {
  border-color: var(--color-warning);
}

.plugin-details__status-badge:focus-visible {
  outline: none;
  box-shadow: var(--p-focus-ring);
}

.plugin-details__status-waiting {
  gap: var(--space-1);
}

.plugin-details__tagline {
  max-width: 760px;
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  overflow-wrap: anywhere;
}

.plugin-details__content,
.plugin-details__section {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.plugin-details__section-title {
  color: var(--color-text);
  font-size: var(--text-base);
  font-weight: var(--weight-medium);
}

.plugin-details__description {
  color: var(--color-text);
  font-size: var(--text-sm);
  line-height: var(--leading-relaxed);
  white-space: pre-wrap;
}

.plugin-details__homepage {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: var(--space-1);
}

.plugin-details > :deep(.plugin-status) {
  padding: 0 0 var(--space-4);
}
.plugin-details__meta {
  margin: 2px 0 0;
  color: var(--color-text-faint);
  font-size: var(--text-xs);
}
.plugin-details__try {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 16px;
  border-radius: var(--radius-xl, 16px);
  background: linear-gradient(135deg, color-mix(in srgb, var(--color-accent) 10%, var(--color-well)), var(--color-well));
}
.plugin-details__try .plugin-details__section-title {
  margin-bottom: 4px;
}
.plugin-details__try-item {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  padding: 10px 12px;
  border: var(--p-hairline, 1px) solid var(--color-line);
  border-radius: var(--radius-lg, 12px);
  background: var(--color-surface-raised, var(--color-bg));
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.plugin-details__try-item:hover:not(:disabled) {
  border-color: var(--color-text-faint);
}
.plugin-details__try-item:disabled {
  cursor: default;
  opacity: 0.6;
}
.plugin-details__try-text {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}
.plugin-details__try-text strong {
  font-size: var(--text-sm);
  font-weight: 550;
}
.plugin-details__try-text span {
  overflow: hidden;
  color: var(--color-text-muted);
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.plugin-details__try-hint {
  margin: 0;
  color: var(--color-text-faint);
  font-size: var(--text-xs);
}
.plugin-details__keywords {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0 0;
  padding: 0;
  list-style: none;
}
.plugin-details__keywords li {
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--color-well);
  color: var(--color-text-muted);
  font-size: var(--text-xs);
}
.plugin-details__info {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 8px 24px;
  margin: 0;
  font-size: var(--text-sm);
}
.plugin-details__info dt {
  color: var(--color-text-muted);
}
.plugin-details__info dd {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
