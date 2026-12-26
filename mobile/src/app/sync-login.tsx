// M17 동기화 로그인 (docs/sync-protocol.md): the password never leaves the phone, and the
// hub's address is built in. An own relay is still possible under "직접 띄운 서버 쓰기".
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { useApp } from '../lib/app';
import { Body, Button, ErrorLine, Field, Header, ListRow, Screen, T } from '../ui/components';
import { Icon } from '../ui/icons';
import { colors, type } from '../ui/theme';

export default function SyncLogin() {
  const { sync } = useApp();
  // Signed out by the server: same id and server again, only the password is asked.
  const [before] = useState(() => { const i = sync.info(); return i.signedIn && i.expired ? i : null; });
  const [own, setOwn] = useState(!!before?.ownServer);
  const [server, setServer] = useState(before?.ownServer ? before.server.replace(/\/$/, '') : '');
  const [invite, setInvite] = useState('');
  const [username, setUsername] = useState(before?.username || '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'' | 'login' | 'signup'>('');
  const [error, setError] = useState('');
  const [wrong, setWrong] = useState(false);
  const ready = !!username.trim() && !!password && (!own || !!server.trim());

  const go = async (action: 'login' | 'signup') => {
    setBusy(action);
    setError('');
    setWrong(false);
    try {
      const o = { server: own ? server.trim() : undefined, username: username.trim(), password };
      await (action === 'signup' ? sync.signUp({ ...o, invite: own ? invite.trim() : undefined }) : sync.logIn(o));
      sync.start();
      if (sync.offeredKeys().length) router.replace('/sync-keys');
      else router.back();
    } catch (err: any) {
      setWrong(err.status === 401);
      setError(
        err.status === 401 ? '아이디나 비밀번호가 맞지 않아요.'
        : err.status === 409 ? '이미 있는 아이디예요. 다른 아이디를 쓰거나 로그인해 주세요.'
        : err.status === 429 ? '여러 번 틀려서 잠시 막혔어요. 조금 뒤에 다시 해 주세요.'
        : /Network request failed|fetch failed/i.test(err.message) ? (own ? '이 서버에 닿지 않아요. 주소와 Wi-Fi(또는 Tailscale)를 확인해 주세요.' : '허브에 닿지 않아요. 인터넷 연결을 확인하고 다시 해 주세요.')
        : err.message,
      );
    } finally {
      setBusy('');
    }
  };
  return (
    <Screen edges={['bottom']}>
      <Header title="동기화 로그인" sub="컴퓨터가 꺼져 있어도 대화를 이어가요" action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body>
        {own ? <Field label="서버 주소" value={server} onChangeText={setServer} placeholder="https://my-mac.tail1234.ts.net:4318" keyboardType="url" /> : null}
        <Field label="아이디" value={username} onChangeText={setUsername} placeholder="컴퓨터에서 쓰는 아이디" textContentType="username" autoComplete="username" />
        <Field label="비밀번호" value={password} onChangeText={setPassword} secureTextEntry returnKeyType="go" onSubmitEditing={() => ready && !busy && go('login')} placeholder="10자 이상" textContentType="password" autoComplete="password" />
        {own ? <Field label="초대 코드 (두 번째 계정부터)" value={invite} onChangeText={setInvite} placeholder="서버를 띄운 사람에게 받아요" /> : null}
        {error ? <ErrorLine text={error} /> : null}
        <T style={type.caption}>
          {wrong
            ? '컴퓨터에서 쓰는 아이디와 비밀번호를 그대로 넣어 주세요. 처음이라면 새 계정을 만들면 돼요.'
            : '대화는 휴대폰에서 잠근 뒤에 보내고, 허브는 잠긴 상자만 보관해요. 비밀번호를 잊으면 되찾을 수 없어요.'}
        </T>
        {/* Inside the scroll, so the keyboard never covers them. */}
        <View style={{ gap: 8 }}>
          <Button label={own ? '이 서버로 로그인' : wrong ? '다시 로그인' : '로그인'} size="lg" busy={busy === 'login'} disabled={!ready || !!busy} onPress={() => go('login')} />
          <Button label="새 계정 만들기" kind="secondary" size="lg" busy={busy === 'signup'} disabled={!ready || !!busy} onPress={() => go('signup')} />
        </View>
        <ListRow
          title={own ? '기본 허브로 돌아가기' : '직접 띄운 서버 쓰기'}
          meta={own ? '이 서버가 꺼지면 동기화도 멈춰요' : '내 서버를 저장소로 쓸 때만'}
          onPress={() => setOwn(!own)}
          right={<Icon name="chevron" size={16} color={colors.textMuted} rotate={own ? 180 : 0} />}
        />
      </Body>
    </Screen>
  );
}
