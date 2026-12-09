import { Feature } from '#/features/feature';
import { registerFeature } from '#/features/featureRegistry';
import { AgentCronService, IAgentCronService } from '#/features/cron/cronService';
import { ICronCreateTool } from '#/features/cron/tools/cron-create/cron-create';
import { CronCreateTool } from '#/features/cron/tools/cron-create/cronCreateTool';
import { ICronDeleteTool } from '#/features/cron/tools/cron-delete/cron-delete';
import { CronDeleteTool } from '#/features/cron/tools/cron-delete/cronDeleteTool';
import { ICronListTool } from '#/features/cron/tools/cron-list/cron-list';
import { CronListTool } from '#/features/cron/tools/cron-list/cronListTool';
import { IBootstrapService } from '#/app/bootstrap/bootstrap';
import { ScopeActivation } from '#/_base/di/instantiation';
import { LifecycleScope } from '#/app/scopes';
import { IAutomationService, AutomationService } from './automationService';
import { IAutomationTool, AutomationTool } from './automationTool';

export class CronFeature extends Feature {
  static override readonly name = 'cron';

  constructor() {
    super();
    this.contributeService(LifecycleScope.App, IAutomationService, AutomationService, { activation: ScopeActivation.OnDemand });
    this.contributeTool(IAutomationTool, AutomationTool, { name: 'Automation', domain: 'cron', when: accessor => ['desktop', 'web'].includes(accessor.get(IBootstrapService).args.surface ?? '') });
    this.contributeAgentService(IAgentCronService, AgentCronService);
    this.contributeTool(ICronCreateTool, CronCreateTool, { name: 'CronCreate', domain: 'cron' });
    this.contributeTool(ICronListTool, CronListTool, { name: 'CronList', domain: 'cron' });
    this.contributeTool(ICronDeleteTool, CronDeleteTool, { name: 'CronDelete', domain: 'cron' });
  }
}

registerFeature(CronFeature);
