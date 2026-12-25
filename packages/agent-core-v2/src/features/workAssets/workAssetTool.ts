import { createDecorator } from '#/_base/di/instantiation';
import type { ToolExecuteContext, ToolPrepareContext, ToolPreparation, ToolReturn } from '@moonshot-ai/core/tool/types';
import type { AgentToolContext, AgentToolFields, NativeAgentTool } from '#/agent/toolExecutor/toolExecutor';
import { failedToolReturn, okTextToolReturn, type AgentToolPrepared } from '#/agent/toolExecutor/toolPrepared';
import { toInputJsonSchema } from '#/tool/input-schema';
import { literalRulePattern } from '#/tool/rule-match';
import { IAgentScopeContext } from '#/agent/scopeContext/scopeContext';
import { mainAgentOnlyPreparation, CRON_MAIN_AGENT_ONLY } from '#/agent/tools/mainAgentOnly';
import { ISessionContext } from '#/session/sessionContext/sessionContext';
import { IAutomationService } from '#/features/cron/automationService';
import { IWorkAssetService } from './workAssetService';
import { workAssetActionSchema, type WorkAssetAction } from './workAssetTypes';

export interface IWorkAssetTool extends NativeAgentTool<WorkAssetAction> { readonly _serviceBrand: undefined }
export const IWorkAssetTool = createDecorator<IWorkAssetTool>('workAssetTool');
export class WorkAssetTool implements IWorkAssetTool {
  declare readonly _serviceBrand: undefined;
  readonly name = 'WorkAssets';
  readonly description = `Manage local Work Widget/Canvas/Binding assets. Call list first to discover the current session's canvas and existing widget IDs. Static interactive widget: create_widget -> write workspace_root/index.html with file tools -> validate_widget -> place_widget on the requested canvas -> show_widget to display the actual interactive widget inline in conversation. Never paste widget HTML into conversation prose. Editing: read_widget -> read and edit the same index.html, preserving existing interactions and storage keys, -> validate_widget -> show_widget; never create a duplicate for an edit. Validate publishes a new HTML revision to all views while preserving input/data. Canvas placements have independent layout {mode: grid, x,y,w,h} (12 columns, 32px rows, 12px gaps; min 2x2, max 12x33) or {mode: free,x,y,w,h} in pixels. place_widget accepts layout; update_placement changes layout without replacing widget identity or input/data/storage. tidy_canvas packs placements into a grid while preserving their IDs and view_state. Canvas title, widget title and source conversation title are separate: use rename_canvas or rename_widget as requested, never create duplicates just to rename. A canvas explicitly marked untitled adopts the first mounted widget title; named canvases are preserved. In canvas mode reserve the top 40px for host drag and action overlays. Canvas frames resize without reloading; use responsive CSS and html[data-daimon-size-tier] (compact below 300px wide or 220px tall, expanded at 760x500, otherwise regular). HTML uses inline CSS/JS, responsive normal document flow, no external scripts/network and no fixed viewport height; validate_widget rejects external script, stylesheet, iframe and import URLs, so inline any chart code you need. Follow the host theme: the host sets html[data-theme] (light or dark) and color-scheme and exposes DaimonWidget.theme with onThemeChange, so style both themes and never hard-code a white page background. Write all visible text in Simplified Chinese (DaimonWidget.locale is zh-CN). For China market data color rises red and falls green, use thousands separators, 万/亿 units and fixed decimals for percentages. Show the data source and a visible 数据截至 YYYY-MM-DD HH:mm line; values written into static HTML never update, so when the user needs fresh data create an Automation and bind it instead of hard-coding numbers. The host injects window.DaimonWidget: widgetId,title,data.main,status,inputState.currentInput,saveInput(object),onInputStateChange(callback),onDataChange(callback),onStatusChange(callback),emit('submit', optionalObject),files.readText(key)/writeText(key,text). Subscriptions receive updated state; read currentInput inside input listeners. saveInput persists interaction state without executing a task. Timers save an end timestamp, not per-second state. Use onInputStateChange to synchronize all views. window.DaimonCanvas exists only on a board and offers viewState,setViewState(object),onViewStateChange(callback) for placement-local display state. Do not replace these host objects. For task widgets, declare JSON object input_schema and data_schema in create_widget (or update_widget for an existing static widget); create an Automation kind=widget with widget_path=<workspace_root>/index.html; bind it using bind (enabled=true enables the connection, task scheduling remains controlled separately). emit('submit',payload) triggers that Automation; precedence payload > saved input > binding default_input. The task writes JSON to the output path supplied in its run prompt; the host validates it against data_schema and broadcasts data.main and status. Do not overwrite HTML to deliver task data. Do not create or enable schedules unless requested. Failed/cancelled runs retain previous data. Source files and assets remain local; do not search external services for board IDs.`;
  readonly parameters = toInputJsonSchema(workAssetActionSchema);
  constructor(@IWorkAssetService private readonly assets: IWorkAssetService, @IAutomationService private readonly automations: IAutomationService, @ISessionContext private readonly session: ISessionContext, @IAgentScopeContext private readonly agent: IAgentScopeContext) {}

  prepare({ args }: ToolPrepareContext<WorkAssetAction>): ToolPreparation<AgentToolPrepared> {
    const prepared = { description: `Work assets: ${args.operation}`, approvalRule: literalRulePattern(this.name, JSON.stringify(args)) };
    return mainAgentOnlyPreparation(this.agent, CRON_MAIN_AGENT_ONLY, prepared) ?? { type: 'execute', prepared };
  }

  async execute(ctx: ToolExecuteContext<WorkAssetAction, AgentToolContext, AgentToolFields, AgentToolPrepared>): Promise<ToolReturn> {
    const { args } = ctx;
    try {
      let result: unknown;
      if (args.operation === 'bind') {
        const task = (await this.automations.list()).tasks.find(item => item.id === args.automation_id);
        if (!task || task.kind !== 'widget') throw new Error('请选择存在的小组件任务');
        if (task.runs.some(run => run.status === 'running')) throw new Error('请等待任务结束后绑定');
        result = await this.assets.act(args);
      } else if (args.operation === 'submit') {
        const submission = await this.assets.submission(args.widget_id, args.input);
        result = await this.automations.run(submission.automation_id, undefined, submission.input);
      } else if (args.operation === 'list') {
        const assets = await this.assets.list();
        result = { ...assets, widgets: assets.widgets.map(({ html: _html, storage: _storage, ...widget }) => widget), current_canvas_id: assets.sessions.find(item => item.session_id === this.session.sessionId)?.canvas_id };
      } else result = await this.assets.act(args, { session_id: this.session.sessionId, cwd: this.session.cwd });
      if (args.operation === 'place_widget') await this.assets.act({ operation: 'attach_session', session_id: this.session.sessionId, canvas_id: args.canvas_id });
      if (args.operation === 'place_widget' || args.operation === 'show_widget' || args.operation === 'validate_widget') {
        const assets = await this.assets.list();
        const preferred = args.operation === 'place_widget' ? args.canvas_id : assets.sessions.find(item => item.session_id === this.session.sessionId)?.canvas_id;
        const canvas = assets.canvases.find(item => item.id === preferred && item.placements.some(placement => placement.widget_id === args.widget_id));
        if (canvas) result = { ...(result as object), canvas_view: { canvas_id: canvas.id, title: canvas.title, widget_id: args.widget_id } };
      }
      return okTextToolReturn(ctx, JSON.stringify(result));
    } catch (error) { return failedToolReturn(error instanceof Error ? error.message : String(error)); }
  }
}
