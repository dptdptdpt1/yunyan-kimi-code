import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdir, readFile, lstat } from 'node:fs/promises';
import lockfile from 'proper-lockfile';
import { compileToolArgsValidator, validateToolArgs } from '@moonshot-ai/core/tool/args';
import { createDecorator, IInstantiationService } from '#/_base/di/instantiation';
import { IAtomicDocumentStore } from '#/persistence/interface/atomicDocumentStore';
import { IFileSystemStorageService } from '#/persistence/interface/storage';
import { workAssetsSchema, canvasSchema, placementSchema, layoutSchema, assetObjectSchema, type WorkAssets, type WorkWidget, type WorkBinding, type AssetObject, type WorkAssetAction } from './workAssetTypes';

import { firstCanvasSpace, tidyCanvas } from './workCanvasLayout';

const EXTERNAL_RESOURCE = /<(?:script|iframe|frame|embed|object)\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\/|<link\b[^>]*\bhref\s*=\s*["']?(?:https?:)?\/\/|@import\s+(?:url\()?\s*["']?(?:https?:)?\/\//i;

const FILE = 'work-assets.json';
const storedAssetsSchema = workAssetsSchema.extend({ canvases: canvasSchema.extend({ placements: placementSchema.extend({ layout: layoutSchema.optional() }).array() }).array() });
function readAssets(raw: unknown): WorkAssets {
  const stored = storedAssetsSchema.parse(raw ?? { widgets: [], canvases: [], bindings: [], sessions: [] });
  return { ...stored, canvases: stored.canvases.map(canvas => {
    const occupied = canvas.placements.flatMap(item => item.layout ? [item.layout] : []);
    return { ...canvas, placements: canvas.placements.map(item => {
      if (item.layout) return { ...item, layout: item.layout };
      const layout = firstCanvasSpace(occupied, item.span * 6, 10);
      occupied.push(layout);
      return { ...item, layout };
    }) };
  }) };
}
export interface IWorkAssetService {
  readonly _serviceBrand: undefined;
  list(): Promise<WorkAssets>;
  act(action: WorkAssetAction, source?: { session_id: string; cwd: string }): Promise<unknown>;
  bindingForAutomation(id: string): Promise<{ binding: WorkBinding; widget: WorkWidget } | undefined>;
  submission(widgetId: string, input?: AssetObject): Promise<{ automation_id: string; input: AssetObject }>;
  beginRun(automationId: string, runId: string, input?: AssetObject): Promise<{ input: AssetObject; binding_id: string } | undefined>;
  finishRun(bindingId: string, runId: string, status: 'completed' | 'failed' | 'cancelled', data?: AssetObject, error?: string): Promise<void>;
}
export const IWorkAssetService = createDecorator<IWorkAssetService>('workAssetService');

export class WorkAssetService implements IWorkAssetService {
  declare readonly _serviceBrand: undefined;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(@IAtomicDocumentStore private readonly docs: IAtomicDocumentStore, @IFileSystemStorageService private readonly storage: IFileSystemStorageService, @IInstantiationService private readonly instantiation: IInstantiationService) {}

  async list(): Promise<WorkAssets> {
    await this.queue;
    return readAssets(await this.docs.get('', FILE));
  }

  private change<T>(mutate: (assets: WorkAssets) => T | Promise<T>): Promise<T> {
    const work = this.queue.then(async () => {
      const path = this.storage.pathFor('', FILE);
      if (!path) throw new Error('当前存储不支持本地组件资产');
      const release = await lockfile.lock(path, { retries: { retries: 120, factor: 1, minTimeout: 50, maxTimeout: 200 }, stale: 5000, realpath: false });
      try {
        const assets = readAssets(await this.docs.get('', FILE));
        const result = await mutate(assets);
        await this.docs.set('', FILE, workAssetsSchema.parse(assets));
        return result;
      } finally { await release(); }
    });
    this.queue = work.then(() => undefined, () => undefined);
    return work;
  }

  private widget(assets: WorkAssets, id: string): WorkWidget {
    const widget = assets.widgets.find(item => item.id === id);
    if (!widget) throw new Error('小组件不存在');
    return widget;
  }

  private validate(schema: AssetObject | undefined, input: AssetObject): void {
    if (JSON.stringify(input).length > 200000) throw new Error('组件数据超过保存上限');
    if (!schema) return;
    const failure = validateToolArgs(compileToolArgsValidator(schema), input);
    if (failure) throw new Error(`组件数据不符合声明：${failure}`);
  }

  async act(action: WorkAssetAction, source?: { session_id: string; cwd: string }): Promise<unknown> {
    if (action.operation === 'list') return this.list();
    if (action.operation === 'read_widget') return this.widget(await this.list(), action.widget_id);
    if (action.operation === 'submit') throw new Error('提交事件必须经过任务执行服务');
    return this.change(async assets => {
      if (action.operation === 'ensure_canvas') {
        const existing = assets.canvases.find(item => item.id === action.canvas_id);
        if (existing) return existing;
        if (assets.canvases.some(item => item.title === action.title)) throw new Error('看板名称已存在');
        const canvas = { id: action.canvas_id, title: action.title, untitled: action.untitled ?? false, placements: [] };
        assets.canvases.push(canvas);
        return canvas;
      }
      if (action.operation === 'attach_session') {
        if (!assets.canvases.some(item => item.id === action.canvas_id)) throw new Error('目标看板不存在');
        const context = assets.sessions.find(item => item.session_id === action.session_id);
        if (context) context.canvas_id = action.canvas_id;
        else assets.sessions.push({ session_id: action.session_id, canvas_id: action.canvas_id });
        return { canvas_id: action.canvas_id };
      }
      if (action.operation === 'create_widget') {
        if (!source) throw new Error('创建组件需要本地会话上下文');
        if (assets.widgets.length >= 500) throw new Error('最多保存 500 个组件');
        for (const schema of [action.input_schema, action.data_schema]) if (schema) {
          if (schema['type'] !== 'object') throw new Error('组件 Schema 根类型必须为 object');
          compileToolArgsValidator(schema);
        }
        const id = randomUUID();
        const workspaceRoot = this.storage.pathFor('', `work-widgets/${id}`);
        if (!workspaceRoot) throw new Error('组件需要本地文件存储');
        await mkdir(workspaceRoot, { recursive: true });
        const widget: WorkWidget = { id, title: action.title, source_session_id: source.session_id, workspace_root: workspaceRoot, html: '', revision: 1, html_revision: 0, status: 'idle', storage: {}, created_at: new Date().toISOString(), input_schema: action.input_schema, data_schema: action.data_schema };
        assets.widgets.push(widget);
        return widget;
      }
      if (action.operation === 'tidy_canvas' || action.operation === 'rename_canvas' || action.operation === 'remove_canvas' || action.operation === 'remove_placement' || action.operation === 'update_placement') {
        const canvas = assets.canvases.find(item => item.id === action.canvas_id);
        if (!canvas) throw new Error('看板不存在');
        if (action.operation === 'rename_canvas') {
          if (assets.canvases.some(item => item.id !== canvas.id && item.title === action.title)) throw new Error('看板名称已存在');
          canvas.title = action.title;
          canvas.untitled = false;
        }
        else if (action.operation === 'tidy_canvas') tidyCanvas(canvas.placements);
        else if (action.operation === 'remove_canvas') {
          assets.canvases = assets.canvases.filter(item => item.id !== canvas.id);
          assets.sessions = assets.sessions.filter(item => item.canvas_id !== canvas.id);
        } else {
          const placement = canvas.placements.find(item => item.id === action.mount_id);
          if (!placement) throw new Error('看板中的组件挂载不存在');
          if (action.operation === 'remove_placement') {
            canvas.placements = canvas.placements.filter(item => item.id !== placement.id);
            if (action.delete_unshared) {
              if (source) throw new Error('请从看板确认删除组件和关联任务');
              const widget = this.widget(assets, placement.widget_id);
              const binding = assets.bindings.find(item => item.widget_id === widget.id);
              if (widget.id !== action.delete_unshared.widget_id || (binding?.automation_id ?? null) !== action.delete_unshared.automation_id
                || assets.canvases.some(board => board.placements.some(item => item.widget_id === widget.id))) {
                throw new Error('组件挂载或关联任务已变化，请重新确认');
              }
              if (widget.status === 'running') throw new Error('请先取消正在运行的任务');
              if (binding) {
                const { IAutomationService } = await import('../cron/automationService');
                const automations = this.instantiation.invokeFunction(accessor => accessor.get(IAutomationService));
                if ((await automations.list()).tasks.some(task => task.id === binding.automation_id)) {
                  await automations.remove(binding.automation_id);
                }
                assets.bindings = assets.bindings.filter(item => item.id !== binding.id);
              }
              assets.widgets = assets.widgets.filter(item => item.id !== widget.id);
            }
          } else {
            if (action.span !== undefined) { placement.span = action.span; placement.layout = firstCanvasSpace(canvas.placements.filter(item => item.id !== placement.id).map(item => item.layout), action.span * 6, placement.layout.mode === 'grid' ? placement.layout.h : 10); }
            if (action.layout !== undefined) placement.layout = layoutSchema.parse(action.layout);
            if (action.view_state !== undefined) { this.validate(undefined, action.view_state); placement.view_state = action.view_state; }
          }
        }
        return canvas;
      }
      const widget = this.widget(assets, action.widget_id);
      if (action.operation === 'validate_widget') {
        const path = join(widget.workspace_root, 'index.html');
        const stat = await lstat(path);
        if (!stat.isFile() || stat.size > 10_485_760) throw new Error('组件必须是小于 10 MB 的普通 HTML 文件');
        const html = await readFile(path, 'utf8');
        if (!/<html[\s>]/i.test(html) || !/<\/html\s*>/i.test(html)) throw new Error('组件 HTML 不完整，保留上次有效版本');
        if (EXTERNAL_RESOURCE.test(html)) throw new Error('组件不能引用外部脚本、样式或网页（运行时禁止联网，会显示空白），请把需要的代码内联到 index.html 后重新校验');
        if (html !== widget.html) { widget.html = html; widget.html_revision += 1; widget.revision += 1; }
        return { widget_id: widget.id, html_revision: widget.html_revision, validated: true };
      }
      if (action.operation === 'show_widget') {
        if (!widget.html) throw new Error('请先写入 index.html 并 validate_widget');
        return { widget_view: { widget_id: widget.id, title: widget.title } };
      }
      if (action.operation === 'place_widget') {
        if (!widget.html) throw new Error('请先校验组件再放入看板');
        const canvas = assets.canvases.find(item => item.id === action.canvas_id);
        if (!canvas) throw new Error('目标看板不存在');
        const mounted = canvas.placements.find(item => item.widget_id === widget.id);
        if (mounted) return mounted;
        const placement = { id: randomUUID(), widget_id: widget.id, span: action.span ?? 2, view_state: {}, layout: action.layout ? layoutSchema.parse(action.layout) : firstCanvasSpace(canvas.placements.map(item => item.layout), action.span ? action.span * 6 : 6, 8) };
        canvas.placements.push(placement);
        if (canvas.untitled) {
          let title = widget.title;
          for (let suffix = 2; assets.canvases.some(item => item.id !== canvas.id && item.title === title); suffix += 1) title = `${widget.title.slice(0, 110)} ${suffix}`;
          canvas.title = title;
          canvas.untitled = false;
        }
        return placement;
      }
      if (action.operation === 'rename_widget') {
        widget.title = action.title;
      } else if (action.operation === 'update_widget') {
        if (widget.status === 'running') throw new Error('请等待组件任务结束后修改声明');
        for (const schema of [action.input_schema, action.data_schema]) if (schema) {
          if (schema['type'] !== 'object') throw new Error('组件 Schema 根类型必须为 object');
          compileToolArgsValidator(schema);
        }
        if (widget.input) this.validate(action.input_schema ?? widget.input_schema, widget.input);
        if (widget.data) this.validate(action.data_schema ?? widget.data_schema, widget.data);
        if (action.title !== undefined) widget.title = action.title;
        if (action.input_schema !== undefined) widget.input_schema = action.input_schema;
        if (action.data_schema !== undefined) widget.data_schema = action.data_schema;
      } else if (action.operation === 'save_input') {
        this.validate(widget.input_schema, action.input);
        widget.input = action.input;
      } else if (action.operation === 'write_storage') {
        if (['__proto__', 'constructor', 'prototype'].includes(action.key)) throw new Error('无效的存储键');
        if (action.value === null) delete widget.storage[action.key];
        else widget.storage[action.key] = action.value;
        if (JSON.stringify(widget.storage).length > 1000000) throw new Error('组件存储超过 1 MB 上限');
      } else if (action.operation === 'bind') {
        if (!widget.html || !widget.data_schema || !widget.input_schema) throw new Error('绑定前需校验 HTML 并声明 input_schema、data_schema');
        if (action.default_input) this.validate(widget.input_schema, action.default_input);
        if (assets.bindings.some(item => item.automation_id === action.automation_id && item.widget_id !== widget.id)) throw new Error('该任务已绑定其他组件');
        const binding = assets.bindings.find(item => item.widget_id === widget.id);
        if (widget.status === 'running') throw new Error('请等待正在运行的组件任务结束后修改绑定');
        if (binding) Object.assign(binding, { automation_id: action.automation_id, enabled: action.enabled, default_input: action.default_input });
        else assets.bindings.push({ id: randomUUID(), widget_id: widget.id, automation_id: action.automation_id, enabled: action.enabled, default_input: action.default_input });
        widget.revision += 1;
        return assets.bindings.find(item => item.widget_id === widget.id);
      }
      widget.revision += 1;
      return widget;
    });
  }

  async bindingForAutomation(id: string): Promise<{ binding: WorkBinding; widget: WorkWidget } | undefined> {
    const assets = await this.list();
    const binding = assets.bindings.find(item => item.automation_id === id);
    return binding ? { binding, widget: this.widget(assets, binding.widget_id) } : undefined;
  }

  async submission(widgetId: string, input?: AssetObject): Promise<{ automation_id: string; input: AssetObject }> {
    const assets = await this.list();
    const widget = this.widget(assets, widgetId);
    const binding = assets.bindings.find(item => item.widget_id === widgetId && item.enabled);
    if (!binding) throw new Error('组件没有启用的任务绑定');
    const resolved = input ?? widget.input ?? binding.default_input;
    if (!resolved) throw new Error('组件缺少任务输入');
    this.validate(widget.input_schema, resolved);
    return { automation_id: binding.automation_id, input: resolved };
  }

  beginRun(automationId: string, runId: string, input?: AssetObject): Promise<{ input: AssetObject; binding_id: string } | undefined> {
    return this.change(assets => {
      const binding = assets.bindings.find(item => item.automation_id === automationId);
      if (!binding) return undefined;
      if (!binding.enabled) throw new Error('该任务的组件绑定已禁用');
      const widget = this.widget(assets, binding.widget_id);
      const resolved = input ?? widget.input ?? binding.default_input;
      if (!resolved) throw new Error('组件缺少任务输入');
      this.validate(widget.input_schema, resolved);
      widget.status = 'running'; widget.error = undefined; widget.run_id = runId; widget.revision += 1;
      return { input: resolved, binding_id: binding.id };
    });
  }

  finishRun(bindingId: string, runId: string, status: 'completed' | 'failed' | 'cancelled', data?: AssetObject, error?: string): Promise<void> {
    return this.change(assets => {
      const binding = assets.bindings.find(item => item.id === bindingId);
      if (!binding) throw new Error('任务绑定已被移除');
      const widget = this.widget(assets, binding.widget_id);
      if (widget.run_id !== runId) throw new Error('组件运行标识不匹配');
      if (status === 'completed') {
        if (!data) throw new Error('任务没有返回组件数据');
        this.validate(widget.data_schema, assetObjectSchema.parse(data));
        widget.data = data;
      }
      widget.status = status === 'completed' ? 'idle' : status === 'failed' ? 'error' : 'cancelled';
      widget.error = error; widget.revision += 1;
    });
  }
}
