import { computed } from 'vue';
import { KHA_FEATURED_FINANCE_AGENTS } from '../config/brand';
import { isYunyanAssistant } from '../config/assistant';
import { useKhaChat } from './useKhaChat';

export function useKhaExperts() {
  const { agents: allAgents, assistantAgentId } = useKhaChat();
  const agents = computed(() => allAgents.value.filter((agent) => !isYunyanAssistant(agent) && agent.id !== assistantAgentId.value));
  const featuredAgents = computed(() => KHA_FEATURED_FINANCE_AGENTS.flatMap((presentation) => {
    const agent = agents.value.find((item) => item.id === presentation.id);
    return agent ? [{ ...agent, label: presentation.label, icon: presentation.icon }] : [];
  }));
  const rankedAgents = computed(() => [
    ...featuredAgents.value,
    ...agents.value.filter((agent) => !featuredAgents.value.some((item) => item.id === agent.id)),
  ]);
  const childAgentIds = computed(() => new Set(agents.value.flatMap((agent) =>
    agent.multiagent?.agents?.map((child) => child.id) ?? [])));
  return { featuredAgents, rankedAgents, childAgentIds };
}
