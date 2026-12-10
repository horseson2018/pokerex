import {localizeError, t, useI18n} from './i18n';
import React, {useEffect, useRef, useState} from 'react';
import {Alert, Linking, ScrollView, StyleSheet, View} from 'react-native';
import {Text} from './text';
import Native from '../specs/NativeFerry';
import {phone} from './store';
import {haptic, useTheme} from './theme';
import type {DockDiff, DockFileEntry, DockStatus, MediaRef, PrStatus, Target} from './types';
import {MediaThumb} from './ImageViewer';
import {Button, err, Field, InsetGroup, Loading, Row, s, Section, Sheet, Tabs} from './ui';

const tabs = ['改动', 'Git', '文件', 'PR'] as const;
const dockLabels = {改动: 'changes', 文件: 'files'} as const;
// dockFiles caps the response without reporting the total directory size.
const DOCK_FILES_LIMIT = 300;
type DockTab = (typeof tabs)[number];
function dockTabLabel(tab: DockTab) {
  return tab === 'Git' || tab === 'PR' ? tab : t(dockLabels[tab]);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.trunc(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1).replace(/\.0$/, '') : Math.round(kb)} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1).replace(/\.0$/, '') : Math.round(mb)} MB`;
}

export function insertPathMention(draft: string, relPath: string): string {
  const clean = relPath.trim().replace(/^(?:\.\/)+/, '');
  if (!clean || clean === '.') return draft;
  const token = /\s/.test(clean) ? `@"${clean}"` : `@${clean}`;
  if (draft.trimEnd().endsWith(token)) return draft.endsWith(' ') ? draft : draft + ' ';
  if (!draft) return token + ' ';
  return (/\s$/.test(draft) ? draft : draft + ' ') + token + ' ';
}

function formatPrState(pr: PrStatus) {
  if (pr.isDraft) return t('draftPr');
  switch (pr.state?.toUpperCase()) {
    case 'OPEN':
      return t('prOpen');
    case 'MERGED':
      return t('prMerged');
    case 'CLOSED':
      return t('prClosed');
    default:
      return pr.state || t('unknown');
  }
}

function formatPrChecks(checks?: string) {
  switch (checks) {
    case 'success':
      return t('ciPassing');
    case 'failure':
      return t('ciFailing');
    case 'pending':
      return t('ciPending');
    case 'none':
      return t('ciNone');
    default:
      return 'CI ' + (checks ?? t('unknown'));
  }
}

const groups = [
  ['staged', 'staged'],
  ['unstaged', 'unstaged'],
  ['untracked', 'untracked'],
  ['conflicts', 'conflicts'],
] as const;
/** `git add -A` has work to do only when something is unstaged, untracked or conflicted. */
export function canStageAll(status: Pick<DockStatus, 'unstaged' | 'untracked' | 'conflicts'>) {
  return status.unstaged.length + status.untracked.length + status.conflicts.length > 0;
}
type Data = {
  diff?: DockDiff;
  files?: {entries: DockFileEntry[]};
  file?: {content: string; binary: boolean; truncated: boolean; image?: MediaRef};
  pr?: PrStatus;
};
const styles = StyleSheet.create({
  branch: {
    maxWidth: 150,
    borderRadius: 14,
    paddingHorizontal: 9,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  tabs: {paddingHorizontal: 18, paddingVertical: 6},
  group: {gap: 6},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  fileActions: {paddingLeft: 16, paddingRight: 12, paddingBottom: 10},
  preview: {padding: 12, borderRadius: 12, overflow: 'hidden'},
});

export function PaneDock({
  mac,
  target,
  close,
  send,
  writable,
  openImage,
  mention,
}: {
  mac: string;
  target: Target;
  close: () => void;
  send: (text: string) => Promise<boolean>;
  writable: boolean;
  openImage?: (media: MediaRef) => void;
  mention?: (path: string) => void;
}) {
  useI18n();
  const {palette} = useTheme();
  const [tab, setTab] = useState<DockTab>('改动'),
    [dir, setDir] = useState(''),
    [file, setFile] = useState(''),
    [showHidden, setShowHidden] = useState(false),
    [fileFilter, setFileFilter] = useState(''),
    [copiedKey, setCopiedKey] = useState(''),
    [diff, setDiff] = useState<{path: string; staged: boolean}>(),
    [data, setData] = useState<Data>(),
    [status, setStatus] = useState<DockStatus>(),
    [statusError, setStatusError] = useState(''),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false),
    [revision, refresh] = useState(0);
  const c = phone.connections.get(mac),
    ready = !!c?.ready;
  const lock = useRef(false),
    alive = useRef(true),
    copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const showStatus = tab === 'Git' || (tab === '改动' && !diff);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(copyTimer.current);
    };
  }, []);
  function copyText(keyName: string, value: string) {
    Native.copy(value);
    setCopiedKey(keyName);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => {
      setCopiedKey((current) => (current === keyName ? '' : current));
    }, 1300);
  }
  function mentionPath(path: string) {
    if (!mention || !path) return;
    haptic('selection');
    mention(path);
    close();
  }
  // The branch summary belongs to the sheet, including file and PR previews.
  useEffect(() => {
    let current = true;
    setStatusError('');
    if (!ready) {
      setStatus(undefined);
      return;
    }
    phone
      .dockRpc<DockStatus>(mac, 'dockStatus', {...target})
      .then((result) => {
        if (current) setStatus(result);
      })
      .catch((e) => {
        if (current) setStatusError(err(e));
      });
    return () => {
      current = false;
    };
  }, [mac, target, c, ready, revision]);
  useEffect(() => {
    let current = true;
    async function load(): Promise<Data> {
      if (tab === '文件')
        return file
          ? {file: await phone.dockRpc(mac, 'dockFileRead', {...target, relPath: file})}
          : {
              files: await phone.dockRpc(mac, 'dockFiles', {
                ...target,
                relPath: dir,
                ...(showHidden ? {showHidden: true} : {}),
              }),
            };
      if (tab === 'PR') return {pr: await phone.dockRpc(mac, 'dockPrStatus', {...target})};
      return {diff: await phone.dockRpc(mac, 'dockDiff', {...target, ...diff})};
    }
    setData(undefined);
    setError('');
    if (!ready || showStatus) return;
    load()
      .then((result) => {
        if (current) setData(result);
      })
      .catch((e) => {
        if (current) setError(err(e));
      });
    return () => {
      current = false;
    };
  }, [mac, target, tab, dir, file, diff, showHidden, revision, c, ready, showStatus]);
  async function git(action: string, path?: string) {
    if (lock.current || !alive.current || !c || !phone.matches(mac, target, c)) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await phone.dockRpc(mac, 'dockGitAction', {
        ...target,
        action,
        path,
        message: action === 'commit' ? message.trim() : undefined,
      });
      if (alive.current) {
        if (action === 'commit') setMessage('');
        refresh((n) => n + 1);
      }
    } catch (e) {
      if (alive.current) setError(err(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function discard(path: string) {
    Alert.alert(t('discardChanges'), t('discardChangesMessage', {path}), [
      {text: t('cancel'), style: 'cancel'},
      {text: t('discard'), style: 'destructive', onPress: () => git('discard', path)},
    ]);
  }
  const issue = !ready
    ? t('connectForWorkbench')
    : localizeError(error || (showStatus ? statusError : ''));
  const branch = ready && !statusError && status?.isGit ? status : undefined;
  const muted = [s.muted, {color: palette.secondary}];
  const mono = [s.mono, {color: palette.ink}];
  const diffStyles: Record<string, {color: string; backgroundColor?: string}> = {
    add: {backgroundColor: palette.diffAddBg, color: palette.diffAddFg},
    del: {backgroundColor: palette.diffDelBg, color: palette.diffDelFg},
    hunk: {color: palette.secondary, backgroundColor: palette.fill},
    meta: {color: palette.secondary},
  };
  const loadedDiff = data?.diff;
  const fileEntries = data?.files?.entries;
  const fileLimitReached = (fileEntries?.length ?? 0) >= DOCK_FILES_LIMIT;
  const normalizedFilter = fileFilter.trim().toLowerCase();
  const visibleEntries = fileEntries?.filter(
    (f) => !normalizedFilter || f.name.toLowerCase().includes(normalizedFilter),
  );
  return (
    <Sheet
      title={t('workbench')}
      height="85%"
      onClose={close}
      headerExtra={
        branch && (
          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            accessibilityLabel={t('branchStatus', {
              branch: branch.branch,
              ahead: branch.ahead,
              behind: branch.behind,
            })}
            style={[
              s.mono,
              styles.branch,
              {color: palette.secondary, backgroundColor: palette.fill},
            ]}
          >
            {branch.branch} · +{branch.ahead}/-{branch.behind}
          </Text>
        )
      }
    >
      <View style={styles.tabs}>
        <Tabs
          names={tabs}
          selected={tab}
          label={dockTabLabel}
          select={(name) => {
            if (name !== tab && (name === 'Git' || (name === '改动' && !diff)))
              refresh((n) => n + 1);
            setTab(name);
          }}
        />
      </View>
      <ScrollView
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={s.body}
      >
        {!!issue && (
          <>
            <Text style={[s.error, {color: palette.danger}]}>{issue}</Text>
            <Button label={t('reload')} onPress={() => refresh((n) => n + 1)} />
          </>
        )}
        {!(showStatus ? status : data) && !issue && <Loading />}
        {showStatus &&
          ready &&
          !statusError &&
          status &&
          (!status.isGit ? (
            <Text style={muted}>{t('notAGitRepository')}</Text>
          ) : (
            <>
              {tab === 'Git' && (
                <View style={styles.actions}>
                  <Button
                    compact
                    id="dock.stageAll"
                    label={t('stageAll')}
                    disabled={busy || !canStageAll(status)}
                    onPress={() => git('stageAll')}
                  />
                  {status.staged.length > 0 && (
                    <Button
                      compact
                      id="dock.unstageAll"
                      label={t('unstageAll')}
                      disabled={busy}
                      onPress={() => git('unstageAll')}
                    />
                  )}
                  <Button
                    compact
                    id="dock.fetch"
                    label={t('fetch')}
                    disabled={busy}
                    onPress={() => git('fetch')}
                  />
                  <Button compact label={t('pull')} disabled={busy} onPress={() => git('pull')} />
                  <Button compact label={t('push')} disabled={busy} onPress={() => git('push')} />
                </View>
              )}
              {groups.every(([k]) => !status[k].length) && (
                <Text style={muted}>{t('cleanWorkingTree')}</Text>
              )}
              {groups.map(
                ([k, name]) =>
                  status[k].length > 0 && (
                    <View key={k} style={styles.group}>
                      <Section>
                        {t(name)} · {status[k].length}
                      </Section>
                      <InsetGroup>
                        {status[k].map((f) => (
                          <View key={f.path}>
                            <Row
                              grouped
                              icon={k === 'conflicts' ? 'exclamationmark.triangle' : 'doc.text'}
                              title={f.path}
                              sub={f.status}
                              action={() => {
                                setDiff({path: f.path, staged: k === 'staged'});
                                setTab('改动');
                              }}
                            />
                            {tab === 'Git' && (
                              <View style={[styles.actions, styles.fileActions]}>
                                <Button
                                  compact
                                  disabled={busy}
                                  label={k === 'staged' ? t('unstage') : t('stage')}
                                  onPress={() => git(k === 'staged' ? 'unstage' : 'stage', f.path)}
                                />
                                {(k === 'unstaged' || k === 'untracked') && (
                                  <Button
                                    compact
                                    danger
                                    disabled={busy}
                                    label={t('discard')}
                                    onPress={() => discard(f.path)}
                                  />
                                )}
                              </View>
                            )}
                          </View>
                        ))}
                      </InsetGroup>
                    </View>
                  ),
              )}
              {tab === 'Git' && (
                <>
                  <Field
                    accessibilityLabel={t('commitMessage')}
                    value={message}
                    onChangeText={setMessage}
                    editable={!busy}
                    placeholder={t('commitMessage')}
                  />
                  <Button
                    primary
                    label={t('commitStagedChanges')}
                    disabled={busy || !status.staged.length || !message.trim()}
                    onPress={() => git('commit')}
                  />
                </>
              )}
            </>
          ))}
        {tab === '改动' && diff && (
          <>
            <View style={styles.actions}>
              <Button
                compact
                icon="chevron.left"
                label={t('backToChanges')}
                onPress={() => {
                  setDiff(undefined);
                  refresh((n) => n + 1);
                }}
              />
              {loadedDiff && loadedDiff.lines.length > 0 && (
                <Button
                  compact
                  id="dock.diff.copy"
                  icon={copiedKey === 'diff' ? 'checkmark' : 'doc.on.doc'}
                  label={copiedKey === 'diff' ? t('copied') : t('copyDiff')}
                  onPress={() => {
                    // The host removes the patch's final LF before splitting it into lines.
                    const patch = loadedDiff.lines.map((line) => line.text).join('\n');
                    copyText('diff', loadedDiff.truncated ? patch : patch + '\n');
                  }}
                />
              )}
              {!!mention && (
                <Button
                  compact
                  id="dock.diff.mention"
                  icon="at"
                  label={t('mentionInDraft')}
                  onPress={() => mentionPath(diff.path)}
                />
              )}
            </View>
            <Text selectable style={[s.label, {color: palette.ink}]}>
              {diff.path}
            </Text>
            {loadedDiff && (
              <View style={[styles.preview, {backgroundColor: palette.card}]}>
                {loadedDiff.lines.length ? (
                  <ScrollView
                    testID="dock.diff.scroll"
                    horizontal
                    directionalLockEnabled
                    nestedScrollEnabled
                    alwaysBounceHorizontal={false}
                    showsHorizontalScrollIndicator={false}
                  >
                    <Text selectable style={mono}>
                      {loadedDiff.lines.map((line, i) => (
                        <Text key={i} style={diffStyles[line.kind]}>
                          {line.text + '\n'}
                        </Text>
                      ))}
                    </Text>
                  </ScrollView>
                ) : (
                  <Text style={mono}>{t('noTextDiff')}</Text>
                )}
              </View>
            )}
            {loadedDiff?.truncated && <Text style={muted}>{t('diffTruncated')}</Text>}
          </>
        )}
        {tab === '文件' && (
          <>
            <Text selectable style={[s.label, {color: palette.ink}]}>
              {file || dir || t('projectDirectory')}
            </Text>
            <View style={styles.actions}>
              {(!!file || !!dir) && (
                <Button
                  compact
                  icon="chevron.up"
                  label={t('parentDirectory')}
                  onPress={() => {
                    if (file) setFile('');
                    else {
                      setDir(dir.split('/').slice(0, -1).join('/'));
                      setFileFilter('');
                    }
                  }}
                />
              )}
              <Button
                compact
                id="dock.copyPath"
                icon={copiedKey === 'path' ? 'checkmark' : 'doc.on.doc'}
                label={copiedKey === 'path' ? t('copied') : t('copyPath')}
                onPress={() => copyText('path', file || dir || '.')}
              />
              {!file && (
                <Button
                  compact
                  id="dock.hidden"
                  primary={showHidden}
                  icon={showHidden ? 'eye.slash' : 'eye'}
                  label={t(showHidden ? 'hideHiddenFiles' : 'showHiddenFiles')}
                  onPress={() => setShowHidden((v) => !v)}
                />
              )}
              {!!file && !!data?.file && !data.file.binary && !!data.file.content && (
                <Button
                  compact
                  id="dock.file.copy"
                  icon={copiedKey === 'content' ? 'checkmark' : 'doc.on.doc'}
                  label={copiedKey === 'content' ? t('copied') : t('copyContent')}
                  onPress={() => copyText('content', data.file!.content)}
                />
              )}
              {!!mention && !!(file || dir) && (
                <Button
                  compact
                  id="dock.mention"
                  icon="at"
                  label={t('mentionInDraft')}
                  onPress={() => mentionPath(file || dir)}
                />
              )}
            </View>
            {!file && ((fileEntries?.length ?? 0) > 0 || !!fileFilter) && (
              <Field
                testID="dock.files.search"
                icon="magnifyingglass"
                placeholder={t(fileLimitReached ? 'filterListedFiles' : 'filterFiles')}
                value={fileFilter}
                onChangeText={setFileFilter}
                onClear={fileFilter ? () => setFileFilter('') : undefined}
              />
            )}
            {!file && fileLimitReached && (
              <Text style={muted}>{t('fileListLimit', {limit: DOCK_FILES_LIMIT})}</Text>
            )}
            {!!visibleEntries?.length && (
              <InsetGroup>
                {visibleEntries.map((f) => (
                  <Row
                    grouped
                    icon={f.kind === 'dir' ? 'folder' : 'doc.text'}
                    key={f.path}
                    title={f.name}
                    sub={f.kind === 'dir' ? t('directory') : formatFileSize(f.size)}
                    action={() => {
                      if (f.kind === 'dir') {
                        setDir(f.path);
                        setFileFilter('');
                      } else setFile(f.path);
                    }}
                  />
                ))}
              </InsetGroup>
            )}
            {fileEntries?.length === 0 ? (
              <Text style={muted}>{t('emptyDirectory')}</Text>
            ) : (
              visibleEntries?.length === 0 && (
                <Text style={muted}>
                  {t(fileLimitReached ? 'noMatchingListedFiles' : 'noMatchingFiles')}
                </Text>
              )
            )}
            {data?.file && (
              <>
                {data.file.image ? (
                  <MediaThumb
                    mac={mac}
                    media={data.file.image}
                    onPress={
                      openImage
                        ? () => {
                            const img = data.file?.image;
                            if (img) openImage(img);
                          }
                        : undefined
                    }
                  />
                ) : data.file.binary ? (
                  <View style={[styles.preview, {backgroundColor: palette.card}]}>
                    <Text style={mono}>{t('binaryPreviewUnavailable')}</Text>
                  </View>
                ) : !data.file.content ? (
                  <View style={[styles.preview, {backgroundColor: palette.card}]}>
                    <Text style={mono}>{t('emptyFile')}</Text>
                  </View>
                ) : (
                  <View style={[styles.preview, {backgroundColor: palette.card}]}>
                    <ScrollView
                      testID="dock.file.scroll"
                      horizontal
                      directionalLockEnabled
                      nestedScrollEnabled
                      alwaysBounceHorizontal={false}
                      showsHorizontalScrollIndicator={false}
                    >
                      <Text selectable style={mono}>
                        {data.file.content}
                      </Text>
                    </ScrollView>
                  </View>
                )}
                {data.file.truncated && <Text style={muted}>{t('filePreviewTruncated')}</Text>}
              </>
            )}
          </>
        )}
        {tab === 'PR' &&
          data?.pr &&
          (data.pr.available ? (
            <>
              <View style={[s.card, {backgroundColor: palette.card}]}>
                <Text selectable style={[s.label, {color: palette.ink}]}>
                  {(data.pr.number != null ? `#${data.pr.number} ` : '') + (data.pr.title ?? '')}
                </Text>
                <Text selectable style={mono}>
                  {`${data.pr.headRefName ?? ''} → ${data.pr.baseRefName ?? ''}`}
                </Text>
                <Text style={muted}>
                  {`${formatPrState(data.pr)} · ${formatPrChecks(data.pr.checks)}`}
                </Text>
                {!!data.pr.url && /^https?:\/\//i.test(data.pr.url) && (
                  <View style={[styles.actions, {marginTop: 4}]}>
                    <Button
                      compact
                      id="dock.pr.open"
                      icon="safari"
                      label={t('openPr')}
                      onPress={() => {
                        const url = data.pr?.url;
                        if (url) Linking.openURL(url).catch((e) => phone.report(e));
                      }}
                    />
                    <Button
                      compact
                      id="dock.pr.copy"
                      icon={copiedKey === 'pr' ? 'checkmark' : 'doc.on.doc'}
                      label={copiedKey === 'pr' ? t('copied') : t('copyLink')}
                      onPress={() => {
                        const url = data.pr?.url;
                        if (url) copyText('pr', url);
                      }}
                    />
                  </View>
                )}
              </View>
              {[t('fixCi'), t('commitAndPush')].map((label) => (
                <Button
                  key={label}
                  label={label}
                  disabled={!writable}
                  onPress={async () => {
                    if (await send(label)) close();
                    else if (alive.current) setError(t('unconfirmedCheckReceipt'));
                  }}
                />
              ))}
            </>
          ) : (
            <Text style={muted}>{t('noPr')}</Text>
          ))}
      </ScrollView>
    </Sheet>
  );
}
