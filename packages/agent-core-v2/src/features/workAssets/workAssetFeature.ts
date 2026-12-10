import { Feature } from '#/features/feature';
import { registerFeature } from '#/features/featureRegistry';
import { ScopeActivation } from '#/_base/di/instantiation';
import { LifecycleScope } from '#/app/scopes';
import { IBootstrapService } from '#/app/bootstrap/bootstrap';
import { IWorkAssetService, WorkAssetService } from './workAssetService';
import { IWorkAssetTool, WorkAssetTool } from './workAssetTool';
import { IPresentArtifactTool, PresentArtifactTool } from './presentArtifactTool';

export class WorkAssetFeature extends Feature {
  static override readonly name = 'work-assets';
  constructor() {
    super();
    this.contributeService(LifecycleScope.App, IWorkAssetService, WorkAssetService, { activation: ScopeActivation.OnDemand });
    this.contributeTool(IPresentArtifactTool, PresentArtifactTool, { name: 'present_artifact', domain: 'work-assets', when: accessor => ['desktop', 'web'].includes(accessor.get(IBootstrapService).args.surface ?? '') });
    this.contributeTool(IWorkAssetTool, WorkAssetTool, { name: 'WorkAssets', domain: 'work-assets', when: accessor => ['desktop', 'web'].includes(accessor.get(IBootstrapService).args.surface ?? '') });
  }
}
registerFeature(WorkAssetFeature);
