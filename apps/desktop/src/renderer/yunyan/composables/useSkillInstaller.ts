import { ref } from 'vue';

export interface FoundSkill {
  dir: string;
  name: string;
  description: string;
  installed: boolean;
}

interface SkillBridge {
  getSkillsRoot: () => Promise<string>;
  inspectGithubSkills: (source: string) => Promise<{ inspectionId: string; repo: string; skills: FoundSkill[] }>;
  installGithubSkills: (inspectionId: string, dirs: string[]) => Promise<string[]>;
  removeSkill: (skillDir: string) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
}

export const SKILL_SOURCES = [
  { repo: 'anthropics/skills', label: 'Anthropic 官方技能' },
  { repo: 'vercel-labs/agent-skills', label: 'Vercel 技能合集' },
] as const;

export const SKILL_MARKET_URL = 'https://skills.sh';

function bridge(): SkillBridge | undefined {
  return (window as Window & { kimiDesktop?: SkillBridge }).kimiDesktop;
}

function message(reason: unknown): string {
  const text = reason instanceof Error ? reason.message : String(reason);
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

export function useSkillInstaller() {
  const available = bridge() !== undefined;
  const skillsRoot = ref('');
  const rootError = ref('');
  const inspecting = ref(false);
  const installing = ref(false);
  const error = ref('');
  const inspection = ref<{ inspectionId: string; repo: string; skills: FoundSkill[] }>();

  async function loadRoot(): Promise<void> {
    const api = bridge();
    if (!api) return;
    rootError.value = '';
    try {
      skillsRoot.value = await api.getSkillsRoot();
    } catch (reason) {
      rootError.value = `无法读取技能目录，已添加的技能暂时不能删除：${message(reason)}`;
    }
  }

  async function inspect(source: string): Promise<void> {
    const api = bridge();
    if (!api) return;
    inspecting.value = true;
    error.value = '';
    inspection.value = undefined;
    try {
      inspection.value = await api.inspectGithubSkills(source);
      if (!inspection.value.skills.length) error.value = `${inspection.value.repo} 中没有找到技能（缺少 SKILL.md）`;
    } catch (reason) {
      error.value = message(reason);
    } finally {
      inspecting.value = false;
    }
  }

  async function install(dirs: string[]): Promise<string[] | undefined> {
    const api = bridge();
    const current = inspection.value;
    if (!api || !current) return undefined;
    installing.value = true;
    error.value = '';
    try {
      const installed = await api.installGithubSkills(current.inspectionId, dirs);
      inspection.value = undefined;
      return installed;
    } catch (reason) {
      error.value = message(reason);
      return undefined;
    } finally {
      installing.value = false;
    }
  }

  async function remove(skillDir: string): Promise<void> {
    const api = bridge();
    if (!api) return;
    try { await api.removeSkill(skillDir); } catch (reason) {
      throw new Error(message(reason), { cause: reason });
    }
  }

  function openMarket(url: string): void {
    void bridge()?.openExternal(url);
  }

  function reset(): void {
    inspection.value = undefined;
    error.value = '';
  }

  return { available, skillsRoot, rootError, inspecting, installing, error, inspection, loadRoot, inspect, install, remove, openMarket, reset };
}
