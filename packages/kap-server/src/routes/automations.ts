import type { Scope } from '@moonshot-ai/agent-core-v2';
import { IAutomationService } from '@moonshot-ai/agent-core-v2/features/cron/automationService';
import { automationDefinitionSchema, automationTaskSchema, automationRunSchema } from '@moonshot-ai/agent-core-v2/features/cron/automationTask';
import { z } from 'zod';
import { errEnvelope, okEnvelope } from '../envelope';
import { defineRoute, type GetRouteHost, type PostRouteHost } from '../middleware/defineRoute';
import { ErrorCode } from '../protocol/error-codes';

const publicTaskSchema = automationTaskSchema.extend({ runs: z.array(automationRunSchema.omit({ owner: true })) });

export function registerAutomationRoutes(app: GetRouteHost & PostRouteHost, core: Scope): void {
  const service = core.accessor.get(IAutomationService);
  service.start();
  const list = defineRoute({
    method: 'GET', path: '/automations',
    success: { data: z.object({ tasks: z.array(publicTaskSchema), error: z.string().optional(), scheduler_enabled: z.boolean() }) },
    errors: { [ErrorCode.VALIDATION_FAILED]: {} },
    description: 'List persistent local Work tasks and their execution records', tags: ['automations'], operationId: 'listAutomations',
  }, async (req, reply) => {
    try { reply.send(okEnvelope(await service.list(), req.id)); }
    catch (error) { reply.send(errEnvelope(ErrorCode.VALIDATION_FAILED, String(error), req.id)); }
  });
  app.get(list.path, list.options, list.handler as Parameters<GetRouteHost['get']>[2]);
  const action = defineRoute({
    method: 'POST', path: '/automations/{automation_id}',
    params: z.object({ automation_id: z.string().min(1) }),
    body: z.discriminatedUnion('action', [
      z.object({ action: z.literal('update'), patch: automationDefinitionSchema.partial() }),
      z.object({ action: z.enum(['run', 'cancel', 'delete']) }),
    ]),
    success: { data: z.object({ task: publicTaskSchema.optional() }) },
    errors: { [ErrorCode.VALIDATION_FAILED]: {} },
    description: 'Update, run, cancel or delete a persistent Work task', tags: ['automations'], operationId: 'actOnAutomation',
  }, async (req, reply) => {
    try {
      const id = req.params.automation_id;
      const body = req.body;
      if (body.action === 'update') reply.send(okEnvelope({ task: await service.update(id, body.patch) }, req.id));
      else if (body.action === 'run') reply.send(okEnvelope({ task: await service.run(id) }, req.id));
      else {
        if (body.action === 'delete') await service.remove(id);
        else await service.cancel(id);
        reply.send(okEnvelope({}, req.id));
      }
    } catch (error) { reply.send(errEnvelope(ErrorCode.VALIDATION_FAILED, error instanceof Error ? error.message : String(error), req.id)); }
  });
  app.post(action.path, action.options, action.handler as Parameters<PostRouteHost['post']>[2]);
}
