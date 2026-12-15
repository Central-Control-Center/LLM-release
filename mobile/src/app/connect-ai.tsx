// M01-1 / M01-2 AI 연결: one free key is enough to start.
import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Linking, Pressable, View } from 'react-native';
import { useApp } from '../lib/app';
import { PROVIDERS, checkKey, ProviderError } from '../core/providers';
import { Body, Button, ErrorLine, Field, Header, RadioRow, Screen, T } from '../ui/components';
import { colors, type } from '../ui/theme';

export default function ConnectAi() {
  const params = useLocalSearchParams<{ provider?: string; first?: string }>();
  const { store } = useApp();
  const [pid, setPid] = useState(params.provider && PROVIDERS[params.provider] ? params.provider : 'gemini');
  const p = PROVIDERS[pid];
  const saved = store.getSettings()[p.keyName];
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      const k = key.trim();
      await checkKey(pid, k, store.getSettings());
      await store.saveSettings({ [p.keyName]: k });
      router.back();
    } catch (err: any) {
      setError(err instanceof ProviderError ? err.message : '확인하지 못했어요. 인터넷이 안 될 때도 이렇게 보일 수 있어요. 와이파이나 데이터를 켜고 다시 해 보세요.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen edges={['bottom']}>
      <Header title="AI 연결" sub="하나만 연결해도 대화방을 만들 수 있어요" action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body>
        <View>
          {Object.values(PROVIDERS).map((o) => (
            <RadioRow key={o.id} title={o.label} description={store.getSettings()[o.keyName] ? `연결됨 · ${o.note}` : o.note} selected={pid === o.id} onPress={() => (setPid(o.id), setKey(''), setError(''))} />
          ))}
        </View>
        <Field label={`${p.label} 키`} value={key} onChangeText={setKey} placeholder={saved ? '연결됨 · 바꾸려면 새 키를 붙여 넣어요' : '여기에 붙여 넣기'} secureTextEntry autoComplete="off" textContentType="none" />
        <Pressable onPress={() => Linking.openURL(p.keyUrl)}>
          <T style={[type.label, { color: colors.accentText }]}>키 받는 곳 열기 ({new URL(p.keyUrl).host})</T>
        </Pressable>
        {error ? <ErrorLine text={error} /> : null}
        <T style={type.caption}>키는 휴대폰 보안 저장소(iOS 키체인 · Android Keystore)에만 저장돼요. 우리 서버로 보내지 않고, AI 회사에 직접 보내요.</T>
      </Body>
      <View style={{ padding: 16, gap: 8 }}>
        {saved ? <Button label="연결 끊기" kind="ghost" size="lg" onPress={async () => (await store.saveSettings({ [p.keyName]: null as any }), router.back())} /> : null}
        {error ? <Button label="나중에 하기" kind="secondary" size="lg" onPress={() => router.back()} /> : null}
        <Button label={error ? '다시 확인' : '연결 확인'} size="lg" busy={busy} disabled={!key.trim()} onPress={connect} />
      </View>
    </Screen>
  );
}
