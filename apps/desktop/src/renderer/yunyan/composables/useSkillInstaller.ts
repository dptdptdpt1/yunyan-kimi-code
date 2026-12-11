import { computed, reactive, ref } from 'vue';

export interface FoundSkill {
  dir: string;
  name: string;
  description: string;
  installed: boolean;
  content: string;
  files: string[];
}

export interface SkillInspection {
  inspectionId: string;
  repo: string;
  via: 'jsdelivr' | 'github';
  skills: FoundSkill[];
}

export interface SkillSource {
  key: string;
  label: string;
  builtin: boolean;
}

export interface SkillCatalog {
  loading: boolean;
  error: string;
  inspection?: SkillInspection;
}

interface SkillBridge {
  getSkillsRoot: () => Promise<string>;
  inspectGithubSkills: (source: string) => Promise<SkillInspection>;
  installGithubSkills: (inspectionId: string, dirs: string[]) => Promise<string[]>;
  removeSkill: (skillDir: string) => Promise<void>;
  readSkillDocument: (path: string) => Promise<string>;
  openExternal: (url: string) => Promise<void>;
}

export const SKILL_SOURCES = [
  { repo: 'laolaoshiren/claude-code-skills-zh', label: '中文技能精选' },
  { repo: 'RKiding/Awesome-finance-skills', label: '金融技能 AlphaEar（中英）' },
  { repo: 'anthropics/skills', label: 'Anthropic 官方技能' },
  { repo: 'vercel-labs/agent-skills', label: 'Vercel 技能合集' },
] as const;

export const SKILL_MARKET_URL = 'https://skills.sh';
export const CUSTOM_SKILL_SOURCES_KEY = 'yunyan.skillSources';
export const TRUSTED_SKILL_SOURCES_KEY = 'yunyan.trustedSkillSources';

function bridge(): SkillBridge | undefined {
  return (window as Window & { kimiDesktop?: SkillBridge }).kimiDesktop;
}

function message(reason: unknown): string {
  const text = reason instanceof Error ? reason.message : String(reason);
  return text.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

function readList(key: string): string[] {
  const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) throw new Error(`本机保存的 ${key} 格式无效`);
  return value;
}

function writeList(key: string, values: string[]): void {
  localStorage.setItem(key, JSON.stringify(values));
}

function readStoredList(key: string, errors: string[]): string[] {
  try {
    return readList(key);
  } catch (reason) {
    errors.push(`读取本机保存的技能源设置失败：${message(reason)}`);
    return [];
  }
}

export function useSkillInstaller() {
  const available = bridge() !== undefined;
  const skillsRoot = ref('');
  const rootError = ref('');
  const storageErrors: string[] = [];
  const customSources = ref(readStoredList(CUSTOM_SKILL_SOURCES_KEY, storageErrors));
  const trustedSources = ref(readStoredList(TRUSTED_SKILL_SOURCES_KEY, storageErrors));
  const storageError = ref(storageErrors.join('；'));
  const catalogs = reactive<Record<string, SkillCatalog>>({});
  const installing = ref('');
  const sources = computed<SkillSource[]>(() => [
    ...SKILL_SOURCES.map((source) => ({ key: source.repo, label: source.label, builtin: true })),
    ...customSources.value.map((key) => ({ key, label: key, builtin: false })),
  ]);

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

  async function browse(key: string, force = false): Promise<SkillCatalog | undefined> {
    const api = bridge();
    if (!api) return undefined;
    const existing = catalogs[key];
    if (existing && (existing.loading || (existing.inspection && !force))) return existing;
    const catalog: SkillCatalog = reactive({ loading: true, error: '' });
    catalogs[key] = catalog;
    try {
      catalog.inspection = await api.inspectGithubSkills(key);
      if (!catalog.inspection.skills.length) catalog.error = `${catalog.inspection.repo} 中没有找到技能（缺少 SKILL.md）`;
    } catch (reason) {
      catalog.error = message(reason);
    } finally {
      catalog.loading = false;
    }
    return catalog;
  }

  async function addSource(input: string): Promise<string> {
    const key = input.trim().replace(/\/+$/, '');
    if (!key) throw new Error('请输入 GitHub 仓库');
    if (sources.value.some((source) => source.key.toLowerCase() === key.toLowerCase())) return key;
    const catalog = await browse(key, true);
    if (!catalog?.inspection) {
      const reason = catalog?.error ?? '无法读取这个仓库';
      Reflect.deleteProperty(catalogs, key);
      throw new Error(reason);
    }
    customSources.value = [...customSources.value, key];
    writeList(CUSTOM_SKILL_SOURCES_KEY, customSources.value);
    return key;
  }

  function removeSource(key: string): void {
    customSources.value = customSources.value.filter((item) => item !== key);
    writeList(CUSTOM_SKILL_SOURCES_KEY, customSources.value);
    Reflect.deleteProperty(catalogs, key);
  }

  function isTrusted(key: string): boolean {
    return trustedSources.value.includes(key);
  }

  function trust(key: string): void {
    if (isTrusted(key)) return;
    trustedSources.value = [...trustedSources.value, key];
    writeList(TRUSTED_SKILL_SOURCES_KEY, trustedSources.value);
  }

  async function installSkill(key: string, dir: string): Promise<string> {
    const api = bridge();
    const inspection = catalogs[key]?.inspection;
    if (!api || !inspection) throw new Error('技能列表已过期，请刷新这个技能源');
    installing.value = dir;
    try {
      const [name] = await api.installGithubSkills(inspection.inspectionId, [dir]);
      const skill = inspection.skills.find((item) => item.dir === dir);
      if (skill) skill.installed = true;
      return name ?? dir;
    } catch (reason) {
      throw new Error(message(reason), { cause: reason });
    } finally {
      installing.value = '';
    }
  }

  async function remove(skillDir: string): Promise<void> {
    const api = bridge();
    if (!api) return;
    try { await api.removeSkill(skillDir); } catch (reason) {
      throw new Error(message(reason), { cause: reason });
    }
  }

  async function readDocument(path: string): Promise<string> {
    const api = bridge();
    if (!api) throw new Error('当前环境无法读取本地技能文件');
    try {
      return await api.readSkillDocument(path);
    } catch (reason) {
      throw new Error(message(reason), { cause: reason });
    }
  }

  function openExternal(url: string): void {
    void bridge()?.openExternal(url);
  }

  return {
    available, skillsRoot, rootError, storageError, sources, catalogs, installing,
    loadRoot, browse, addSource, removeSource, isTrusted, trust, installSkill, remove, readDocument, openExternal,
  };
}
