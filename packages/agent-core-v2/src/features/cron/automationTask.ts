import { z } from 'zod';
import { computeNextCronRun, parseCronExpression } from './internal/cron-expr';

export const automationScheduleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('manual') }),
  z.object({ kind: z.literal('once'), at: z.iso.datetime() }),
  z.object({ kind: z.literal('interval'), minutes: z.number().int().min(1).max(525600) }),
  z.object({ kind: z.literal('cron'), expression: z.string().min(1), timezone: z.string().min(1) }),
]);

export const automationDefinitionSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(4000),
  prompt: z.string().trim().min(1).max(16384),
  kind: z.enum(['conversation', 'widget']),
  enabled: z.boolean(),
  schedule: automationScheduleSchema,
  widget_path: z.string().min(1).optional(),
  board_name: z.string().min(1).optional(),
});

export const automationRunSchema = z.object({
  id: z.string(),
  started_at: z.iso.datetime(),
  finished_at: z.iso.datetime().optional(),
  status: z.enum(['running', 'completed', 'failed', 'cancelled']),
  session_id: z.string().optional(),
  error: z.string().optional(),
  input: z.record(z.string(), z.json()).optional(),
  artifact: z.record(z.string(), z.json()).optional(),
  binding_id: z.string().optional(),
  delivery_error: z.string().optional(),
  owner: z.object({ pid: z.number().int(), startedAt: z.number(), hostname: z.string(), liveness: z.string().optional() }),
});

export const automationTaskSchema = automationDefinitionSchema.extend({
  id: z.string(),
  source_session_id: z.string(),
  workspace_id: z.string(),
  cwd: z.string(),
  model: z.string().optional(),
  profile: z.string(),
  thinking: z.string().optional(),
  created_at: z.iso.datetime(),
  next_run_at: z.iso.datetime().nullable(),
  runs: z.array(automationRunSchema),
});

export type AutomationTask = z.infer<typeof automationTaskSchema>;
export type AutomationDefinition = z.infer<typeof automationDefinitionSchema>;
export type AutomationRun = z.infer<typeof automationRunSchema>;
export type AutomationSource = Pick<AutomationTask, 'source_session_id' | 'workspace_id' | 'cwd' | 'model' | 'profile' | 'thinking'>;

export function nextAutomationRun(schedule: AutomationDefinition['schedule'], from: number): string | null {
  if (schedule.kind === 'manual') return null;
  if (schedule.kind === 'once') return schedule.at;
  if (schedule.kind === 'interval') return new Date(from + schedule.minutes * 60_000).toISOString();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (schedule.timezone !== timezone) throw new Error(`定时任务目前使用本机时区 ${timezone}，收到的时区为 ${schedule.timezone}`);
  const next = computeNextCronRun(parseCronExpression(schedule.expression), from);
  if (next === null) throw new Error('定时表达式没有可用的下次执行时间');
  return new Date(next).toISOString();
}

export function validateAutomation(definition: AutomationDefinition): void {
  if (definition.kind === 'widget' && !definition.widget_path) throw new Error('小组件任务必须绑定 HTML 文件');
  if (definition.kind === 'conversation' && definition.widget_path) throw new Error('对话任务不能绑定小组件');
  if (definition.enabled && definition.schedule.kind === 'once' && Date.parse(definition.schedule.at) <= Date.now()) throw new Error('单次任务时间必须在未来');
  nextAutomationRun(definition.schedule, Date.now());
}
