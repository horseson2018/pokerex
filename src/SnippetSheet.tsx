import {localizeError, t, useI18n, type MessageKey} from './i18n';
import React, {useMemo, useRef, useState} from 'react';
import {Alert, Pressable, ScrollView, StyleSheet, View} from 'react-native';
import {Text} from './text';
import Native from '../specs/NativeFerry';
import {anchorFromEvent, contextMenu} from './ContextMenu';
import {phone, usePhone} from './store';
import {haptic, monoFont, useTheme} from './theme';
import {
  addSnippet,
  filterSnippets,
  markSnippetUsed,
  MAX_SNIPPETS,
  MAX_SNIPPET_TEXT,
  MAX_SNIPPET_TITLE,
  moveSnippet,
  recentSnippets,
  removeSnippet,
  snippetPreview,
  starterSnippets,
  updateSnippet,
  type Snippet,
  type SnippetInput,
  type SnippetMode,
  type SnippetProblem,
} from './snippets';
import {Button, Field, InsetGroup, Row, s, Section, Sheet, Tabs} from './ui';

const modes = ['run', 'insert'] as const satisfies readonly SnippetMode[];
const modeLabels = {
  run: 'snippetModeRun',
  insert: 'snippetModeInsert',
} as const satisfies Record<SnippetMode, MessageKey>;

export function snippetProblemText(problem: SnippetProblem): string {
  switch (problem) {
    case 'snippetTitleTooLong':
      return t('snippetTitleTooLong', {max: MAX_SNIPPET_TITLE});
    case 'snippetTextTooLong':
      return t('snippetTextTooLong', {max: MAX_SNIPPET_TEXT});
    case 'snippetLimitReached':
      return t('snippetLimitReached', {max: MAX_SNIPPETS});
    default:
      return t(problem);
  }
}

type Editing = {id?: string; input: SnippetInput};

function SnippetEditor({
  editing,
  onCancel,
  onSaved,
}: {
  editing: Editing;
  onCancel: () => void;
  onSaved: () => void;
}) {
  useI18n();
  const {palette} = useTheme();
  const [title, setTitle] = useState(editing.input.title);
  const [text, setText] = useState(editing.input.text);
  const [mode, setMode] = useState<SnippetMode>(editing.input.mode);
  const [problem, setProblem] = useState<SnippetProblem>();
  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving) return;
    const input = {title, text, mode};
    const list = phone.snippets;
    const result = editing.id
      ? updateSnippet(list, editing.id, input)
      : addSnippet(list, input, Native.uuid());
    if (result.problem) {
      haptic('warning');
      setProblem(result.problem);
      return;
    }
    setSaving(true);
    try {
      await phone.saveSnippets(result.list);
      haptic('success');
      onSaved();
    } catch (e) {
      phone.report(e);
    } finally {
      setSaving(false);
    }
  }
  return (
    <View testID="snippet.editor" style={{gap: 10}}>
      <Section>{t('snippetTitle')}</Section>
      <Field
        testID="snippet.title"
        accessibilityLabel={t('snippetTitle')}
        value={title}
        maxLength={MAX_SNIPPET_TITLE * 2}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={(next) => {
          setTitle(next);
          setProblem(undefined);
        }}
        placeholder="git status"
      />
      <Section>{t('snippetText')}</Section>
      <Field
        testID="snippet.text"
        accessibilityLabel={t('snippetText')}
        value={text}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        onChangeText={(next) => {
          setText(next);
          setProblem(undefined);
        }}
        placeholder="git status -sb"
        style={[styles.code, {color: palette.ink}]}
      />
      <Tabs
        names={modes}
        selected={mode}
        label={(name) => t(modeLabels[name])}
        select={(name) => setMode(name)}
      />
      {!!problem && (
        <Text testID="snippet.problem" style={[s.error, {color: palette.danger}]}>
          {snippetProblemText(problem)}
        </Text>
      )}
      <View style={styles.editorActions}>
        <Button id="snippet.cancel" label={t('cancel')} onPress={onCancel} />
        <Button id="snippet.save" primary label={t('save')} disabled={saving} onPress={save} />
      </View>
    </View>
  );
}

