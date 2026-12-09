import { computed, ref } from 'vue';
import { createKhaClient, readKhaConfig, type KhaAgent, type KhaEnvironment, type KhaPlugin, type KhaSkill } from '../../api/khaClient';

const agents = ref<KhaAgent[]>([]);
const plugins = ref<KhaPlugin[]>([]);
const skills = ref<KhaSkill[]>([]);
const environments = ref<KhaEnvironment[]>([]);
const loading = ref(false);
const error = ref('');
const resourceErrors = ref({ Agents: '', Plugins: '', Skills: '', Environments: '' });
const reachedServer = ref(false);
const connected = computed(() => reachedServer.value);
const financeAgents = computed(() => agents.value
  .filter((agent) => /金融|基金|港股|投行|价值|基本面|宏观|回测|PPT/i.test(`${agent.name} ${agent.description ?? ''}`))
  .toSorted((left, right) => Number(right.scope === 'official') - Number(left.scope === 'official')));
const financePlugins = computed(() => plugins.value.filter((plugin) => plugin.categories?.includes('finance')));
const productivityPlugins = computed(() => plugins.value.filter((plugin) => plugin.categories?.includes('productivity')));
let activeController: AbortController | undefined;
let pending: Promise<void> | undefined;
let configKey = '';
let loaded = false;

function resetCatalog(): void {
  activeController?.abort();
  activeController = undefined;
  pending = undefined;
  configKey = '';
  loaded = false;
  agents.value = [];
  plugins.value = [];
  skills.value = [];
  environments.value = [];
  loading.value = false;
  error.value = '';
  resourceErrors.value = { Agents: '', Plugins: '', Skills: '', Environments: '' };
  reachedServer.value = false;
}

function loadCatalog(force = false): Promise<void> {
  let config: ReturnType<typeof readKhaConfig>;
  try {
    config = readKhaConfig();
    createKhaClient(config);
    if (!config.apiKey) throw new Error('请先配置 KIMI_API_KEY');
  } catch (reason) {
    resetCatalog();
    error.value = reason instanceof Error ? reason.message : String(reason);
    resourceErrors.value = { Agents: error.value, Plugins: error.value, Skills: error.value, Environments: error.value };
    return Promise.resolve();
  }
  const nextKey = JSON.stringify([config.baseUrl, config.apiKey]);
  if (nextKey === configKey && !force) {
    if (pending) return pending;
    if (loaded) return Promise.resolve();
  }
  activeController?.abort();
  const controller = new AbortController();
  activeController = controller;
  if (nextKey !== configKey) {
    agents.value = [];
    plugins.value = [];
    skills.value = [];
    environments.value = [];
    reachedServer.value = false;
  }
  configKey = nextKey;
  loaded = false;
  loading.value = true;
  error.value = '';
  resourceErrors.value = { Agents: '', Plugins: '', Skills: '', Environments: '' };
  const client = createKhaClient({
    ...config, signal: controller.signal,
  });
  pending = (async () => {
    const failures: string[] = [];
    let successful = 0;
    async function load<T>(label: keyof typeof resourceErrors.value, request: Promise<T[]>, target: { value: T[] }) {
      try {
        const items = await request;
        if (controller.signal.aborted) return;
        target.value = items;
        successful += 1;
        reachedServer.value = true;
      } catch (reason) {
        if (controller.signal.aborted) return;
        target.value = [];
        resourceErrors.value[label] = `${label}：${reason instanceof Error ? reason.message : String(reason)}`;
        failures.push(resourceErrors.value[label]);
        error.value = failures.join('\n');
        throw reason;
      }
    }
    await Promise.allSettled([
      load('Agents', client.listAgents(), agents),
      load('Plugins', client.listPlugins(), plugins),
      load('Skills', client.listSkills(), skills),
      load('Environments', client.listEnvironments(), environments),
    ]);
    if (controller.signal.aborted) return;
    reachedServer.value = successful > 0;
    loaded = failures.length === 0;
    loading.value = false;
    activeController = undefined;
    pending = undefined;
  })();
  return pending;
}

export function useKhaCatalog() {
  return {
    agents, plugins, skills, environments, loading, error, resourceErrors, connected,
    financeAgents, financePlugins, productivityPlugins, loadCatalog,
  };
}

export { resetCatalog as resetCatalogForTest };
