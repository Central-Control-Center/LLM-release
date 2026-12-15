// M07-2 맥 연결: the 6-digit number from the Mac menu › 휴대폰 연결.
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useApp } from '../lib/app';
import { Body, Button, ErrorLine, Field, Header, Screen, T } from '../ui/components';
import { type } from '../ui/theme';

export default function MacPair() {
  const { pair } = useApp();
  const [address, setAddress] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await pair(address, code);
      router.back();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen edges={['bottom']}>
      <Header title="맥 연결" sub="맥 메뉴 › 휴대폰 연결에 나온 주소와 숫자" action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body>
        <Field label="맥 주소" value={address} onChangeText={setAddress} placeholder="192.168.0.12:4317" keyboardType="url" />
        <Field label="연결 번호 6자리" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} placeholder="000000" keyboardType="number-pad" style={{ fontSize: 22, letterSpacing: 4 }} />
        {error ? <ErrorLine text={error} /> : null}
        <T style={type.caption}>같은 Wi-Fi나 Tailscale에서만 연결돼요. 연결되면 세션 실시간 상태, 내 차례, 작업 보드, 파일 고치기 허락을 휴대폰에서 볼 수 있어요. 대화방은 맥 없이도 써요.</T>
      </Body>
      <View style={{ padding: 16 }}>
        <Button label="연결" size="lg" busy={busy} disabled={!address.trim() || code.length !== 6} onPress={go} />
      </View>
    </Screen>
  );
}