/**
 * Lists reusable snippets. The sheet never talks to the Mac directly: `onUse` receives the
 * snippet and the requested delivery so the detail page can apply its own write gates.
 */
export function SnippetSheet({
  context,
  enabled,
  onClose,
  onUse,
}: {
  context: 'terminal' | 'chat';
  enabled: boolean;
  onClose: () => void;
  onUse: (snippet: Snippet, mode: SnippetMode) => Promise<'pasted' | void> | void;
}) {
  usePhone();
  useI18n();
  const {palette} = useTheme();
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Editing>();
  const [error, setError] = useState('');
  const applying = useRef(false);
  const [delivery, setDelivery] = useState<'idle' | 'sending' | 'pasted'>('idle');
  const blocked = delivery !== 'idle';
  const problem = delivery === 'pasted' ? t('snippetPastedUnconfirmed') : error;
  const list = phone.snippets;
  const shown = useMemo(() => filterSnippets(list, query), [list, query]);
  const recent = useMemo(
    () => (query.trim() || list.length < 6 ? [] : recentSnippets(list, 3)),
    [list, query],
  );
  async function apply(snippet: Snippet, mode: SnippetMode = snippet.mode) {
    if (applying.current) return;
    if (!enabled) {
      haptic('warning');
      setError(t('snippetUnavailable'));
      return;
    }
    applying.current = true;
    setDelivery('sending');
    haptic('selection');
    setError('');
    try {
      if ((await onUse(snippet, mode)) === 'pasted') {
        setDelivery('pasted');
        return;
      }
      phone
        .saveSnippets(markSnippetUsed(phone.snippets, snippet.id, Date.now()))
        .catch((e) => phone.report(e));
      onClose();
    } catch (e) {
      applying.current = false;
      setDelivery('idle');
      setError(localizeError(e instanceof Error ? e.message : String(e)));
    }
  }
  function confirmDelete(snippet: Snippet) {
    Alert.alert(t('deleteSnippet'), t('deleteSnippetConfirm', {title: snippet.title}), [
      {text: t('cancel'), style: 'cancel'},
      {
        text: t('delete'),
        style: 'destructive',
        onPress: () =>
          phone
            .saveSnippets(removeSnippet(phone.snippets, snippet.id))
            .catch((e) => phone.report(e)),
      },
    ]);
  }
  function openMenu(snippet: Snippet, event?: Parameters<typeof anchorFromEvent>[0]) {
    if (applying.current) return;
    const index = phone.snippets.findIndex((v) => v.id === snippet.id);
    const total = phone.snippets.length;
    const move = (delta: number) =>
      phone
        .saveSnippets(moveSnippet(phone.snippets, snippet.id, delta))
        .catch((e) => phone.report(e));
    haptic('medium');
    contextMenu.open({
      title: snippet.title,
      subtitle: snippetPreview(snippet.text),
      anchor: anchorFromEvent(event),
      items: [
        ...(snippet.mode === 'run'
          ? [
              {
                id: 'snippet.menu.insert',
                label: t('insertSnippet'),
                icon: 'text.cursor',
                disabled: !enabled,
                onPress: () => apply(snippet, 'insert'),
              },
            ]
          : []),
        {
          id: 'snippet.menu.edit',
          label: t('editSnippet'),
          icon: 'pencil',
          onPress: () =>
            setEditing({
              id: snippet.id,
              input: {title: snippet.title, text: snippet.text, mode: snippet.mode},
            }),
        },
        {
          id: 'snippet.menu.up',
          label: t('moveUp'),
          icon: 'arrow.up',
          disabled: index <= 0 || !!query.trim(),
          onPress: () => move(-1),
        },
        {
          id: 'snippet.menu.down',
          label: t('moveDown'),
          icon: 'arrow.down',
          disabled: index < 0 || index >= total - 1 || !!query.trim(),
          onPress: () => move(1),
        },
        {
          id: 'snippet.menu.delete',
          label: t('deleteSnippet'),
          icon: 'trash',
          destructive: true,
          onPress: () => confirmDelete(snippet),
        },
      ],
    });
  }
  const row = (snippet: Snippet, prefix: string) => (
    <Row
      key={prefix + snippet.id}
      id={'snippet.' + prefix + snippet.id}
      grouped
      icon={snippet.mode === 'run' ? 'return' : 'text.cursor'}
      title={snippet.title}
      sub={snippetPreview(snippet.text)}
      disabled={blocked}
      action={() => apply(snippet)}
      long={(event) => openMenu(snippet, event)}
    />
  );
  return (
    <Sheet
      title={editing ? t(editing.id ? 'editSnippet' : 'newSnippet') : t('snippets')}
      subtitle={
        editing
          ? undefined
          : t(context === 'terminal' ? 'snippetsSubtitleTerminal' : 'snippetsSubtitleChat')
      }
      height="75%"
      onClose={onClose}
    >
      <ScrollView
        testID="snippet.sheet"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
      >
        {editing ? (
          <SnippetEditor
            key={editing.id ?? 'new'}
            editing={editing}
            onCancel={() => setEditing(undefined)}
            onSaved={() => setEditing(undefined)}
          />
        ) : (
          <>
            <View style={styles.toolbar}>
              <View style={s.grow}>
                <Field
                  testID="snippet.search"
                  icon="magnifyingglass"
                  placeholder={t('searchSnippets')}
                  value={query}
                  autoCapitalize="none"
                  autoCorrect={false}
                  onChangeText={setQuery}
                  onClear={query ? () => setQuery('') : undefined}
                />
              </View>
              <Pressable
                testID="snippet.add"
                accessibilityRole="button"
                accessibilityLabel={t('newSnippet')}
                disabled={blocked || list.length >= MAX_SNIPPETS}
                hitSlop={6}
                onPress={() => {
                  haptic('light');
                  setEditing({input: {title: '', text: '', mode: 'run'}});
                }}
                style={({pressed}) => [
                  styles.add,
                  {
                    backgroundColor: palette.ink,
                    opacity: blocked || list.length >= MAX_SNIPPETS ? 0.4 : pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Text style={[styles.addLabel, {color: palette.bg}]}>＋</Text>
              </Pressable>
            </View>
            {!!problem && (
              <Text testID="snippet.error" style={[s.error, {color: palette.danger}]}>
                {problem}
              </Text>
            )}
            {!list.length ? (
              <View style={{gap: 12}}>
                <Text style={[s.muted, {color: palette.secondary}]}>{t('noSnippets')}</Text>
                <Button
                  id="snippet.starters"
                  label={t('addStarterSnippets')}
                  onPress={() =>
                    phone.saveSnippets([...starterSnippets]).catch((e) => phone.report(e))
                  }
                />
              </View>
            ) : !shown.length ? (
              <Text style={[s.muted, {color: palette.secondary}]}>{t('noSnippetMatches')}</Text>
            ) : (
              <>
                {recent.length > 0 && (
                  <View style={styles.group}>
                    <Section>{t('recentlyUsed')}</Section>
                    <InsetGroup>{recent.map((v) => row(v, 'recent.'))}</InsetGroup>
                  </View>
                )}
                <View style={styles.group}>
                  {recent.length > 0 && <Section>{t('allSnippets')}</Section>}
                  <InsetGroup>{shown.map((v) => row(v, ''))}</InsetGroup>
                </View>
              </>
            )}
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  toolbar: {flexDirection: 'row', alignItems: 'center', gap: 8},
  add: {width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center'},
  addLabel: {fontSize: 18, fontWeight: '600'},
  group: {gap: 6},
  code: {fontFamily: monoFont, minHeight: 88, maxHeight: 180, textAlignVertical: 'top'},
  editorActions: {flexDirection: 'row', justifyContent: 'flex-end', gap: 8},
});
