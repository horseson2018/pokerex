import {Platform, TurboModuleRegistry, useColorScheme} from 'react-native';
import type {Spec} from '../specs/NativeFerry';

type BubblePalette = {
  backgroundColor: string;
  borderColor: string;
  borderTopColor: string;
  shadowOpacity: number;
};

export interface Palette {
  dark: boolean;
  bg: string;
  canvas: string;
  card: string;
  elevated: string;
  fill: string;
  fillSoft: string;
  ink: string;
  secondary: string;
  muted: string;
  hair: string;
  primaryBg: string;
  primaryFg: string;
  live: string;
  warn: string;
  warnBg: string;
  danger: string;
  dangerBg: string;
  diffAddBg: string;
  diffAddFg: string;
  diffDelBg: string;
  diffDelFg: string;
  terminalBg: string;
  terminalBar: string;
  terminalKey: string;
  terminalInk: string;
  chatCanvas: string;
  chatUserInk: string;
  chatUserBubble: BubblePalette;
  chatAssistantBubble: BubblePalette;
  chatCode: {backgroundColor: string; borderColor: string};
}

export const monoFont = Platform.OS === 'ios' ? 'Menlo' : 'monospace';

export const lightPalette: Palette = {
  dark: false,
  bg: '#F2F2F7',
  canvas: '#FFFFFF',
  card: '#FFFFFF',
  elevated: '#FFFFFF',
  fill: '#E5E5EA',
  fillSoft: '#F2F2F7',
  ink: '#000000',
  secondary: '#3C3C43',
  muted: '#8E8E93',
  hair: 'rgba(60,60,67,0.16)',
  primaryBg: '#000000',
  primaryFg: '#FFFFFF',
  live: '#34C759',
  warn: '#B25E00',
  warnBg: 'rgba(255,159,10,0.16)',
  danger: '#D70015',
  dangerBg: 'rgba(255,59,48,0.12)',
  diffAddBg: 'rgba(52,199,89,0.14)',
  diffAddFg: '#146C2E',
  diffDelBg: 'rgba(255,59,48,0.12)',
  diffDelFg: '#B42318',
  terminalBg: '#0A0B0A',
  terminalBar: '#141515',
  terminalKey: '#242626',
  terminalInk: '#F2F2F7',
  chatCanvas: '#F5F5F7',
  chatUserInk: '#FFFFFF',
  chatUserBubble: {
    backgroundColor: '#17181B',
    borderColor: '#0B0C0E',
    borderTopColor: 'rgba(255,255,255,0.22)',
    shadowOpacity: 0.18,
  },
  chatAssistantBubble: {
    backgroundColor: '#FFFFFF',
    borderColor: 'rgba(0,0,0,0.09)',
    borderTopColor: '#FFFFFF',
    shadowOpacity: 0.08,
  },
  chatCode: {backgroundColor: '#F2F2F5', borderColor: 'rgba(0,0,0,0.09)'},
};

export const darkPalette: Palette = {
  ...lightPalette,
  dark: true,
  bg: '#000000',
  canvas: '#0A0A0A',
  card: '#1C1C1E',
  elevated: '#2C2C2E',
  fill: '#2C2C2E',
  fillSoft: '#1C1C1E',
  ink: '#FFFFFF',
  secondary: '#EBEBF5',
  muted: '#8E8E93',
  hair: 'rgba(255,255,255,0.15)',
  primaryBg: '#FFFFFF',
  primaryFg: '#000000',
  live: '#30D158',
  warn: '#FF9F0A',
  warnBg: 'rgba(255,159,10,0.22)',
  danger: '#FF453A',
  dangerBg: 'rgba(255,69,58,0.20)',
  diffAddBg: 'rgba(48,209,88,0.18)',
  diffAddFg: '#6FE787',
  diffDelBg: 'rgba(255,69,58,0.18)',
  diffDelFg: '#FF8A80',
  chatCanvas: '#08080A',
  chatUserBubble: {
    backgroundColor: '#28282C',
    borderColor: 'rgba(255,255,255,0.14)',
    borderTopColor: 'rgba(255,255,255,0.22)',
    shadowOpacity: 0.32,
  },
  chatAssistantBubble: {
    backgroundColor: '#1A1A1D',
    borderColor: 'rgba(255,255,255,0.10)',
    borderTopColor: 'rgba(255,255,255,0.13)',
    shadowOpacity: 0.26,
  },
  chatCode: {backgroundColor: '#0E0E10', borderColor: 'rgba(255,255,255,0.10)'},
};

export function useTheme(): {palette: Palette; dark: boolean} {
  const dark = useColorScheme() === 'dark';
  return {palette: dark ? darkPalette : lightPalette, dark};
}

export function haptic(
  style: 'light' | 'medium' | 'selection' | 'success' | 'warning' | 'error' = 'light',
): void {
  // Older binaries and component tests may have no feedback generator.
  try {
    const Native = TurboModuleRegistry.get<Spec>('NativeFerry');
    if (Native) (Native as {haptic?: (s: string) => void}).haptic?.(style);
  } catch {
    // Feedback is optional. The button action still runs.
  }
}
