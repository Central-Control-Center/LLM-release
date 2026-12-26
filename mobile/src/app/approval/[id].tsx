// M22-2..M22-5 파일 고치기 허락: the computer does the edit; the phone shows it and decides,
// also away from home. The first answer wins.
import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { ScrollView, View } from 'react-native';
import { useApp } from '../../lib/app';
import type { Decision } from '../../core/remote';
import type { FileDiff } from '../../core/mac';
import { subjOf } from '../../core/korean';
import { Avatar, Body, Button, ComputersRow, ErrorLine, Header, Screen, T } from '../../ui/components';
import { Icon } from '../../ui/icons';
import { colors, type } from '../../ui/theme';

const at = (iso?: string | null) => (iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const LINE = { '+': ['+ ', colors.success], '-': ['− ', colors.danger], ' ': ['  ', colors.textMuted], '…': ['⋯', colors.textMuted] } as const;

export default function ApprovalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { approval, decide, diff, sync, push } = useApp();
  const a = approval(id);
  const [busy, setBusy] = useState<Decision | null>(null);
  const [error, setError] = useState('');
  const [mine, setMine] = useState(false); // answered on this screen
  const [files, setFiles] = useState<FileDiff[] | null>(null);
  const [reading, setReading] = useState(false);
  const [late, setLate] = useState(false);
  // Opened from a notification: the computer's list arrives a moment later.
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 8000);
    return () => clearTimeout(t);
  }, []);
  const close = { action: 'x' as const, actionLabel: '닫기', onAction: () => router.back() };
  if (!a) {
    return (
      <Screen>
        <Header title="파일 고치기 허락" sub={late || !sync.signedIn ? '이미 처리했거나 컴퓨터와 연결이 끊겼어요' : '컴퓨터에서 불러오는 중'} {...close} />
        <Body>{null}</Body>
      </Screen>
    );
  }
  const pc = a.pc;
  const n = a.files.length;
  const state = a.state || 'pending';
  const answer = async (d: Decision) => {
    setBusy(d);
    setError('');
    const r = await decide(a.id, d);
    if (r.ok) setMine(true);
    else if (r.code !== 'taken') setError(r.message || '답하지 못했어요. 잠시 뒤 다시 해 주세요.');
    setBusy(null);
  };
  const view = async () => {
    if (files) return setFiles(null);
    setReading(true);
    setError('');
    await diff(a.id).then(setFiles, (e) => setError(e.message));
    setReading(false);
  };
  const who = a.by || pc.name;
  const verb = { applied: '허락했어요', rejected: '거절했어요', reverted: '되돌렸어요' }[state as string];
  const note =
    state === 'conflict'
      ? `요청 뒤에 바뀐 파일이 있어서 고치지 않았어요${a.conflict?.length ? `: ${a.conflict.join(', ')}` : ''}. AI에게 다시 부탁해 주세요.`
      : state === 'pending'
        ? pc.online
          ? `허락하면 ${pc.name}에서 바로 고쳐요. 집 밖에서도 돼요. 고친 뒤에도 여기서 되돌릴 수 있어요.`
          : `지금은 답할 수 없어요. ${subjOf(pc.name)} 켜지면 이 요청을 다시 확인해요.${push.state.on && !push.state.blocked ? ' 그때 알림으로 알려 드려요.' : ''}`
        : !mine
          ? `${who}에서 ${at(a.decidedAt)}에 이미 ${verb}. 먼저 답한 쪽만 반영돼요.`
          : state === 'applied'
            ? `${pc.name}에서 고친 걸 확인했어요. 알림과 내 차례에서도 바로 사라져요.`
            : '파일은 그대로예요.';
  return (
    <Screen edges={['bottom']}>
      <Header title="파일 고치기 허락" sub={[a.roomTitle, pc.name].filter(Boolean).join(' · ')} {...close} />
      <Body>
        {!pc.online && state === 'pending' ? <ComputersRow all={[pc]} live={sync.linkState() === 'connected' || !!a.direct} /> : null}
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <Avatar name={a.agent} />
          <T style={[type.heading, { flex: 1 }]}>{`${subjOf(a.agent)} 파일 ${n}개를 ${state === 'applied' ? '고쳤어요' : state === 'pending' ? '고치려 해요' : '고치자고 했어요'}`}</T>
        </View>
        <T style={type.caption}>{`허락한 폴더 ${a.folder} 안에서만 고쳐요`}</T>
        <View style={{ gap: 6 }}>
          {a.files.map((f) => (
            <View key={f.path} style={{ flexDirection: 'row', gap: 10 }}>
              <T style={[type.code, { flexShrink: 1 }]} numberOfLines={1} ellipsizeMode="middle">
                {f.path}
              </T>
              <T style={[type.code, { color: colors.textMuted }]}>{f.created || !f.removed ? `+${f.added}` : `+${f.added} -${f.removed}`}</T>
            </View>
          ))}
        </View>
        {files ? (
          <View style={{ gap: 12 }}>
            {files.map((f) => (
              <View key={f.path} style={{ gap: 4 }}>
                <T style={type.label}>{f.path}</T>
                <ScrollView horizontal style={{ backgroundColor: colors.surface, borderRadius: 8 }} contentContainerStyle={{ padding: 10 }}>
                  <View>
                    {f.lines.map((l, i) => (
                      <T key={i} style={[type.code, { color: (LINE[l.k] || LINE[' '])[1] }]}>
                        {(LINE[l.k] || LINE[' '])[0] + l.s}
                      </T>
                    ))}
                  </View>
                </ScrollView>
                {f.more ? <T style={type.caption}>{f.more}줄이 더 있어요. 컴퓨터에서 모두 볼 수 있어요.</T> : null}
              </View>
            ))}
          </View>
        ) : null}
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {state === 'pending' ? (
            <>
              <Button label="허락하고 고치기" busy={busy === 'approve'} disabled={!pc.online || !!busy} onPress={() => answer('approve')} />
              <Button label={files ? '바뀔 내용 접기' : '바뀔 내용 보기'} kind="secondary" busy={reading} disabled={!pc.online && !files} onPress={view} />
              <Button label="거절" kind="ghost" busy={busy === 'reject'} disabled={!pc.online || !!busy} onPress={() => answer('reject')} />
            </>
          ) : state === 'applied' ? (
            <>
              <Icon name="check" size={18} color={colors.success} />
              <T style={[type.caption, { color: colors.success }]}>{`고쳤어요 · ${at(a.decidedAt)} · 파일 ${n}개`}</T>
              <Button label="되돌리기" kind="ghost" busy={busy === 'revert'} disabled={!pc.online || !!busy} onPress={() => answer('revert')} />
            </>
          ) : verb ? (
            <T style={type.caption}>{`${verb} · ${at(a.decidedAt)}`}</T>
          ) : null}
        </View>
        {error ? <ErrorLine text={error} /> : null}
        <T style={state === 'conflict' ? [type.body, { color: colors.warning }] : type.caption}>{note}</T>
      </Body>
    </Screen>
  );
}
