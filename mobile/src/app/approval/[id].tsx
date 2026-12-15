// M06-1 파일 고치기 허락: the Mac does the edit; the phone only shows and decides.
import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useApp, ago } from '../../lib/app';
import { Body, Button, ErrorLine, Header, Screen, T } from '../../ui/components';
import { colors, type } from '../../ui/theme';

export default function ApprovalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { inbox, mac, refreshMac } = useApp();
  const a = inbox?.approvals.find((x) => x.id === id);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  if (!a || !mac) {
    return (
      <Screen>
        <Header title="파일 고치기 허락" sub="이미 처리했거나 맥과 연결이 끊겼어요" action="x" onAction={() => router.back()} />
      </Screen>
    );
  }
  const decide = async (d: 'approve' | 'reject' | 'revert') => {
    setBusy(d);
    setError('');
    try {
      await mac.decide(a.id, d);
      await refreshMac();
      router.back();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(null);
    }
  };
  const state = a.state || 'pending';
  return (
    <Screen edges={['bottom']}>
      <Header title="파일 고치기 허락" sub={`${a.roomTitle} · ${a.folder}`} action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body>
        <T style={type.heading}>{`${a.agent}가 파일 ${a.files.length}개를 고치려 해요`}</T>
        <T style={type.caption}>{`허락한 폴더 ${a.folder} 안에서만 고쳐요 · ${ago(a.createdAt)}`}</T>
        <View style={{ gap: 6 }}>
          {a.files.map((f) => (
            <View key={f.path} style={{ flexDirection: 'row', gap: 10 }}>
              <T style={[type.code, { flex: 1 }]} numberOfLines={1}>
                {f.path}
              </T>
              <T style={[type.code, { color: colors.success }]}>+{f.added}</T>
              <T style={[type.code, { color: colors.danger }]}>-{f.removed}</T>
            </View>
          ))}
        </View>
        {error ? <ErrorLine text={error} /> : null}
        <T style={type.caption}>허락하면 맥에서 고쳐요. 휴대폰은 바뀐 내용만 보여 줘요. 고친 뒤에도 맥이나 여기서 되돌릴 수 있어요.</T>
      </Body>
      <View style={{ padding: 16, gap: 8 }}>
        {state === 'pending' ? (
          <>
            <Button label="거절" kind="ghost" size="lg" busy={busy === 'reject'} onPress={() => decide('reject')} />
            <Button label="허락하고 고치기" size="lg" busy={busy === 'approve'} onPress={() => decide('approve')} />
          </>
        ) : state === 'applied' ? (
          <Button label="되돌리기" kind="secondary" size="lg" busy={busy === 'revert'} onPress={() => decide('revert')} />
        ) : null}
      </View>
    </Screen>
  );
}
