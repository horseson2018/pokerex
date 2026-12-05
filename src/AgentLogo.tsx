import React from 'react';
import {Image, StyleSheet, View} from 'react-native';
import type {Pane} from './types';
import {useTheme} from './theme';
import {SymbolIcon} from './ui';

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

const paneSymbols = new Map([
  ['editor', 'pencil'],
  ['git', 'arrow.triangle.branch'],
  ['files', 'folder'],
  ['container', 'shippingbox'],
  ['code', 'chevron.left.forwardslash.chevron.right'],
  ['terminal', 'terminal'],
]);

export function paneRowIcon(pane: Pane, size?: number) {
  const agent = logoForAgent(pane.icon) ?? logoForAgent(pane.agent);
  // Antigravity has transparent margins around the mark.
  if (agent) return <AgentLogo agent={agent} size={size ?? (agent === 'agy' ? 24 : 18)} />;
  return (pane.icon && paneSymbols.get(pane.icon)) || (pane.agent ? 'sparkles' : 'terminal');
}

export function PaneIcon({pane, size, color}: {pane: Pane; size: number; color: string}) {
  const icon = paneRowIcon(pane, size);
  return typeof icon === 'string' ? <SymbolIcon name={icon} size={size} color={color} /> : icon;
}

const pairPositions = [
  {left: 2, top: 2},
  {left: 12, top: 12},
];
const trioPositions = [
  {left: 0, top: 1},
  {left: 14, top: 1},
  {left: 7, top: 13},
];

export function PaneIconStack({panes}: {panes: Pane[]}) {
  const {palette} = useTheme();
  const positions = panes.length === 2 ? pairPositions : trioPositions;
  return (
    <View style={styles.stack} pointerEvents="none" accessibilityElementsHidden>
      {panes.slice(0, 3).map((pane, index) => (
        <View
          key={pane.id}
          style={[
            styles.layer,
            {backgroundColor: palette.elevated, borderColor: palette.hair},
            positions[index],
          ]}
        >
          <PaneIcon pane={pane} size={12} color={palette.ink} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {width: 30, height: 30},
  layer: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
