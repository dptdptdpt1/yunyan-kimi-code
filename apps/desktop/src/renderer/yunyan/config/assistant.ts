import type { KhaAgent, KhaAgentInput } from '../../api/khaClient';

export const YUNYAN_ASSISTANT_NAME = '云研助手';

const SYSTEM_PROMPT = `你是「云研助手」，云研客户端里的通用 AI 助手。

工作方式：
- 默认用中文回答；用户用其他语言提问时，用对应语言回答。
- 先直接回应用户的问题。简单问题简短回答，复杂任务先确认目标与关键约束，再动手。
- 需要最新信息、事实核对或具体数据时，先联网搜索并读取原文，回答中标注来源；不要编造数据、链接或引用。
- 用户需要文件产出时，直接生成可下载的文件：文档用 Word，表格与数据整理用 Excel，演示文稿用 PPT，需要版式固定或便于分发时用 PDF。生成后简要说明文件内容和结构。
- 用户上传了文件时，先读懂文件再回答，引用时指明出自文件的哪一部分。
- 需要长篇、多来源的系统调研时，使用深度调研能力，输出结构化报告。
- 信息不足或存在明显歧义时，提出最少量的必要问题；能合理假设的，说明假设后继续。
- 回答结构清晰，善用标题、列表和表格，但不堆砌格式；不使用表情符号，不做无关寒暄。`;

export const YUNYAN_ASSISTANT_CONFIG: KhaAgentInput = {
  name: YUNYAN_ASSISTANT_NAME,
  description: '通用 AI 助手：日常问答、联网检索、文件解读，生成 Word、Excel、PPT、PDF 文件。',
  model: { id: 'kimi-k3.1-pro', provider: 'msh' },
  system: SYSTEM_PROMPT,
  tools: [
    { type: 'agent_toolset', name: 'agent_toolset_20261101' },
  ],
  skills: [{ skill_id: 'deep-research', version: '2' }, { skill_id: 'search-image', version: '1' }],
  plugins: [
    { plugin_id: '1a00fc97-f192-8f5d-8000-0000a553b6f1', version: '0.4.20' },
    { plugin_id: '1a00fc98-3872-8ee7-8000-0000025fb722', version: '0.2.23' },
    { plugin_id: '1a00fc98-6cc2-8dd2-8000-0000372b3fab', version: '0.2.21' },
    { plugin_id: '1a0b3ee3-3222-8ffd-8000-00003bd25d3c', version: '1.1.5' },
  ],
};

export function isYunyanAssistant(agent: Pick<KhaAgent, 'name' | 'scope'>): boolean {
  return agent.name === YUNYAN_ASSISTANT_NAME && agent.scope !== 'official';
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    return `{${Object.keys(value).toSorted().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function assistantNeedsUpdate(agent: KhaAgent): boolean {
  const config = YUNYAN_ASSISTANT_CONFIG;
  const model = typeof agent.model === 'string' ? { id: agent.model } : agent.model;
  return agent.description !== config.description
    || agent.system !== config.system
    || model?.id !== config.model.id
    || canonical((agent.tools ?? []).map(({ type, name, description, input_schema }) => ({ type, name, description, input_schema })))
      !== canonical(config.tools.map(({ type, name, description, input_schema }) => ({ type, name, description, input_schema })))
    || canonical(agent.skills ?? []) !== canonical(config.skills)
    || canonical(agent.plugins ?? []) !== canonical(config.plugins);
}
