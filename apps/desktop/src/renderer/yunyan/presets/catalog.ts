import onboarding from './onboarding.json';
import finance from './daily-finance.json';
import productivity from './productivity.json';
import cool from './cool-stuff.json';

export const presetCatalog = { onboarding, 'daily-finance': finance, productivity, 'cool-stuff': cool };
export type PresetBoardId = keyof typeof presetCatalog;
export interface PresetWidget {
  id: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
  html: string;
}
export const presetTargets: Record<string, PresetBoardId> = {
  example: 'daily-finance', efficiency: 'productivity', cool: 'cool-stuff',
};
