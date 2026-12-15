// M07-1 동기화 로그인 (docs/sync-protocol.md): the password never leaves the phone.
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useApp } from '../lib/app';
import { Body, Button, ErrorLine, Field, Header, Screen, T } from '../ui/components';
import { type } from '../ui/theme';

export default function SyncLogin() {
  const { sync } = useApp();
  const [server, setServer] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    setError('');
    try {
      await sync.logIn({ server: server.trim(), username: username.trim(), password });
      sync.start();
      router.back();
    } catch (err: any) {
      setError(err.status === 401 ? '아이디나 비밀번호가 맞지 않아요' : err.status === 429 ? '여러 번 틀려서 잠시 막혔어요. 조금 뒤에 다시 해 주세요' : /Network request failed|fetch failed/i.test(err.message) ? '동기화 서버에 닿지 않아요. 주소와 Wi-Fi(또는 Tailscale)를 확인해 주세요' : err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Screen edges={['bottom']}>
      <Header title="동기화 로그인" sub="맥에서 쓰던 대화방과 기록을 가져와요" action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body>
        <Field label="동기화 서버 주소" value={server} onChangeText={setServer} placeholder="https://my-mac.tail1234.ts.net:4318" keyboardType="url" />
        <Field label="아이디" value={username} onChangeText={setUsername} placeholder="맥에서 만든 아이디" />
        <Field label="비밀번호" value={password} onChangeText={setPassword} secureTextEntry placeholder="10자 이상" />
        {error ? <ErrorLine text={error} /> : null}
        <T style={type.caption}>비밀번호는 서버로 보내지 않아요. 휴대폰에서 열쇠를 만들어 대화를 암호화하고, 서버는 잠긴 상자만 보관해요. 처음 받을 때 기기 성능에 따라 몇 초 걸릴 수 있어요. 계정은 맥 앱의 설정 › 동기화에서 만들어요.</T>
      </Body>
      <View style={{ padding: 16 }}>
        <Button label="로그인" size="lg" busy={busy} disabled={!server.trim() || !username.trim() || !password} onPress={go} />
      </View>
    </Screen>
  );
}
