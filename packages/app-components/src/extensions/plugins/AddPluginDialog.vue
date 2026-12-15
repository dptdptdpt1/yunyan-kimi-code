<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { Button, Checkbox, Dialog, Icon, Input } from '@moonshot-ai/app-ui';
import { CUSTOM_INSTALL_ROW_ID, usePlugins, type PluginViewModel } from '@moonshot-ai/app-client/composables';
import { pluginErrorMessage } from './pluginErrorMessage';

const props = defineProps<{
  open: boolean;
  pickDirectory?: () => Promise<string | undefined>;
}>();

const emit = defineEmits<{
  close: [];
  installed: [row: PluginViewModel | undefined];
}>();

const { t } = useI18n();
const { state, installSource, busyKey, installedRows } = usePlugins();

const source = ref('');
const trusted = ref(false);
const pickError = ref('');

watch(() => props.open, (open) => {
  if (!open) return;
  trusted.value = false;
  pickError.value = '';
});

async function pickDirectory(): Promise<void> {
  if (!props.pickDirectory) return;
  pickError.value = '';
  try {
    const picked = await props.pickDirectory();
    if (picked !== undefined) source.value = picked;
  } catch (reason) {
    pickError.value = t('settings.plugins.customPickFailed', { reason: reason instanceof Error ? reason.message : String(reason) });
  }
}
const busy = computed(() => state.busy[busyKey(CUSTOM_INSTALL_ROW_ID, 'install')] === true);
const error = computed(() => pluginErrorMessage(state.rowErrors[CUSTOM_INSTALL_ROW_ID], t));

async function submit(): Promise<void> {
  const value = source.value.trim();
  if (value === '' || busy.value || !trusted.value) return;
  const before = new Set(installedRows.value.map((row) => row.id));
  await installSource(value);
  if (state.rowErrors[CUSTOM_INSTALL_ROW_ID] === undefined) {
    source.value = '';
    emit('installed', installedRows.value.find((row) => !before.has(row.id)));
  }
}
</script>

<template>
  <Dialog
    v-if="open"
    :open="true"
    :title="t('settings.plugins.customInstall')"
    size="md"
    initial-focus="input"
    :close-on-overlay="!busy"
    :close-on-esc="!busy"
    :hide-close="busy"
    @close="emit('close')"
  >
    <form id="plugin-custom-install-form" class="pp-custom-form" @submit.prevent="submit">
      <div class="pp-custom-source">
        <Input
          v-model="source"
          :disabled="busy"
          :placeholder="t('settings.plugins.customInstallPlaceholder')"
          :aria-label="t('settings.plugins.customInstall')"
        />
        <Button v-if="props.pickDirectory" type="button" variant="secondary" :disabled="busy" @click="pickDirectory">
          {{ t('settings.plugins.customPickDirectory') }}
        </Button>
      </div>
      <p class="pp-custom-hint">{{ t('settings.plugins.customInstallHint') }}</p>
      <div class="pp-custom-warning" role="note">
        <Icon name="alert-triangle" size="sm" />
        <span>{{ t('settings.plugins.customInstallWarning') }}</span>
      </div>
      <Checkbox v-model="trusted" :disabled="busy" class="pp-custom-trust">{{ t('settings.plugins.customInstallTrust') }}</Checkbox>
      <p v-if="pickError" class="pp-error" role="alert">{{ pickError }}</p>
      <p v-if="error" class="pp-error" role="alert">{{ error }}</p>
    </form>
    <template #foot>
      <Button variant="secondary" :disabled="busy" @click="emit('close')">
        {{ t('common.cancel') }}
      </Button>
      <Button
        variant="primary"
        type="submit"
        form="plugin-custom-install-form"
        :loading="busy"
        :disabled="source.trim() === '' || !trusted"
      >
        {{ t('settings.plugins.install') }}
      </Button>
    </template>
  </Dialog>
</template>

<style scoped>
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
  border: var(--p-hairline) solid var(--color-warning-bd);
  background: var(--color-warning-soft);
  color: var(--color-text);
  font-size: 12px;
  line-height: 18px;
}
.pp-custom-warning :deep(svg) {
  flex: none;
  margin-top: 1px;
  color: var(--color-warning);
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
</style>
