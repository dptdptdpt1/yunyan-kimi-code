import type { IconName } from '@moonshot-ai/app-ui/icons';
import type { YunyanNavTab } from '../composables/useWorkMode';

export const YUNYAN_BRAND = {
  appName: '云研 AI 投研工作台',
  shortName: '云研投研',
  englishName: 'Yunyan Research',
  tagline: '面向投研团队的桌面 Agent 工作台 · 本地闭环优先，按需接入云端 KHA',
  badge: '金融投研版',
} as const;

export interface FinanceScenarioTemplate {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly category: string;
  readonly icon: IconName;
  readonly badge: string;
  readonly prompt: string;
  readonly expectedArtifacts: readonly string[];
}

export const FINANCE_P0_SCENARIOS: readonly FinanceScenarioTemplate[] = [
  {
    id: 'earnings-report',
    title: '研究报告与财报分析',
    subtitle: '读懂长篇研报与财报，对比核心财务指标，把关键发现整理为可追溯的交互看板。',
    category: '深度研究',
    icon: 'file-text',
    badge: '证据可追溯',
    prompt: '请基于当前工作区中的研报、公告与财报开展研究报告与财报分析。先确认研究标的、报告期及可用材料；缺少材料时明确指出，不编造数据。完成长文档摘要和财报速读，对比核心财务指标并说明期间、单位和统计口径，区分事实、推断与待核实事项。生成交互式 HTML 投研看板，并为每项关键结论和指标附上来源文件、原文页码及段落证据。',
    expectedArtifacts: ['研究摘要', '财务指标对比', '交互式 HTML 看板'],
  },
  {
    id: 'financial-modeling',
    title: '财务建模与估值分析',
    subtitle: '从历史财务数据到盈利预测与 DCF 估值，交付可复核的 Excel 模型及三表勾稽结果。',
    category: '模型与估值',
    icon: 'histogram',
    badge: '自动勾稽',
    prompt: '请基于当前工作区的财务材料，使用 Python 和 openpyxl 构建盈利预测与 DCF 估值 Excel 工作簿。先确认公司、预测期间、历史数据和估值假设，明确缺失数据，不编造输入。分别组织历史数据、假设、利润表、资产负债表、现金流量表、DCF 估值和敏感性分析，保留可追溯来源与可复核公式。执行三表勾稽自动校验，输出校验项、结果与差异原因；无法计算或校验时如实说明，不将未验证结果标为通过。',
    expectedArtifacts: ['盈利预测 Excel', 'DCF 估值模型', '三表勾稽校验报告'],
  },
  {
    id: 'industry-graph',
    title: '产业链图谱问答',
    subtitle: '沿上下游供应链探索产业关系，梳理核心受益标的，并保留每条图路径的证据。',
    category: '产业洞察',
    icon: 'tree-view',
    badge: '只读查询',
    prompt: '请协助开展产业链图谱问答。先确认产业主题、目标公司和研究范围，仅使用已配置的只读 MCP 或图查询能力，梳理上下游供应链、关键环节与潜在核心受益标的。为每项关系和判断列出图路径、节点、边、证据出处及数据时间，区分已证实关系与推断。未接入服务、权限不足或查询无结果时明确报告，不模拟图谱数据，不执行写入或修改操作。',
    expectedArtifacts: ['产业链关系图', '受益标的清单', '图路径证据'],
  },
  {
    id: 'research-kb',
    title: '投研知识库问答',
    subtitle: '围绕本地研报与公告持续追问，让每个关键回答都能回到原文页码与段落。',
    category: '知识检索',
    icon: 'search',
    badge: '原文溯源',
    prompt: '请基于当前工作区的本地研报、公告及已配置的只读检索服务，开展投研知识库多轮问答。先确认研究问题和材料范围，结合后续追问保留上下文。每项关键回答都附上文件标题、日期、原文页码、段落位置及必要的原文摘录；无法取得页码时明确标记，不虚构引用。比较不同来源的口径与时效，对冲突证据和缺少依据的结论明确说明；仅检索和读取，不修改知识库。',
    expectedArtifacts: ['溯源问答', '原文页码与段落', '参考材料清单'],
  },
];

export const YUNYAN_NAV_TABS = [
  { id: 'work', label: '投研工作台', icon: 'folder' },
  { id: 'chat', label: 'Chat 模式', icon: 'side-chat' },
  { id: 'dashboard', label: '投研看板', icon: 'histogram' },
  { id: 'tasks', label: '任务中心', icon: 'check-list' },
] as const satisfies readonly { id: YunyanNavTab; label: string; icon: IconName }[];
