import type { Scope } from '@moonshot-ai/agent-core-v2';
import { IWorkAssetService } from '@moonshot-ai/agent-core-v2/features/workAssets/workAssetService';
import { IAutomationService } from '@moonshot-ai/agent-core-v2/features/cron/automationService';
import { workAssetActionSchema, workAssetsSchema } from '@moonshot-ai/agent-core-v2/features/workAssets/workAssetTypes';
import { z } from 'zod';
import { errEnvelope, okEnvelope } from '../envelope';
import { defineRoute, type GetRouteHost, type PostRouteHost } from '../middleware/defineRoute';
import { ErrorCode } from '../protocol/error-codes';

export function registerWorkAssetRoutes(app: GetRouteHost & PostRouteHost, core: Scope): void {
  const service = core.accessor.get(IWorkAssetService);
  const list = defineRoute({
    method: 'GET', path: '/work-assets', hide: true,
    success: { data: workAssetsSchema }, errors: { [ErrorCode.VALIDATION_FAILED]: {} },
    description: 'Read local Work widget and canvas assets for the first-party renderer', tags: ['work-assets'], operationId: 'listWorkAssets',
  }, async (req, reply) => {
    try { reply.send(okEnvelope(await service.list(), req.id)); }
    catch (error) { reply.send(errEnvelope(ErrorCode.VALIDATION_FAILED, error instanceof Error ? error.message : String(error), req.id)); }
  });
  app.get(list.path, list.options, list.handler as Parameters<GetRouteHost['get']>[2]);
  const action = defineRoute({
    method: 'POST', path: '/work-assets', hide: true, body: workAssetActionSchema,
    success: { data: z.object({ result: z.unknown() }) }, errors: { [ErrorCode.VALIDATION_FAILED]: {} },
    description: 'Apply first-party widget input and canvas actions', tags: ['work-assets'], operationId: 'actOnWorkAssets',
  }, async (req, reply) => {
    try {
      const body = req.body;
      if (['create_widget', 'update_widget', 'bind'].includes(body.operation)) throw new Error('请通过会话工具创建组件和任务绑定');
      let result: unknown;
      if (body.operation === 'submit') {
        const submission = await service.submission(body.widget_id, body.input);
        const task = await core.accessor.get(IAutomationService).run(submission.automation_id, undefined, submission.input);
        result = { automation_id: task.id, run_id: task.runs[0]?.id };
      } else result = await service.act(body);
      reply.send(okEnvelope({ result }, req.id));
    } catch (error) { reply.send(errEnvelope(ErrorCode.VALIDATION_FAILED, error instanceof Error ? error.message : String(error), req.id)); }
  });
  app.post(action.path, action.options, action.handler as Parameters<PostRouteHost['post']>[2]);
}
