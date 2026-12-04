import {useI18n} from './i18n';
import {createContext, useContext} from 'react';
import type {GestureResponderEvent} from 'react-native';
import Native from '../specs/NativeFerry';
import {anchorFromEvent, contextMenu, type ContextMenuItem} from './ContextMenu';
import {haptic} from './theme';
import type {DraftQuote} from './quote';
import type {MediaRef} from './types';

export const MessageActions = createContext<{
  mac?: string;
  macHost: string;
  quote?: (text: string, author?: DraftQuote['author']) => void;
  terminal?: () => void;
  openImage?: (media: MediaRef) => void;
}>({macHost: ''});
export function useMessageMenu(text: string, align: 'left' | 'right' = 'left') {
  const {t} = useI18n();
  const {quote, terminal} = useContext(MessageActions);
  return async (event?: GestureResponderEvent) => {
    const anchor = anchorFromEvent(event, align);
    haptic('medium');
    let code = '';
    if (/[~\x60]{3}|^(?: {4}|\t)/m.test(text)) {
      try {
        const blocks = JSON.parse(await Native.markdown(text)) as {kind: string; body?: string}[];
        code = blocks
          .filter((b) => b.kind === 'code')
          .map((b) => b.body)
          .filter(Boolean)
          .join('\n\n');
      } catch {}
    }
    const items: ContextMenuItem[] = [
      {
        id: 'copy',
        label: t('copyFullText'),
        icon: 'doc.on.doc',
        onPress: () => Native.copy(text),
      },
      {
        id: 'quote',
        label: t('quoteReply'),
        icon: 'arrowshape.turn.up.left',
        disabled: !quote,
        onPress: quote ? () => quote(text, align === 'left' ? 'assistant' : 'user') : undefined,
      },
      ...(code
        ? [
            {
              id: 'copyCode',
              label: t('copyCodeBlock'),
              icon: 'chevron.left.forwardslash.chevron.right',
              onPress: () => Native.copy(code),
            },
          ]
        : []),
      {
        id: 'terminal',
        label: t('switchToTerminal'),
        icon: 'terminal',
        disabled: !terminal,
        onPress: terminal,
      },
    ];
    contextMenu.open({anchor, items, dismissBeforeAction: !!quote});
  };
}
