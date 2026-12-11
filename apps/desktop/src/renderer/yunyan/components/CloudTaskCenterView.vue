<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue';
import { Button, Dialog, Icon, Input, Select, Textarea } from '@moonshot-ai/app-ui';
import { useConfirmDialog } from '@moonshot-ai/app-client/composables';
import { cronScheduleText } from '@moonshot-ai/app-core/lib';
import { useI18n } from 'vue-i18n';
import type { KhaTrigger, KhaTriggerInput, KhaTriggerRun } from '../../api/khaClient';
import { useKhaChat } from '../composables/useKhaChat';
import { useKhaCatalog } from '../composables/useKhaCatalog';
import { useKhaTasks } from '../composables/useKhaTasks';
import { useWorkMode } from '../composables/useWorkMode';

const emit = defineEmits<{ openSettings: [] }>();
const chat = useKhaChat();
const catalog = useKhaCatalog();
const { setNavTab } = useWorkMode();
const { confirm } = useConfirmDialog();
const { t } = useI18n();
const showArchived = ref(false);
const { tasks, runs, selectedId, loading, loadingRuns, busy, error, runsError, actionError, notice, refresh, inspect, save, setState, run } = useKhaTasks(
  () => ({ baseUrl: chat.baseUrl.value, apiKey: chat.apiKey.value }), () => chat.configRevision.value, () => showArchived.value,
);
const editorOpen = ref(false);
const advancedOpen = ref(false);
const editId = ref<string>();
const name = ref('');
const prompt = ref('');
const agentId = ref('');
const environmentId = ref('');
const expression = ref('0 8 * * *');
const timezone = ref('Asia/Shanghai');
const sessionMode = ref('new_session');
const formError = ref('');
const openingSession = ref(false);
let active = true;
onScopeDispose(() => { active = false; });
const visibleTasks = computed(() => tasks.value.filter((task) => showArchived.value || task.status !== 'archived'));
const agentOptions = computed(() => catalog.agents.value.map((agent) => ({ value: agent.id, label: agent.name })));
const environmentOptions = computed(() => catalog.environments.value.map((environment) => ({ value: environment.id, label: environment.name })));
const statusLabels = { active: '已启用', paused: '已暂停', archived: '已归档' };
const runLabels = { pending: '等待触发', running: '触发中', completed: '已触发', failed: '触发失败', skipped: '已跳过' };
const selectedTask = computed(() => tasks.value.find((task) => task.id === selectedId.value));
const locked = computed(() => busy.value || loading.value || openingSession.value);
const scheduleOptions = [
  { value: '0 8 * * *', label: '每天 08:00' },
  { value: '0 8 * * 1-5', label: '每个工作日 08:00' },
  { value: '0 8 * * 1', label: '每周一 08:00' },
  { value: 'custom', label: '自定义时间' },
];
const schedule = ref('0 8 * * *');

function scheduleLabel(policy: KhaTrigger['policy']): string {
  const timezone = policy.timezone === 'Asia/Shanghai' ? '北京时间' : policy.timezone;
  return `${cronScheduleText(t, policy.expression)} · ${timezone}`;
}

function timeLabel(value?: string): string {
  return value ? new Date(value).toLocaleString('zh-CN') : '—';
}

function openEditor(task?: KhaTrigger) {
  advancedOpen.value = false;
  formError.value = '';
  actionError.value = '';
  let text = '';
  if (task) {
    for (const event of task.initial_events ?? []) {
      if (event.type !== 'user.message' || !Array.isArray(event.data?.content)
        || event.data.content.some((block) => block.type !== 'text' || typeof block.text !== 'string')) {
        actionError.value = '此任务包含附件或其他消息类型，请通过原创建入口编辑，避免丢失任务内容。';
        return;
      }
    }
    if ((task.initial_events?.length ?? 0) > 1) {
      actionError.value = '此任务包含多条起始消息，请通过原创建入口编辑。';
      return;
    }
    text = (task.initial_events?.[0]?.data.content ?? []).map((block) => block.text).join('\n');
  }
  editId.value = task?.id;
  name.value = task?.name ?? '';
  prompt.value = text;
  agentId.value = task?.agent_id ?? chat.selectedAgentId.value;
  environmentId.value = task?.environment_id ?? chat.selectedEnvironmentId.value;
  expression.value = task?.policy.expression ?? '0 8 * * *';
  schedule.value = scheduleOptions.some((option) => option.value === expression.value) ? expression.value : 'custom';
  timezone.value = task?.policy.timezone ?? 'Asia/Shanghai';
  sessionMode.value = task?.session_mode ?? 'new_session';
  editorOpen.value = true;
}

