import React from 'react';
import {Image} from 'react-native';

const logos = {
  codex: require('../assets/agents/codex.png'),
  claude: require('../assets/agents/claude-code.png'),
  agy: require('../assets/agents/antigravity.png'),
};

type Agent = keyof typeof logos;
export const antigravityLabel = 'Antigravity';

export function logoForAgent(name?: string): Agent | undefined {
  switch (name?.trim().toLowerCase()) {
    case 'codex':
    case 'openai codex':
      return 'codex';
    case 'claude':
    case 'claude code':
      return 'claude';
    case 'agy':
    case 'antigravity':
    case 'google antigravity':
      return 'agy';
  }
}

export function agentLabel(name?: string) {
  return logoForAgent(name) === 'agy' ? antigravityLabel : name;
}

export function AgentLogo({agent, size}: {agent: Agent; size: number}) {
  return (
    <Image
      accessible={false}
      source={logos[agent]}
      resizeMode="contain"
      style={{width: size, height: size}}
    />
  );
}

export function paneRowIcon(name?: string) {
  const agent = logoForAgent(name);
  // Antigravity has transparent margins around the mark.
  if (agent) return <AgentLogo agent={agent} size={agent === 'agy' ? 24 : 18} />;
  return name ? 'sparkles' : 'terminal';
}
