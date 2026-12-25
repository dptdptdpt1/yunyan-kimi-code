import { z } from 'zod';
import { createDecorator } from '#/_base/di/instantiation';
import type { ToolExecuteContext, ToolPrepareContext, ToolPreparation, ToolReturn } from '@moonshot-ai/core/tool/types';
import type { AgentToolContext, AgentToolFields, NativeAgentTool } from '#/agent/toolExecutor/toolExecutor';
import { failedToolReturn, okTextToolReturn, type AgentToolPrepared } from '#/agent/toolExecutor/toolPrepared';
import { toInputJsonSchema } from '#/tool/input-schema';
import { literalRulePattern } from '#/tool/rule-match';
import { IAgentScopeContext } from '#/agent/scopeContext/scopeContext';
import { mainAgentOnlyPreparation, CRON_MAIN_AGENT_ONLY } from '#/agent/tools/mainAgentOnly';
import { IAgentLoopService } from '#/agent/loop/loop';
import { ISessionContext } from '#/session/sessionContext/sessionContext';
import { IAutomationService } from './automationService';
import { automationDefinitionSchema } from './automationTask';

const inputSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }),
  z.object({ operation: z.literal('create'), task: automationDefinitionSchema }),
  z.object({ operation: z.literal('update'), id: z.string(), patch: automationDefinitionSchema.partial() }),
  z.object({ operation: z.enum(['run', 'cancel', 'delete']), id: z.string() }),
]);
type Input = z.infer<typeof inputSchema>;
export interface IAutomationTool extends NativeAgentTool<Input> { readonly _serviceBrand: undefined }
export const IAutomationTool = createDecorator<IAutomationTool>('automationTool');

export class AutomationTool implements IAutomationTool {
  declare readonly _serviceBrand: undefined;
  readonly name = 'Automation';
  readonly description = 'Manage persistent Work tasks across conversations. Use for 对话类/小组件类 tasks in the task center and scheduled board updates. Conversation tasks deliver results in a fresh conversation each run. Widget tasks must include the existing widget_path and board_name. For WorkAssets widgets, bind the task to the widget; each run produces JSON data through the output path supplied in its run prompt, without editing HTML. Only existing unbound legacy widget tasks update widget_path HTML. Schedules support manual, once (ISO timestamp), interval (minutes), and cron (5 fields, current local timezone). Tasks persist after their creation conversation closes; the local service must remain running. Create only after the user specifies purpose, frequency and delivery type. Use list to read tasks before updating, cancelling or deleting by ID. Do not use session-only CronCreate for these persistent tasks. Each run inherits the current permission mode of its source conversation, including automatic execution when selected by the user. Existing permission rules and managed policy still apply. Keep the source conversation; deleting it prevents subsequent runs. Creating or editing a task does not run it; use run only when asked. Disabled tasks can still run manually. Do not invent file paths or data.';
  readonly parameters = toInputJsonSchema(inputSchema);

  constructor(
    @IAutomationService private readonly automations: IAutomationService,
    @ISessionContext private readonly session: ISessionContext,
    @IAgentScopeContext private readonly agent: IAgentScopeContext,
    @IAgentLoopService private readonly loop: IAgentLoopService,
  ) {}


  prepare({ args }: ToolPrepareContext<Input>): ToolPreparation<AgentToolPrepared> {
    const prepared = { description: `Work task: ${args.operation}`, approvalRule: literalRulePattern(this.name, JSON.stringify(args)) };
    return mainAgentOnlyPreparation(this.agent, CRON_MAIN_AGENT_ONLY, prepared) ?? { type: 'execute', prepared };
  }

  async execute(ctx: ToolExecuteContext<Input, AgentToolContext, AgentToolFields, AgentToolPrepared>): Promise<ToolReturn> {
    const { args } = ctx;
    try {
      let result: unknown;
      if (args.operation === 'list') result = await this.automations.list();
      else if (args.operation === 'create') {
        const binding = this.loop.bindingSnapshot();
        if (!binding.profileName) throw new Error('当前会话尚未绑定执行配置');
        result = await this.automations.create(args.task, { source_session_id: this.session.sessionId, workspace_id: this.session.workspaceId, cwd: this.session.cwd, model: binding.modelAlias, profile: binding.profileName, thinking: binding.thinkingLevel });
      } else if (args.operation === 'update') result = await this.automations.update(args.id, args.patch);
      else if (args.operation === 'run') result = await this.automations.run(args.id);
      else if (args.operation === 'cancel') { await this.automations.cancel(args.id); result = { cancelled: true }; }
      else { await this.automations.remove(args.id); result = { deleted: true }; }
      return okTextToolReturn(ctx, JSON.stringify(result));
    } catch (error) {
      return failedToolReturn(error instanceof Error ? error.message : String(error));
    }
  }
}