async function submit() {
  if (locked.value) return;
  formError.value = '';
  if (!name.value.trim() || !prompt.value.trim()) { formError.value = '请填写任务名称和内容'; return; }
  if (!agentOptions.value.some((agent) => agent.value === agentId.value)
    || !environmentOptions.value.some((environment) => environment.value === environmentId.value)) {
    formError.value = '请选择当前账号可用的专家和执行环境';
    advancedOpen.value = true;
    return;
  }
  const input: KhaTriggerInput = {
    name: name.value.trim(), agent_id: agentId.value, environment_id: environmentId.value,
    initial_events: [{ type: 'user.message', data: { content: [{ type: 'text', text: prompt.value.trim() }] } }],
    session_mode: sessionMode.value as KhaTriggerInput['session_mode'],
    policy: { type: 'cron', expression: schedule.value === 'custom' ? expression.value.trim() : schedule.value, timezone: timezone.value.trim() },
  };
  if (await save(input, editId.value)) editorOpen.value = false;
}

async function changeState(task: KhaTrigger, action: 'pause' | 'unpause' | 'archive') {
  const revision = chat.configRevision.value;
  if (action === 'archive' && !await confirm({ title: '归档云端任务？', message: '归档后不再定时触发，已有执行记录保留；已开始的云端会话不会停止。', confirmLabel: '归档任务', cancelLabel: '取消', variant: 'danger' })) return;
  if (!active || revision !== chat.configRevision.value || locked.value) return;
  await setState(task, action);
}

async function runNow(task: KhaTrigger) {
  const revision = chat.configRevision.value;
  if (!await confirm({ title: '立即执行一次？', message: '将启动一次云端任务并产生正常用量，不改变原定时计划。', confirmLabel: '执行', cancelLabel: '取消' })) return;
  if (!active || revision !== chat.configRevision.value || locked.value) return;
  await run(task);
}

async function openSession(record: KhaTriggerRun) {
  if (!record.session_id || locked.value) return;
  if (chat.sending.value || chat.draft.value.trim()) {
    actionError.value = '当前对话正在执行或有未发送内容，请先处理后再打开任务结果。';
    return;
  }
  const revision = chat.configRevision.value;
  openingSession.value = true;
  actionError.value = '';
  await chat.refreshSessions();
  if (!active || revision !== chat.configRevision.value) return;
  if (chat.sessionsError.value || !chat.sessions.value.some((item) => item.id === record.session_id)) {
    actionError.value = chat.sessionsError.value || '找不到本次执行的云端会话';
    openingSession.value = false;
    return;
  }
  await chat.selectSession(record.session_id);
  if (!active || revision !== chat.configRevision.value) return;
  openingSession.value = false;
  if (chat.error.value) { actionError.value = chat.error.value; return; }
  setNavTab('chat');
}

watch(() => chat.configRevision.value, () => {
  editorOpen.value = false;
  editId.value = undefined;
  name.value = '';
  prompt.value = '';
  formError.value = '';
  openingSession.value = false;
  void catalog.loadCatalog();
}, { immediate: true, flush: 'sync' });
</script>

