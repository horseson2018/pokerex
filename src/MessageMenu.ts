import {useI18n} from './i18n';
import {createContext, useContext} from 'react';
import {ActionSheetIOS} from 'react-native';
import Native from '../specs/NativeFerry';
import {haptic} from './theme';
import type {MediaRef} from './types';

export const MessageActions = createContext<{
  mac?: string;
  macHost: string;
  quote?: (text: string) => void;
  terminal?: () => void;
  openImage?: (media: MediaRef) => void;
}>({macHost: ''});
export function useMessageMenu(text: string) {
  const {t} = useI18n();
  const {quote, terminal} = useContext(MessageActions);
  return async () => {
    haptic('light');
    let code = '';
    if (/[~\x60]{3}|^ {4}/m.test(text)) {
      try {
        const blocks = JSON.parse(await Native.markdown(text)) as {kind: string; body?: string}[];
        code = blocks
          .filter((b) => b.kind === 'code')
          .map((b) => b.body)
          .join('\n\n');
      } catch {}
    }
    const actions = [
      {label: t('copyFullText'), run: () => Native.copy(text)},
      {label: t('quoteReply'), run: quote ? () => quote(text) : undefined},
      ...(code ? [{label: t('copyCodeBlock'), run: () => Native.copy(code)}] : []),
      {label: t('switchToTerminal'), run: terminal},
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        options: [...actions.map((a) => a.label), t('cancel')],
        cancelButtonIndex: actions.length,
        disabledButtonIndices: actions.flatMap((a, i) => (a.run ? [] : [i])),
      },
      (index) => actions[index]?.run?.(),
    );
  };
}
