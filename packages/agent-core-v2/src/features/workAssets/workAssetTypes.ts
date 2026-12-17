import { z } from 'zod';

export const assetObjectSchema = z.record(z.string(), z.json());
export const widgetSchema = z.object({
  id: z.string(), title: z.string(), source_session_id: z.string(), workspace_root: z.string(),
  html: z.string(), revision: z.number().int(), html_revision: z.number().int(),
  input: assetObjectSchema.optional(), data: assetObjectSchema.optional(),
  input_schema: assetObjectSchema.optional(), data_schema: assetObjectSchema.optional(),
  status: z.enum(['idle', 'running', 'error', 'cancelled']), error: z.string().optional(), run_id: z.string().optional(),
  storage: z.record(z.string(), z.string()), created_at: z.string(),
});
export const layoutSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('grid'), x: z.number().int().min(0).max(10), y: z.number().int().min(0).max(10000), w: z.number().int().min(2).max(12), h: z.number().int().min(2).max(33) }).refine(value => value.x + value.w <= 12, '组件超出 12 列看板边界'),
  z.object({ mode: z.literal('free'), x: z.number().min(0).max(100000), y: z.number().min(0).max(100000), w: z.number().min(240).max(4000), h: z.number().min(160).max(4000) }),
]);
export const placementSchema = z.object({
  id: z.string(), widget_id: z.string(), span: z.union([z.literal(1), z.literal(2)]), view_state: assetObjectSchema, layout: layoutSchema,
});
export const canvasSchema = z.object({ id: z.string(), title: z.string(), untitled: z.boolean().optional(), placements: z.array(placementSchema) });
export const bindingSchema = z.object({ id: z.string(), widget_id: z.string(), automation_id: z.string(), enabled: z.boolean(), default_input: assetObjectSchema.optional() });
export const workAssetsSchema = z.object({
  widgets: z.array(widgetSchema), canvases: z.array(canvasSchema), bindings: z.array(bindingSchema),
  sessions: z.array(z.object({ session_id: z.string(), canvas_id: z.string() })),
});
export type WorkWidget = z.infer<typeof widgetSchema>;
export type WorkCanvas = z.infer<typeof canvasSchema>;
export type WorkBinding = z.infer<typeof bindingSchema>;
export type WorkAssets = z.infer<typeof workAssetsSchema>;
export type AssetObject = z.infer<typeof assetObjectSchema>;

export const workAssetActionSchema = z.discriminatedUnion('operation', [
  z.object({ operation: z.literal('list') }),
  z.object({ operation: z.literal('ensure_canvas'), canvas_id: z.string().min(1), title: z.string().trim().min(1).max(120), untitled: z.boolean().optional() }),
  z.object({ operation: z.literal('attach_session'), canvas_id: z.string(), session_id: z.string() }),
  z.object({ operation: z.literal('create_widget'), title: z.string().trim().min(1).max(120), input_schema: assetObjectSchema.optional(), data_schema: assetObjectSchema.optional() }),
  z.object({ operation: z.literal('update_widget'), widget_id: z.string(), title: z.string().trim().min(1).max(120).optional(), input_schema: assetObjectSchema.optional(), data_schema: assetObjectSchema.optional() }),
  z.object({ operation: z.enum(['read_widget', 'validate_widget', 'show_widget']), widget_id: z.string() }),
  z.object({ operation: z.literal('place_widget'), canvas_id: z.string(), widget_id: z.string(), span: z.union([z.literal(1), z.literal(2)]).optional(), layout: layoutSchema.optional() }),
  z.object({ operation: z.literal('remove_placement'), canvas_id: z.string(), mount_id: z.string(),
    delete_unshared: z.object({ widget_id: z.string(), automation_id: z.string().nullable() }).optional() }),
  z.object({ operation: z.literal('update_placement'), canvas_id: z.string(), mount_id: z.string(), span: z.union([z.literal(1), z.literal(2)]).optional(), view_state: assetObjectSchema.optional(), layout: layoutSchema.optional() }),
  z.object({ operation: z.literal('tidy_canvas'), canvas_id: z.string() }),
  z.object({ operation: z.literal('rename_widget'), widget_id: z.string(), title: z.string().trim().min(1).max(120) }),
  z.object({ operation: z.literal('rename_canvas'), canvas_id: z.string(), title: z.string().trim().min(1).max(120) }),
  z.object({ operation: z.literal('remove_canvas'), canvas_id: z.string() }),
  z.object({ operation: z.literal('save_input'), widget_id: z.string(), input: assetObjectSchema }),
  z.object({ operation: z.literal('write_storage'), widget_id: z.string(), key: z.string().min(1).max(200), value: z.string().max(200000).nullable() }),
  z.object({ operation: z.literal('bind'), widget_id: z.string(), automation_id: z.string(), enabled: z.boolean(), default_input: assetObjectSchema.optional() }),
  z.object({ operation: z.literal('submit'), widget_id: z.string(), input: assetObjectSchema.optional() }),
]);
export type WorkAssetAction = z.infer<typeof workAssetActionSchema>;
