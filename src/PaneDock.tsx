import {localizeError, t, useI18n} from './i18n';
import React, {useEffect, useRef, useState} from 'react';
import {Alert, ScrollView, StyleSheet, Text, View} from 'react-native';
import Native from '../specs/NativeFerry';
import {phone} from './store';
import {useTheme} from './theme';
import type {DockDiff, DockFileEntry, DockStatus, MediaRef, PrStatus, Target} from './types';
import {MediaThumb} from './ImageViewer';
import {Button, err, Field, InsetGroup, Loading, Row, s, Section, Sheet, Tabs} from './ui';

const tabs = ['改动', 'Git', '文件', 'PR'] as const;
const dockLabels = {改动: 'changes', 文件: 'files'} as const;
type DockTab = (typeof tabs)[number];
function dockTabLabel(tab: DockTab) {
  return tab === 'Git' || tab === 'PR' ? tab : t(dockLabels[tab]);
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
}: {
  mac: string;
  target: Target;
  close: () => void;
  send: (text: string) => Promise<boolean>;
  writable: boolean;
  openImage?: (media: MediaRef) => void;
}) {
  useI18n();
  const {palette} = useTheme();
  const [tab, setTab] = useState<DockTab>('改动'),
    [dir, setDir] = useState(''),
    [file, setFile] = useState(''),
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
    alive = useRef(true);
  const showStatus = tab === 'Git' || (tab === '改动' && !diff);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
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
          : {files: await phone.dockRpc(mac, 'dockFiles', {...target, relPath: dir})};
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
  }, [mac, target, tab, dir, file, diff, revision, c, ready, showStatus]);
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
            <Button
              compact
              icon="chevron.left"
              label={t('backToChanges')}
              onPress={() => {
                setDiff(undefined);
                refresh((n) => n + 1);
              }}
            />
            <Text selectable style={[s.label, {color: palette.ink}]}>
              {diff.path}
            </Text>
            {data?.diff && (
              <Text selectable style={[mono, styles.preview, {backgroundColor: palette.card}]}>
                {data.diff.lines.length
                  ? data.diff.lines.map((line, i) => (
                      <Text key={i} style={diffStyles[line.kind]}>
                        {line.text + '\n'}
                      </Text>
                    ))
                  : t('noTextDiff')}
              </Text>
            )}
            {data?.diff?.truncated && <Text style={muted}>{t('diffTruncated')}</Text>}
          </>
        )}
        {tab === '文件' && (
          <>
            <Text selectable style={[s.label, {color: palette.ink}]}>
              {file || dir || t('projectDirectory')}
            </Text>
            <View style={s.row}>
              {(!!file || !!dir) && (
                <Button
                  compact
                  icon="chevron.up"
                  label={t('parentDirectory')}
                  onPress={() =>
                    file ? setFile('') : setDir(dir.split('/').slice(0, -1).join('/'))
                  }
                />
              )}
              <Button
                compact
                icon="doc.on.doc"
                label={t('copyPath')}
                onPress={() => Native.copy(file || dir || '.')}
              />
            </View>
            {!!data?.files?.entries.length && (
              <InsetGroup>
                {data.files.entries.map((f) => (
                  <Row
                    grouped
                    icon={f.kind === 'dir' ? 'folder' : 'doc.text'}
                    key={f.path}
                    title={f.name}
                    sub={f.kind === 'dir' ? t('directory') : f.size + ' B'}
                    action={() => (f.kind === 'dir' ? setDir(f.path) : setFile(f.path))}
                  />
                ))}
              </InsetGroup>
            )}
            {data?.files?.entries.length === 0 && <Text style={muted}>{t('emptyDirectory')}</Text>}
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
                ) : (
                  <Text selectable style={[mono, styles.preview, {backgroundColor: palette.card}]}>
                    {data.file.binary
                      ? t('binaryPreviewUnavailable')
                      : data.file.content || t('emptyFile')}
                  </Text>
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
              <Text style={[s.label, {color: palette.ink}]}>{data.pr.title}</Text>
              <Text style={mono}>
                {data.pr.headRefName} → {data.pr.baseRefName}
              </Text>
              <Text style={muted}>
                {data.pr.state} · CI {data.pr.checks ?? t('unknown')}
              </Text>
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
