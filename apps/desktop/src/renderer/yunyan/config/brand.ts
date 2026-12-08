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
    subtitle: '速读财报、对比指标，关键结论可溯源',
    category: '深度研究',
    icon: 'file-text',
    badge: '证据可追溯',
    prompt: '请基于当前工作区中的研报、公告与财报开展研究报告与财报分析。先确认研究标的、报告期及可用材料；缺少材料时明确指出，不编造数据。完成长文档摘要和财报速读，对比核心财务指标并说明期间、单位和统计口径，区分事实、推断与待核实事项。生成交互式 HTML 投研看板，并为每项关键结论和指标附上来源文件、原文页码及段落证据。',
    expectedArtifacts: ['研究摘要', '财务指标对比', '交互式 HTML 看板'],
  },
  {
    id: 'financial-modeling',
    title: '财务建模与估值分析',
    subtitle: '盈利预测与 DCF 估值，三表自动勾稽',
    category: '模型与估值',
    icon: 'histogram',
    badge: '自动勾稽',
    prompt: '请基于当前工作区的财务材料，使用 Python 和 openpyxl 构建盈利预测与 DCF 估值 Excel 工作簿。先确认公司、预测期间、历史数据和估值假设，明确缺失数据，不编造输入。分别组织历史数据、假设、利润表、资产负债表、现金流量表、DCF 估值和敏感性分析，保留可追溯来源与可复核公式。执行三表勾稽自动校验，输出校验项、结果与差异原因；无法计算或校验时如实说明，不将未验证结果标为通过。',
    expectedArtifacts: ['盈利预测 Excel', 'DCF 估值模型', '三表勾稽校验报告'],
  },
  {
    id: 'industry-graph',
    title: '产业链图谱问答',
    subtitle: '梳理上下游关系，发现核心受益标的',
    category: '产业洞察',
    icon: 'tree-view',
    badge: '只读查询',
    prompt: '请协助开展产业链图谱问答。先确认产业主题、目标公司和研究范围，仅使用已配置的只读 MCP 或图查询能力，梳理上下游供应链、关键环节与潜在核心受益标的。为每项关系和判断列出图路径、节点、边、证据出处及数据时间，区分已证实关系与推断。未接入服务、权限不足或查询无结果时明确报告，不模拟图谱数据，不执行写入或修改操作。',
    expectedArtifacts: ['产业链关系图', '受益标的清单', '图路径证据'],
  },
  {
    id: 'research-kb',
    title: '投研知识库问答',
    subtitle: '追问研报与公告，回答直达原文证据',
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
  { id: 'dashboard', label: '看板', icon: 'board' },
  { id: 'experts', label: '专家', icon: 'microscope' },
  { id: 'plugins', label: '插件', icon: 'plugin' },
  { id: 'skills', label: '技能', icon: 'skill' },
  { id: 'tasks', label: '任务中心', icon: 'alarm-check' },
] as const satisfies readonly { id: YunyanNavTab; label: string; icon: IconName }[];

export const YUNYAN_WORK_SIDEBAR_TABS = YUNYAN_NAV_TABS.filter(
  (tab) => tab.id === 'dashboard' || tab.id === 'plugins' || tab.id === 'tasks',
);

export const KHA_FEATURED_FINANCE_AGENTS = [
  {
    id: 'agent_01m34x68nge6d8t2kcmethdmtp',
    name: '金融深度研究助手',
    label: '深度研究',
    description: 'Word 深度研报 + 投研 PPT',
    icon: 'microscope',
  },
  {
    id: 'agent_01m34x5ygre7gbx8da8tws9yve',
    name: '金融投研建模助手',
    label: '投研建模',
    description: '可编辑 Excel 财务模型',
    icon: 'histogram',
  },
  {
    id: 'agent_01m1bdeqtgf8wscmw8vtsra3te',
    name: '金融投资分析助手',
    label: '投资分析',
    description: 'A/港/美股估值与组合风控',
    icon: 'target',
  },
  {
    id: 'agent_01m34x6haxed0ay43sbkwbsb6e',
    name: '金融晨报监控助手',
    label: '晨报监控',
    description: '持仓早报与财报点评',
    icon: 'clock',
  },
  {
    id: 'agent_01m34x73pgeq3bxy1x7a2hvhqc',
    name: '金融组合复盘助手',
    label: '组合复盘',
    description: '投资组合复盘与风险分析',
    icon: 'histogram',
  },
  {
    id: 'agent_01kzb7rbrbe4gtq3rpa86m97rp',
    name: 'PPT 助手',
    label: 'PPT',
    description: '高保真可编辑 .pptx',
    icon: 'file-text',
  },
] as const satisfies readonly { id: string; name: string; label: string; description: string; icon: IconName }[];
