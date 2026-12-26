// M23-1 설정 › 알림, M23-2 휴대폰 설정에서 막혀 있을 때
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { router } from 'expo-router';
import { useApp } from '../lib/app';
import type { PushKind } from '../lib/push';
import { Body, Button, Header, ListRow, Screen, SectionLabel, T, ToggleRow } from '../ui/components';
import { colors, type } from '../ui/theme';

const KINDS: [PushKind, string, string][] = [
  ['approval', '승인이 필요할 때', '파일 고치기, 결제처럼 나에게 묻는 일'],
  ['waiting', 'AI가 내 답을 기다릴 때', '대화방과 세션의 질문'],
  ['done', '맡긴 일이 끝났을 때', '실패하거나 멈췄을 때도 알려요.'],
];

export default function NotificationsScreen() {
  const { push, sync } = useApp();
  const [busy, setBusy] = useState(false);
  const s = push.state;
  const on = s.on && !s.blocked;
  const phone = Platform.OS === 'ios' ? '아이폰' : '안드로이드';
  const change = async (v: boolean) => {
    setBusy(true);
    try {
      await (v ? push.turnOn() : push.turnOff());
    } catch {
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen edges={['bottom']}>
      <Header title="알림" sub={`${phone} · ${s.blocked ? '막혀 있음' : on ? '켜져 있음' : '꺼져 있음'}`} />
      <Body style={{ gap: 2 }}>
        {!sync.signedIn ? (
          <ListRow title="동기화 계정" meta="로그인하면 컴퓨터에서 생긴 일을 이 휴대폰에 알려 드려요" metaColor={colors.accentText} onPress={() => router.push('/sync-login')} />
        ) : null}
        {s.blocked ? (
          <View style={{ gap: 8, paddingBottom: 12, alignItems: 'flex-start' }}>
            <T style={[type.label, { color: colors.warning }]}>휴대폰 설정에서 알림이 꺼져 있어요</T>
            <Button label="휴대폰 설정 열기" kind="secondary" onPress={() => push.openSettings()} />
          </View>
        ) : null}
        <ToggleRow title="이 휴대폰에서 알림 받기" meta="앱을 꺼 두거나 집 밖에 있어도 와요." value={on} onChange={change} disabled={busy || s.blocked || !sync.signedIn} />
        {on && s.problem ? (
          <T style={[type.caption, { color: colors.warning }]}>{s.problem === 'app' ? '이 앱에서는 아직 알림을 받을 수 없어요. 앱을 새 버전으로 바꾸면 다시 해 볼게요.' : '아직 알림을 보낼 준비가 되지 않았어요. 준비되면 저절로 켜져요.'}</T>
        ) : null}
        <View style={{ opacity: on ? 1 : 0.5 }}>
          <SectionLabel>언제 알릴까요</SectionLabel>
          {KINDS.map(([k, title, meta]) => (
            <ToggleRow key={k} title={title} meta={meta} value={s.kinds[k]} onChange={(v) => push.setKind(k, v)} disabled={!on} />
          ))}
          <SectionLabel>방해하지 않기</SectionLabel>
          <ToggleRow title="조용한 시간" meta="밤 11시부터 아침 8시까지 모아 뒀다가 알려요." value={s.quiet} onChange={(v) => push.setQuiet(v)} disabled={!on} />
        </View>
        <T style={[type.caption, { marginTop: 12 }]}>알림에는 "승인할 일이 있어요"처럼만 보여요. 대화 내용과 파일 이름은 보내지 않아요.</T>
      </Body>
    </Screen>
  );
}