<template>
  <section class="cloud-task-center" aria-label="云端任务中心">
    <header class="heading"><div><h1>任务中心</h1><p>让 Kimi 按计划自动执行任务，并把结果定时送达</p></div><Button icon="plus" variant="primary" :disabled="locked || !chat.apiKey.value" @click="openEditor()">新建任务</Button></header>
    <div class="list-toolbar"><span>云端定时任务</span><div><Button variant="ghost" size="sm" :disabled="locked" @click="showArchived = !showArchived">{{ showArchived ? '隐藏已归档' : '查看已归档' }}</Button><Button variant="ghost" size="sm" icon="refresh" :disabled="locked" @click="refresh">刷新</Button></div></div>
    <p v-if="!chat.apiKey.value" class="notice">配置云端连接后即可管理任务。<Button variant="ghost" @click="emit('openSettings')">前往设置</Button></p>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="actionError && !editorOpen" class="error" role="alert">{{ actionError }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>
    <p v-if="loading" class="notice" role="status">正在读取云端任务…</p>
    <div v-else-if="!error && !visibleTasks.length" class="empty-state"><Icon name="calendar-schedule" size="lg" /><h2>暂无云端定时任务</h2><p>设置执行时间和任务内容，关闭应用后也会在云端运行。</p><Button variant="ghost" :disabled="!chat.apiKey.value" @click="openEditor()">创建第一个任务</Button></div>
    <ul v-else class="task-list">
      <li v-for="task in visibleTasks" :key="task.id" class="task-card">
        <div class="task-top"><h2>{{ task.name }}</h2><span class="status" :class="task.status">{{ statusLabels[task.status] }}</span></div>
        <p class="task-schedule"><Icon name="clock" size="sm" />{{ scheduleLabel(task.policy) }}</p>
        <p class="task-meta">{{ catalog.agents.value.find((agent) => agent.id === task.agent_id)?.name ?? (catalog.loading.value ? '正在加载专家…' : '专家已不可用') }} · {{ task.session_mode === 'new_session' ? '每次新建会话' : '复用同一会话' }}</p>
        <p v-if="task.upcoming_runs_at?.length" class="task-meta">下次预计 {{ timeLabel(task.upcoming_runs_at[0]) }}（本机时区）</p>
        <p v-if="task.paused_reason?.error" class="error">{{ task.paused_reason.error.message }}</p>
        <p v-if="task.origin_type" class="task-meta">由上游配置管理</p>
        <div class="task-actions">
          <Button size="sm" variant="secondary" :disabled="locked" @click="inspect(selectedId === task.id ? '' : task.id)">执行记录</Button>
          <template v-if="task.status !== 'archived'">
            <Button size="sm" variant="ghost" :disabled="locked" @click="runNow(task)">立即执行</Button>
            <template v-if="!task.origin_type"><Button size="sm" variant="ghost" :disabled="locked" @click="openEditor(task)">编辑</Button><Button size="sm" variant="ghost" :disabled="locked" @click="changeState(task, task.status === 'paused' ? 'unpause' : 'pause')">{{ task.status === 'paused' ? '恢复' : '暂停' }}</Button><Button size="sm" variant="ghost" :disabled="locked" @click="changeState(task, 'archive')">归档</Button></template>
          </template>
        </div>
        <section v-if="selectedId === task.id" class="run-history" aria-label="执行记录">
          <div class="run-heading"><h3>{{ selectedTask?.name }} · 执行记录</h3><Button size="xs" variant="ghost" :disabled="loadingRuns || locked" @click="inspect(task.id)">刷新记录</Button></div>
          <p v-if="loadingRuns" role="status">正在加载执行记录…</p><p v-else-if="runsError" class="error" role="alert">{{ runsError }}</p><p v-else-if="!runs.length">暂无执行记录</p>
          <ul v-else><li v-for="record in runs" :key="record.id"><div><span>{{ runLabels[record.status] }} · {{ timeLabel(record.created_at) }}</span><p v-if="record.error" class="error">{{ record.error.message }}</p></div><Button v-if="record.session_id" size="sm" variant="ghost" :disabled="locked" @click="openSession(record)">查看会话</Button></li></ul>
          <p class="task-meta">“已触发”表示任务已投递，实际执行进度和产物请查看会话。</p>
        </section>
      </li>
    </ul>
    <Dialog v-model:open="editorOpen" :title="editId ? '编辑云端任务' : '新建云端任务'" size="md" initial-focus="input" :close-on-esc="!busy" :close-on-overlay="!busy" :hide-close="busy">
      <form class="task-form" @submit.prevent="submit">
        <label>任务名称<Input v-model="name" aria-label="任务名称" :disabled="busy" /></label>
        <label>任务内容<Textarea v-model="prompt" aria-label="任务内容" :rows="3" :disabled="busy" placeholder="例如：汇总当天的重要行业新闻，附来源链接" /></label>
        <div class="form-row"><label>执行专家<Select v-model="agentId" :options="agentOptions" aria-label="执行专家" :disabled="busy" /></label><label>执行时间<Select v-model="schedule" :options="scheduleOptions" aria-label="执行时间" :disabled="busy" /></label></div>
        <small>按{{ timezone === 'Asia/Shanghai' ? '北京时间' : timezone }}执行</small>
        <label v-if="schedule === 'custom'">自定义计划<Input v-model="expression" aria-label="Cron 表达式" placeholder="分 时 日 月 星期，如 30 9 * * 1-5" :disabled="busy" /><small>五段 Cron，例如 30 9 * * 1-5 表示工作日 09:30。</small></label>
        <Button class="advanced-toggle" variant="ghost" :aria-expanded="advancedOpen" aria-controls="cloud-task-advanced" @click="advancedOpen = !advancedOpen">{{ advancedOpen ? '收起高级设置' : '高级设置' }}</Button>
        <div v-if="advancedOpen" id="cloud-task-advanced" class="form-row"><label>执行环境<Select v-model="environmentId" :options="environmentOptions" aria-label="执行环境" :disabled="busy" /></label><label>会话方式<Select v-model="sessionMode" :options="[{ value: 'new_session', label: '每次新建会话' }, { value: 'reuse_session', label: '复用同一会话' }]" aria-label="会话方式" :disabled="busy" /></label></div>
        <p class="task-meta">保存后按计划在云端执行并产生正常用量，无需保持本机在线。</p>
        <p v-if="catalog.error.value" class="error" role="alert">{{ catalog.error.value }}<Button size="sm" variant="ghost" :disabled="catalog.loading.value" @click="catalog.loadCatalog(true)">重新加载</Button></p>
        <p v-if="formError || actionError" class="error" role="alert">{{ formError || actionError }}</p>
        <div class="form-actions"><Button variant="secondary" :disabled="busy" @click="editorOpen = false">取消</Button><Button type="submit" variant="primary" :loading="busy" :disabled="locked || catalog.loading.value">{{ editId ? '保存修改' : '创建任务' }}</Button></div>
      </form>
    </Dialog>
  </section>
</template>

<style scoped>
.cloud-task-center { box-sizing: border-box; height: 100%; overflow: auto; padding: 100px max(32px, calc((100% - 788px) / 2)) 40px; background: light-dark(#fff, var(--color-surface)); color: var(--color-text); font-family: var(--font-ui); }
.heading, .list-toolbar, .task-top, .run-heading, .run-history li { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.heading { align-items: flex-start; margin-bottom: 32px; }
h1 { margin: 0; font-size: 20px; line-height: 28px; font-weight: 600; }
.heading p { margin: 8px 0 0; color: var(--color-text-muted); font-size: 14px; }
.list-toolbar { margin-bottom: 20px; font-size: 13px; color: var(--color-text-muted); }
.list-toolbar > div, .task-actions, .form-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.task-list, .run-history ul { list-style: none; margin: 0; padding: 0; }
.task-card { border: 1px solid var(--color-line); border-radius: 16px; padding: 20px; margin-bottom: 16px; }
h2, h3 { margin: 0; font-size: 14px; font-weight: 500; overflow-wrap: anywhere; }
.status { flex: none; border-radius: 20px; padding: 3px 9px; background: var(--color-well); font-size: 12px; color: var(--color-text-muted); }
.status.active { color: var(--color-accent); }
.task-schedule { display: flex; align-items: center; gap: 6px; font-size: 13px; margin: 12px 0 8px; }
.task-meta, small { font-size: 12px; color: var(--color-text-muted); line-height: 20px; overflow-wrap: anywhere; }
.task-actions { margin-top: 16px; }
.run-history { margin-top: 16px; border-top: 1px solid var(--color-line); padding-top: 12px; font-size: 12px; }
.run-heading { margin-bottom: 12px; }
.run-history li { padding: 8px 0; }
.error { color: var(--color-danger); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; }
.notice { color: var(--color-text-muted); font-size: 13px; }
.empty-state { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 80px 0; text-align: center; color: var(--color-text-faint); }
.empty-state p { margin: 0; font-size: 13px; }
.task-form { display: grid; gap: 16px; }
.task-form label { display: grid; gap: 8px; min-width: 0; font-size: 13px; }
.advanced-toggle { justify-self: start; }
.form-row { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
.form-actions { justify-content: flex-end; }
@media (max-width: 650px) { .cloud-task-center { padding: 32px 20px; } .heading { flex-wrap: wrap; } .form-row { grid-template-columns: 1fr; } }
</style>
