// M17-1 맥에서 쓰던 AI: take the keys the computer sent, so those AIs answer from this phone too.
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useApp } from '../lib/app';
import { PROVIDERS } from '../core/providers';
import { Body, Button, Header, Screen, T, ToggleRow } from '../ui/components';
import { type } from '../ui/theme';

export default function SyncKeys() {
  const { sync } = useApp();
  const [offered] = useState(() => Object.values(PROVIDERS).filter((p) => sync.offeredKeys().includes(p.keyName)));
  const [on, setOn] = useState<Record<string, boolean>>(Object.fromEntries(offered.map((p) => [p.keyName, true])));
  const [busy, setBusy] = useState(false);
  const picked = offered.filter((p) => on[p.keyName]);
  const take = async () => {
    setBusy(true);
    const had = sync.options.secrets ? sync.options.secretKeys || [] : [];
    await sync.setOptions({ secrets: true, secretKeys: [...had, ...picked.map((p) => p.keyName)] }).catch(() => {});
    router.back();
  };
  return (
    <Screen edges={['bottom']}>
      <Header title="컴퓨터에서 쓰던 AI" sub="컴퓨터가 보낸 키를 받으면 휴대폰에서도 답해요" action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body style={{ gap: 2 }}>
        {offered.map((p) => (
          <ToggleRow key={p.id} title={p.label} meta={p.free ? '무료' : '유료 · 휴대폰에서 쓴 만큼도 결제돼요'} value={!!on[p.keyName]} onChange={(v) => setOn({ ...on, [p.keyName]: v })} />
        ))}
        {!offered.length ? <T style={type.body}>받을 키가 없어요. 컴퓨터의 설정 › 계정 · 기기 동기화에서 보낼 키를 고를 수 있어요.</T> : null}
        <T style={[type.caption, { marginTop: 12 }]}>받은 키는 휴대폰 보안 저장소에만 둬요. 언제든 설정에서 지울 수 있어요.</T>
      </Body>
      <View style={{ padding: 16, gap: 8 }}>
        <Button label={`키 ${picked.length}개 받기`} size="lg" busy={busy} disabled={!picked.length} onPress={take} />
        <Button label="나중에" kind="secondary" size="lg" onPress={() => router.back()} />
      </View>
    </Screen>
  );
}
