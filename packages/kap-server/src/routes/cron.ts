import {
  getLiveSessionById,
  IAgentCronService,
  IAgentLifecycleService,
  MAIN_AGENT_ID,
  type Scope,
} from '@moonshot-ai/agent-core-v2';
import { ISessionRunGate } from '@moonshot-ai/agent-core-v2/session/sessionActivity/sessionRunGate';
import { z } from 'zod';
import { errEnvelope, okEnvelope } from '../envelope';
import { defineRoute, type GetRouteHost, type DeleteRouteHost } from '../middleware/defineRoute';
import { ErrorCode } from '../protocol/error-codes';
import { deleteCronTaskResponseSchema, listCronTasksResponseSchema } from '../protocol/rest-cron';
import { sendMappedError, sessionConflictErrors } from './sessionErrors';

export function registerCronRoutes(app: GetRouteHost & DeleteRouteHost, core: Scope): void {
  const list = defineRoute({
    method: 'GET',
    path: '/sessions/{session_id}/cron-tasks',
    params: z.object({ session_id: z.string().min(1) }),
    success: { data: listCronTasksResponseSchema },
    errors: { [ErrorCode.SESSION_NOT_FOUND]: {} },
    description: 'List main-agent cron tasks in a live session without resuming inactive sessions',
    tags: ['cron'],
    operationId: 'listCronTasks',
  }, (req, reply) => {
    const session = getLiveSessionById(core.accessor, req.params.session_id);
    if (session === undefined) {
      reply.send(errEnvelope(ErrorCode.SESSION_NOT_FOUND, 'Session is not active; open it before managing its cron tasks', req.id));
      return;
    }
    const cron = session.accessor.get(IAgentLifecycleService).handleOf(MAIN_AGENT_ID)?.accessor.get(IAgentCronService);
    reply.send(okEnvelope({
      scheduler_enabled: cron !== undefined && !cron.isDisabled(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      tasks: (cron?.list() ?? []).map((task) => {
        const next = cron!.isDisabled() ? null : cron!.getNextFireForTask(task.id);
        return {
          id: task.id,
          cron: task.cron,
          prompt: task.prompt,
          recurring: task.recurring !== false,
          created_at: new Date(task.createdAt).toISOString(),
          last_fired_at: task.lastFiredAt === undefined ? null : new Date(task.lastFiredAt).toISOString(),
          next_fire_at: next === null ? null : new Date(next).toISOString(),
          stale: cron!.isStale(task),
        };
      }),
    }, req.id));
  });
  app.get(list.path, list.options, list.handler as Parameters<GetRouteHost['get']>[2]);

  const remove = defineRoute({
    method: 'DELETE',
    path: '/sessions/{session_id}/cron-tasks/{task_id}',
    params: z.object({ session_id: z.string().min(1), task_id: z.string().min(1) }),
    success: { data: deleteCronTaskResponseSchema },
    errors: { [ErrorCode.SESSION_NOT_FOUND]: {}, [ErrorCode.PERSISTENCE_FAILURE]: {}, ...sessionConflictErrors },
    description: 'Cancel a main-agent cron task, waiting for durable deletion before returning',
    tags: ['cron'],
    operationId: 'deleteCronTask',
  }, async (req, reply) => {
    const session = getLiveSessionById(core.accessor, req.params.session_id);
    if (session === undefined) {
      reply.send(errEnvelope(ErrorCode.SESSION_NOT_FOUND, 'Session is not active; open it before managing its cron tasks', req.id));
      return;
    }
    try {
      const lease = session.accessor.get(ISessionRunGate).acquire();
      try {
        const cron = session.accessor.get(IAgentLifecycleService).handleOf(MAIN_AGENT_ID)?.accessor.get(IAgentCronService);
        const removed = await cron?.removeTasksAndWait([req.params.task_id]);
        const deleted = removed !== undefined && removed.length > 0;
        if (deleted) cron!.emitDeleted(req.params.task_id, MAIN_AGENT_ID);
        reply.send(okEnvelope({ deleted }, req.id));
      } finally {
        lease.release();
      }
    } catch (cause) {
      sendMappedError(reply, req, cause);
    }
  });
  app.delete(remove.path, remove.options, remove.handler as Parameters<DeleteRouteHost['delete']>[2]);
}
