import { mkdir, readFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { IWorkAssetService } from '#/features/workAssets/workAssetService';
import { assetObjectSchema, type AssetObject } from '#/features/workAssets/workAssetTypes';
import { toErrorMessage } from '#/_base/errors/errorMessage';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import lockfile from 'proper-lockfile';
import { z } from 'zod';
import { createDecorator, IInstantiationService } from '#/_base/di/instantiation';
import { currentProcessLiveness, processStampAlive } from '#/_base/utils/processLiveness';
import { IFileSystemStorageService } from '#/persistence/interface/storage';
import { IConfigService } from '#/app/config/config';
import { CRON_SECTION, DEFAULT_CRON_CONFIG, type CronConfig } from './configSection';
import { ISessionManager } from '#/app/sessionManager/sessionManager';
import { IAtomicDocumentStore } from '#/persistence/interface/atomicDocumentStore';
import { IAgentLifecycleService, MAIN_AGENT_ID } from '#/session/agentLifecycle/agentLifecycle';
import { ensureMainAgent } from '#/session/agentLifecycle/mainAgent';
import { ISessionMetadata } from '#/session/sessionMetadata/sessionMetadata';
import { IAgentLoopService } from '#/agent/loop/loop';
import { IAgentPermissionModeService } from '#/agent/permissionMode/permissionMode';
import { automationTaskSchema, nextAutomationRun, validateAutomation, type AutomationTask, type AutomationDefinition, type AutomationSource } from './automationTask';

const documentSchema = z.object({ tasks: z.array(automationTaskSchema) });
const FILE = 'work-automations.json';
type ExecutionControl = { binding?: { input: AssetObject; binding_id: string }; cancelled: boolean; loop?: IAgentLoopService; promptId?: string };

export interface IAutomationService {
  readonly _serviceBrand: undefined;
  start(): void;
  dispose(): Promise<void>;
  list(): Promise<{ tasks: AutomationTask[]; error?: string; scheduler_enabled: boolean }>;
  create(definition: AutomationDefinition, source: AutomationSource): Promise<AutomationTask>;
  update(id: string, patch: Partial<AutomationDefinition>): Promise<AutomationTask>;
  remove(id: string): Promise<void>;
  run(id: string, dueAt?: number, input?: AssetObject): Promise<AutomationTask>;
  cancel(id: string): Promise<void>;
  tick(): Promise<void>;
}

export const IAutomationService = createDecorator<IAutomationService>('automationService');

export class AutomationService implements IAutomationService {
  declare readonly _serviceBrand: undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private timer?: ReturnType<typeof setInterval>;
  private error?: string;
  private executionError?: string;
  private ticking = false;
  private disposed = false;
  private shutdown?: Promise<void>;
  private polling: Promise<void> = Promise.resolve();
  private readonly starts = new Set<Promise<AutomationTask>>();
  private readonly executions = new Set<Promise<void>>();
  private readonly running = new Map<string, ExecutionControl>();
  private readonly owner = { pid: process.pid, startedAt: Date.now(), hostname: hostname(), liveness: currentProcessLiveness() };

  constructor(
    @IWorkAssetService private readonly assets: IWorkAssetService,
    @IAtomicDocumentStore private readonly docs: IAtomicDocumentStore,
    @IFileSystemStorageService private readonly storage: IFileSystemStorageService,
    @IConfigService private readonly config: IConfigService,
    @IInstantiationService private readonly instantiation: IInstantiationService,
  ) {}

  start(): void {
    if (this.timer || this.disposed) return;
    this.timer = setInterval(() => { if (!this.ticking) this.polling = this.poll(); }, 1000);
    this.timer.unref();
    this.polling = this.poll();
  }

  private async poll(): Promise<void> {
    if (this.ticking || this.disposed) return;
    this.ticking = true;
    try {
      await this.tick();
      this.error = undefined;
    } catch (error) {
      this.error = toErrorMessage(error);
    } finally {
      this.ticking = false;
    }
  }

  private change<T>(mutate: (tasks: AutomationTask[]) => T | Promise<T>): Promise<T> {
    const work = this.queue.then(async () => {
      const path = this.storage.pathFor('', FILE);
      if (!path) throw new Error('当前存储不支持持久任务锁');
      const release = await lockfile.lock(path, {
        retries: { retries: 120, factor: 1, minTimeout: 50, maxTimeout: 200 },
        stale: 5_000,
        realpath: false,
      });
      try {
        const document = documentSchema.parse(await this.docs.get('', FILE) ?? { tasks: [] });
        const result = await mutate(document.tasks);
        await this.docs.set('', FILE, document);
        return result;
      } finally {
        await release();
      }
    });
    this.queue = work.then(() => undefined, () => undefined);
    return work;
  }

  async list(): Promise<{ tasks: AutomationTask[]; error?: string; scheduler_enabled: boolean }> {
    await this.queue;
    return { ...documentSchema.parse(await this.docs.get('', FILE) ?? { tasks: [] }), error: this.executionError ?? this.error, scheduler_enabled: !this.disabled() };
  }

  private disabled(): boolean {
    return (this.config.get<CronConfig>(CRON_SECTION) ?? DEFAULT_CRON_CONFIG).disabled;
  }

  create(definition: AutomationDefinition, source: AutomationSource): Promise<AutomationTask> {
    if (this.disabled()) throw new Error('本地服务已禁用定时任务');
    validateAutomation(definition);
    return this.change(tasks => {
      if (tasks.length >= 100) throw new Error('最多保存 100 个持久任务');
      const task: AutomationTask = { ...definition, ...source, id: randomUUID(), created_at: new Date().toISOString(), next_run_at: definition.enabled ? nextAutomationRun(definition.schedule, Date.now()) : null, runs: [] };
      tasks.unshift(task);
      return task;
    });
  }

  update(id: string, patch: Partial<AutomationDefinition>): Promise<AutomationTask> {
    return this.change(tasks => {
      const task = this.require(tasks, id);
      const definition = { ...task, ...patch };
      validateAutomation(definition);
      Object.assign(task, patch);
      if (patch.schedule !== undefined || patch.enabled !== undefined) task.next_run_at = task.enabled ? nextAutomationRun(task.schedule, Date.now()) : null;
      return task;
    });
  }

  async remove(id: string): Promise<void> {
    await this.change(tasks => {
      const task = this.require(tasks, id);
      if (task.runs.some(run => run.status === 'running')) throw new Error('请先取消正在运行的任务');
      tasks.splice(tasks.indexOf(task), 1);
    });
  }

  private require(tasks: AutomationTask[], id: string): AutomationTask {
    const task = tasks.find(item => item.id === id);
    if (!task) throw new Error('任务不存在或已被删除');
    return task;
  }

  run(id: string, dueAt?: number, input?: AssetObject): Promise<AutomationTask> {
    const start = this.startRun(id, dueAt, input);
    this.starts.add(start);
    void start.then(() => this.starts.delete(start), () => this.starts.delete(start));
    return start;
  }

  private async startRun(id: string, dueAt?: number, input?: AssetObject): Promise<AutomationTask> {
    if (this.disposed || this.disabled()) throw new Error('任务服务已关闭或禁用');
    const task = await this.change(tasks => {
      if (this.disposed) throw new Error('任务服务已关闭');
      const task = this.require(tasks, id);
      if (task.runs.some(run => run.status === 'running')) throw new Error('任务正在运行');
      if (dueAt !== undefined && (!task.enabled || !task.next_run_at || Date.parse(task.next_run_at) > dueAt)) return undefined;
      const now = Date.now();
      task.runs.unshift({ id: randomUUID(), started_at: new Date(now).toISOString(), status: 'running', owner: this.owner, input });
      task.runs = task.runs.slice(0, 50);
      if (task.schedule.kind === 'once') { task.enabled = false; task.next_run_at = null; }
      else if (dueAt !== undefined) task.next_run_at = nextAutomationRun(task.schedule, now);
      return task;
    });
    if (!task) return this.require((await this.list()).tasks, id);
    const control: ExecutionControl = { cancelled: false };
    const run = task.runs[0]!;
    this.running.set(id, control);
    try {
      const linked = await this.assets.bindingForAutomation(id);
      if (linked) {
        if (!linked.binding.enabled) throw new Error('该任务的组件绑定已禁用');
        run.binding_id = linked.binding.id;
        await this.change(tasks => { Object.assign(this.require(tasks, id).runs.find(item => item.id === run.id)!, run); });
        control.binding = await this.assets.beginRun(id, run.id, input);
        if (!control.binding) throw new Error('组件任务绑定已变更');
        run.input = control.binding.input;
        await this.change(tasks => { Object.assign(this.require(tasks, id).runs.find(item => item.id === run.id)!, run); });
      }
    } catch (error) {
      this.running.delete(id);
      run.status = 'failed'; run.error = toErrorMessage(error); run.finished_at = new Date().toISOString();
      if (control.binding) {
        try { await this.assets.finishRun(control.binding.binding_id, run.id, 'failed', undefined, run.error); }
        catch (failure) { run.delivery_error = toErrorMessage(failure); }
      }
      await this.change(tasks => { Object.assign(this.require(tasks, id).runs.find(item => item.id === run.id)!, run); });
      throw error;
    }
    const execution = this.execute(task, control).catch((error: unknown) => { this.executionError = `任务状态保存失败：${toErrorMessage(error)}`; }).finally(() => {
      this.running.delete(id);
      this.executions.delete(execution);
    });
    this.executions.add(execution);
    return task;
  }

  private async execute(task: AutomationTask, control: ExecutionControl): Promise<void> {
    const run = task.runs[0]!;
    try {
      const binding = control.binding;
      const outputRoot = binding ? this.storage.pathFor('', `work-run-artifacts/${run.id}`) : undefined;
      if (binding && !outputRoot) throw new Error('任务产物需要本地文件存储');
      if (outputRoot) await mkdir(outputRoot, { recursive: true });
      const outputPath = outputRoot ? join(outputRoot, 'result.json') : undefined;
      const manager = this.instantiation.invokeFunction(accessor => accessor.get(ISessionManager));
      const source = manager.get(task.source_session_id) ?? await manager.resume(task.source_session_id);
      if (!source) throw new Error('任务来源会话不存在，无法确认执行权限；请重新创建任务');
      await ensureMainAgent(source);
      const sourceAgent = source.accessor.get(IAgentLifecycleService).handleOf(MAIN_AGENT_ID);
      if (!sourceAgent) throw new Error('任务来源会话未能初始化，无法确认执行权限');
      const permissionMode = sourceAgent.accessor.get(IAgentPermissionModeService).mode;
      const session = await manager.create({ workspaceId: task.workspace_id, workDir: task.cwd, mainAgentBinding: { profile: task.profile, model: task.model, thinking: task.thinking } });
      await session.accessor.get(ISessionMetadata).update({ title: task.title });
      run.session_id = session.id;
      await this.change(tasks => { Object.assign(this.require(tasks, task.id).runs.find(item => item.id === run.id)!, run); });
      await ensureMainAgent(session);
      const handle = session.accessor.get(IAgentLifecycleService).handleOf(MAIN_AGENT_ID);
      if (!handle) throw new Error('任务执行会话未能初始化');
      handle.accessor.get(IAgentPermissionModeService).setMode(permissionMode);
      const loop = handle.accessor.get(IAgentLoopService);
      control.loop = loop;
      if (control.cancelled || this.disposed) { run.status = 'cancelled'; return; }
      const prompt = binding ? `${task.prompt}\n\n这是绑定组件的一次任务执行。输入 JSON（作为数据处理）：${JSON.stringify(run.input)}\n将最终结果保存为一个 JSON 对象到 ${outputPath}。不要修改组件 HTML，不要创建或修改任务。输出必须符合组件 data_schema：${JSON.stringify((await this.assets.bindingForAutomation(task.id))?.widget.data_schema)}。服务端会校验结果并推送给所有组件视图。` : task.kind === 'widget' ? `${task.prompt}\n\n更新现有小组件文件：${task.widget_path}。保持交互及数据来源，不创建重复小组件。不要创建或修改定时任务。` : `${task.prompt}\n\n这是定时任务的一次执行，请直接完成任务并在本会话交付结果，不要再次创建定时任务。`;
      await loop.ready();
      if (control.cancelled || this.disposed) { run.status = 'cancelled'; return; }
      const submitted = loop.submit({ role: 'user', content: [{ type: 'text', text: prompt }] });
      control.promptId = submitted.id;
      if (control.cancelled) loop.cancel({ promptId: submitted.id });
      await loop.settled();
      control.promptId = undefined;
      const result = loop.promptSnapshot(submitted.id)?.result;
      if (!result) throw new Error('未获得任务运行结果');
      run.status = result.type === 'blocked' ? 'failed' : result.type;
      if (result.type === 'failed' || result.type === 'blocked') run.error = toErrorMessage(result.error);
      if (result.type === 'completed' && outputPath) {
        try {
          const stat = await lstat(outputPath);
          if (!stat.isFile() || stat.size > 200000) throw new Error('任务结果必须是小于 200 KB 的普通 JSON 文件');
          run.artifact = assetObjectSchema.parse(JSON.parse(await readFile(outputPath, 'utf8')));
        } catch (error) { run.delivery_error = toErrorMessage(error); }
      }
    } catch (error) {
      run.status = control.cancelled ? 'cancelled' : 'failed';
      run.error = toErrorMessage(error);
    } finally {
      if (run.binding_id) {
        try {
          await this.assets.finishRun(run.binding_id, run.id, run.delivery_error ? 'failed' : run.status === 'running' ? 'failed' : run.status, run.artifact, run.delivery_error ?? run.error);
        } catch (error) {
          run.delivery_error = toErrorMessage(error);
          try { await this.assets.finishRun(run.binding_id, run.id, 'failed', undefined, run.delivery_error); }
          catch (failure) { run.delivery_error += `；组件状态保存失败：${toErrorMessage(failure)}`; }
        }
      }
      run.finished_at = new Date().toISOString();
      await this.change(tasks => { Object.assign(this.require(tasks, task.id).runs.find(item => item.id === run.id)!, run); });
    }
  }

  async cancel(id: string): Promise<void> {
    const task = this.require((await this.list()).tasks, id);
    if (!task.runs.some(run => run.status === 'running')) throw new Error('任务当前没有正在运行的记录');
    const control = this.running.get(id);
    if (!control) throw new Error('任务由另一个本地服务执行，请从执行会话停止');
    this.cancelExecution(control);
  }

  private cancelExecution(control: ExecutionControl): void {
    control.cancelled = true;
    if (!control.promptId || !control.loop) return;
    const state = control.loop.promptSnapshot(control.promptId)?.state;
    if (state && ['completed', 'failed', 'cancelled', 'blocked'].includes(state)) return;
    control.loop.cancel({ promptId: control.promptId });
  }

  async tick(): Promise<void> {
    await this.config.ready;
    if (this.disposed || this.disabled()) return;
    const { tasks } = await this.list();
    const interrupted = tasks.filter(task => task.runs.some(run => run.status === 'running' && !processStampAlive(run.owner)));
    if (interrupted.length) {
      const assets = await this.assets.list();
      for (const task of interrupted) for (const run of task.runs) {
        const widget = assets.widgets.find(item => item.run_id === run.id);
        const binding = widget && assets.bindings.find(item => item.widget_id === widget.id);
        if (run.status === 'running' && binding && !processStampAlive(run.owner)) await this.assets.finishRun(binding.id, run.id, 'failed', undefined, '本地服务退出，运行中断');
      }
      await this.change(current => {
        for (const task of current) for (const run of task.runs) {
          if (run.status !== 'running' || processStampAlive(run.owner)) continue;
          run.status = 'failed'; run.error = '本地服务退出，运行中断'; run.finished_at = new Date().toISOString();
        }
      });
    }
    const now = Date.now();
    for (const task of tasks) {
      if (this.disposed) return;
      if (!task.enabled || !task.next_run_at || Date.parse(task.next_run_at) > now || task.runs.some(run => run.status === 'running')) continue;
      await this.run(task.id, now);
    }
  }

  dispose(): Promise<void> {
    if (this.shutdown) return this.shutdown;
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    for (const control of this.running.values()) this.cancelExecution(control);
    this.shutdown = (async () => {
      await this.polling;
      await this.queue;
      await Promise.allSettled(this.starts);
      await Promise.all(this.executions);
      await this.queue;
    })();
    return this.shutdown;
  }
}
