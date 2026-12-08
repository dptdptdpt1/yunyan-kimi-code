import { z } from 'zod';

export const listCronTasksResponseSchema = z.object({
  scheduler_enabled: z.boolean(),
  timezone: z.string(),
  tasks: z.array(z.object({
    id: z.string(),
    cron: z.string(),
    prompt: z.string(),
    recurring: z.boolean(),
    created_at: z.iso.datetime(),
    last_fired_at: z.iso.datetime().nullable(),
    next_fire_at: z.iso.datetime().nullable(),
    stale: z.boolean(),
  })),
});

export const deleteCronTaskResponseSchema = z.object({ deleted: z.boolean() });
