import {formatLocale, localizeError, t, useI18n} from './i18n';
import React, {useEffect, useState} from 'react';
import {ScrollView} from 'react-native';
import {Text} from './text';
import {phone} from './store';
import {type Location, type Pane, targetOf} from './types';
import type {Nav} from './Pages';
import {useTheme} from './theme';
import {Button, err, Field, InsetGroup, Loading, Row, s, Sheet} from './ui';
import {agentLabel} from './AgentLogo';

type Candidate = {id: string; updated?: number};

export function AgentLink({loc, pane, nav}: {loc: Location; pane: Pane; nav: Nav}) {
  useI18n();
  const {palette} = useTheme();
  const [open, setOpen] = useState(false),
    [rows, setRows] = useState<Candidate[]>(),
    [selected, select] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const {mac, session} = loc;
  const {id: block, run, thread, stamp} = pane;
  useEffect(() => {
    let current = true;
    if (open) {
      select('');
      setError('');
      setRows(undefined);
      phone
        .rpc<{choices: Candidate[]; reason?: string}>(mac, 'candidates', {
          session,
          block,
          run,
          thread,
          stamp,
        })
        .then((r) => {
          if (current) {
            setRows(r.choices);
            setError(r.reason ?? '');
          }
        })
        .catch((e) => {
          if (current) {
            setRows([]);
            setError(err(e));
          }
        });
    }
    return () => {
      current = false;
    };
  }, [open, mac, session, block, run, thread, stamp]);
  async function bind() {
    const target = targetOf(session, pane);
    if (busy || !selected.trim()) return;
    setBusy(true);
    try {
      const r = await phone.operation<{thread: string}>(
        mac,
        'associate',
        {...target, conversation: selected.trim()},
        {target},
      );
      await phone.refresh(mac);
      setOpen(false);
      nav({page: 'detail', loc: {mac, session, block, run, stamp, thread: r.thread}}, true);
    } catch (e) {
      setError(err(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        compact
        icon="link"
        id="agent.associate"
        label={t('linkSession')}
        onPress={() => setOpen(true)}
      />
      <Sheet
        visible={open}
        onClose={() => setOpen(false)}
        title={t('linkAgentHistory', {agent: agentLabel(pane.agent) || 'Agent'})}
        subtitle={t('linkHistorySubtitle')}
        height="75%"
      >
        <ScrollView
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={s.body}
        >
          {rows === undefined ? (
            <Loading />
          ) : rows.length > 0 ? (
            <InsetGroup>
              {rows.map((row) => (
                <Row
                  grouped
                  icon={selected === row.id ? 'checkmark' : 'clock'}
                  key={row.id}
                  title={row.id}
                  sub={
                    row.updated && row.updated > 1e12
                      ? new Date(row.updated).toLocaleString(formatLocale())
                      : undefined
                  }
                  action={() => select(row.id)}
                />
              ))}
            </InsetGroup>
          ) : (
            <Text style={[s.muted, {color: palette.secondary}]}>{t('noSessionsToLink')}</Text>
          )}
          <Field
            testID="agent.conversation"
            accessibilityLabel={t('fullConversationId')}
            value={selected}
            onChangeText={select}
            placeholder={t('fullConversationId')}
            autoCorrect={false}
            autoCapitalize="none"
          />
          {!!error && (
            <Text style={[s.error, {color: palette.danger}]}>{localizeError(error)}</Text>
          )}
          <Button
            primary
            id="agent.confirm"
            label={t('linkReadOnlyHistory')}
            disabled={busy || !selected.trim()}
            onPress={bind}
          />
        </ScrollView>
      </Sheet>
    </>
  );
}
