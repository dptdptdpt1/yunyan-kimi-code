import { z } from 'zod';
import { createDecorator } from '#/_base/di/instantiation';
import { IAgentScopeContext } from '#/agent/scopeContext/scopeContext';
import { mainAgentOnlyPreparation } from '#/agent/tools/mainAgentOnly';
import { acquireOrWhenReady, IAgentEnvironmentService } from '#/agent/environmentBinding/agentEnvironment';
import { EnvironmentWorkspaceView } from '#/environment/environmentWorkspaceView';
import { ISessionWorkspaceContext } from '#/session/workspaceContext/workspaceContext';
import type { ToolExecuteContext, ToolPrepareContext, ToolPreparation, ToolReturn } from '@moonshot-ai/core/tool/types';
import type { AgentToolContext, AgentToolFields, NativeAgentTool } from '#/agent/toolExecutor/toolExecutor';
import { failedToolReturn, okTextToolReturn, type AgentToolPrepared } from '#/agent/toolExecutor/toolPrepared';
import { toInputJsonSchema } from '#/tool/input-schema';
import { literalRulePattern } from '#/tool/rule-match';

const schema = z.object({
  files: z.array(z.object({ path: z.string().min(1), title: z.string().trim().min(1).max(200).optional() })).min(1).max(20),
  primary_path: z.string().min(1).optional(),
});
type Input = z.infer<typeof schema>;
export interface IPresentArtifactTool extends NativeAgentTool<Input> { readonly _serviceBrand: undefined }
export const IPresentArtifactTool = createDecorator<IPresentArtifactTool>('presentArtifactTool');

export class PresentArtifactTool implements IPresentArtifactTool {
  declare readonly _serviceBrand: undefined;
  readonly name = 'present_artifact';
  readonly description = 'Deliver completed user-facing files (Excel, Word, PDF, presentations, images, HTML or other documents). Call after writing and validating final files, and call again after updating a delivered file. Pass multiple files together; primary_path selects the initial preview, otherwise the last file is focused. Files must exist inside the current workspace or its additional directories. Do not present temporary scripts or intermediate files. The host persists the file cards in the conversation and opens the preview. Unsupported formats remain downloadable. For interactive board widgets use WorkAssets instead.';
  readonly parameters = toInputJsonSchema(schema);
  constructor(@IAgentEnvironmentService private readonly environment: IAgentEnvironmentService, @ISessionWorkspaceContext private readonly workspace: ISessionWorkspaceContext, @IAgentScopeContext private readonly agent: IAgentScopeContext) {}

  prepare({ args }: ToolPrepareContext<Input>): ToolPreparation<AgentToolPrepared> {
    const prepared = { description: 'Present completed artifacts', approvalRule: literalRulePattern(this.name, JSON.stringify(args)) };
    return mainAgentOnlyPreparation(this.agent, 'Only the main agent can deliver artifacts.', prepared) ?? { type: 'execute', prepared };
  }

  async execute(ctx: ToolExecuteContext<Input, AgentToolContext, AgentToolFields, AgentToolPrepared>): Promise<ToolReturn> {
    const { args } = ctx;
    const lease = await acquireOrWhenReady(this.environment, ['fs']);
    try {
      const view = new EnvironmentWorkspaceView(lease.environment, { workDir: this.workspace.workDir, additionalDirs: this.workspace.additionalDirs });
      const fs = lease.environment.fs!;
      const roots = await Promise.all(view.roots.map(root => fs.realpath(root)));
      const files = [];
      const seen = new Set<string>();
      for (const file of args.files) {
        const path = view.assertAllowed(view.resolve(file.path));
        const real = await fs.realpath(path);
        if (!roots.some(root => {
          const relative = view.path.relative(root, real);
          return relative === '' || (relative !== '..' && !relative.startsWith(`..${view.path.separator}`) && !view.path.isAbsolute(relative));
        })) throw new Error(`Artifact resolves outside the workspace: ${file.path}`);
        const stat = await fs.stat(real);
        if (!stat.isFile) throw new Error(`Artifact is not a regular file: ${file.path}`);
        if (seen.has(path)) continue;
        seen.add(path);
        const name = view.path.basename(path);
        const type = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '';
        files.push({ path, title: file.title ?? view.path.basename(path), type, size: stat.size, updated_at: stat.mtimeMs === undefined ? null : new Date(stat.mtimeMs).toISOString(), revision: `${stat.mtimeMs ?? ''}:${stat.size}` });
      }
      const primary = args.primary_path ? view.assertAllowed(view.resolve(args.primary_path)) : files.at(-1)!.path;
      if (!seen.has(primary)) throw new Error('primary_path must identify one of the delivered files');
      ctx.set({ spillExempt: true });
      return okTextToolReturn(ctx, JSON.stringify({ artifact_view: { version: 1, files, primary_path: primary } }));
    } catch (error) {
      return failedToolReturn(error instanceof Error ? error.message : String(error));
    } finally { lease.dispose(); }
  }
}
