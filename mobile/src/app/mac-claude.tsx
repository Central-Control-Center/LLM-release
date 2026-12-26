// M14 휴대폰에서 Mac의 Claude 로그인 (Figma v0.3.0 M14, M14-1, M14-2).
// The Mac's own Claude Code makes the official login link; the phone opens it, the
// person approves on claude.ai and pastes the one-time code shown after that. The code
// goes straight to the Mac's waiting Claude Code (it only works with the secret that
// process holds) and is not kept here or on the Mac.
import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { Linking, View } from 'react-native';
import { useApp } from '../lib/app';
import type { MacAccount, MacLogin } from '../core/mac';
import { Body, Button, ErrorLine, Field, Header, Screen, T } from '../ui/components';
import { useKeyboardInset } from '../ui/keyboard';
import { colors, type } from '../ui/theme';

const STEPS: [string, string][] = [
  ['공식 로그인 링크 열기', 'Mac의 Claude Code가 만든 링크예요. claude.ai에서 로그인하고 승인을 눌러요.'],
  ['코드 붙여넣기', '승인 뒤 보이는 코드를 복사해서 이 앱에 붙여 넣어요.'],
  ['Mac에서 연결 확인', '코드는 이 Mac의 Claude Code만 쓸 수 있고, 휴대폰과 Mac 어디에도 남기지 않아요.'],
];

export default function MacClaude() {
  const { mac, macStatus } = useApp();
  const [account, setAccount] = useState<MacAccount | null | undefined>(undefined);
  const [login, setLogin] = useState<MacLogin | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const opened = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyboard = useKeyboardInset();

  const load = useCallback(async () => {
    if (!mac) return;
    try {
      setAccount(await mac.claudeAccount());
      setError('');
    } catch (err: any) {
      setError(err.message);
    }
  }, [mac]);
  useEffect(() => {
    load();
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [load]);

  // Follow the Mac's login until it is done; open the link the first time it appears.
  const poll = useCallback(async () => {
    if (!mac) return;
    if (timer.current) clearTimeout(timer.current);
    try {
      const s = await mac.claudeLogin();
      setLogin(s);
      if (s.step === 'browser' && s.url && opened.current !== s.url) {
        opened.current = s.url;
        Linking.openURL(s.url).catch(() => {});
      }
      if (s.step === 'done') return load();
      if (s.step === 'error' || s.step === 'idle') return;
    } catch (err: any) {
      setError(err.message);
    }
    timer.current = setTimeout(poll, 1500);
  }, [mac, load]);

  const start = async () => {
    if (!mac) return;
    setBusy(true);
    setError('');
    opened.current = '';
    try {
      setLogin(await mac.startClaudeLogin());
      poll();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    if (!mac || !code.trim()) return;
    setBusy(true);
    setError('');
    try {
      setLogin(await mac.sendClaudeCode(code.trim()));
      setCode('');
      poll();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const close = () => {
    if (mac && login && ['install', 'browser', 'check'].includes(login.step)) mac.cancelClaudeLogin().catch(() => {});
    router.back();
  };

  const name = macStatus.name || 'Mac';
  const offline = macStatus.state !== 'connected' && !account;
  const done = login?.step === 'done' || (!login && account?.status === 'ready');
  const waiting = login && ['install', 'browser', 'check'].includes(login.step);
  const pasting = !offline && account !== null && login?.step === 'browser' && !!login.url;
  const at = pasting ? (login?.codeSent ? 2 : 1) : login?.step === 'check' ? 2 : 0;

  return (
    <Screen edges={['bottom']}>
      <Header title="Claude 로그인" sub={`${name}의 Claude Code`} action="x" actionLabel="닫기" onAction={close} />
      <Body>
        {account === null ? (
          <T style={type.caption}>이 Mac의 앱이 아직 휴대폰 로그인을 몰라요. Mac 앱을 최신 버전으로 바꿔 주세요.</T>
        ) : offline ? (
          <>
            <T style={[type.bodyStrong, { color: colors.warning }]}>Mac이 꺼져 있어요</T>
            <T style={type.caption}>Mac이 켜지면 이어서 할 수 있어요. 그동안 다른 AI가 답해요.</T>
          </>
        ) : done ? (
          <>
            <T style={[type.bodyStrong, { color: colors.success }]}>Mac의 Claude가 연결돼 있어요</T>
            <T style={type.caption}>{`${account?.plan ? `${account.plan} 구독 · ` : ''}모델 ${modelName(account?.model)}. 쉬고 있던 방에서 Claude가 다시 답해요.`}</T>
          </>
        ) : (
          <>
            <T style={[type.bodyStrong, { color: colors.warning }]}>{account?.expired ? 'Mac의 Claude 로그인이 끝났어요' : 'Mac의 Claude가 로그인되어 있지 않아요'}</T>
            <T style={type.caption}>Mac은 켜져 있어요. 휴대폰에서 로그인할 수 있어요.</T>
            <View style={{ marginTop: 16 }}>
              {STEPS.map(([title, desc], i) => (
                <View key={title} style={{ flexDirection: 'row', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
                  <T style={[type.bodyStrong, { color: i < at ? colors.success : i === at ? colors.accentText : colors.textMuted, width: 14 }]}>{i < at ? '✓' : String(i + 1)}</T>
                  <View style={{ flex: 1, gap: 2 }}>
                    <T style={type.bodyStrong}>{title}</T>
                    <T style={type.caption}>{desc}</T>
                  </View>
                </View>
              ))}
            </View>
            {login?.step === 'error' ? (
              <ErrorLine text={login.error} />
            ) : login?.installing ? (
              <T style={type.caption}>Mac에 Claude Code가 없어서 먼저 공식 설치 파일로 설치하고 있어요.</T>
            ) : null}
          </>
        )}
        {error && !pasting ?<ErrorLine text={error} /> : null}
      </Body>
      <View style={{ padding: 16, gap: 8, marginBottom: keyboard }}>
        {/* The code field sits with the buttons: below the steps it was cut off on small phones. */}
        {pasting ? (
          <View style={{ gap: 8, marginBottom: 4 }}>
            <Field label="승인 뒤 보인 코드" value={code} onChangeText={setCode} placeholder="코드 붙여넣기" autoCapitalize="none" autoCorrect={false} />
            {login?.error ? <ErrorLine text={login.error} /> : null}
            {error ? <ErrorLine text={error} /> : null}
          </View>
        ) : null}
        {done || offline || account === null ? (
          <Button label="닫기" kind="secondary" size="lg" onPress={() => router.back()} />
        ) : pasting ? (
          <>
            <Button label={login?.codeSent ? '확인하는 중' : 'Mac으로 보내기'} size="lg" busy={busy || !!login?.codeSent} disabled={!code.trim()} onPress={send} />
            <Button label="링크 다시 열기" kind="ghost" size="lg" onPress={() => login?.url && Linking.openURL(login.url)} />
          </>
        ) : (
          <Button label={waiting ? '링크를 준비하는 중' : '로그인 링크 열기'} size="lg" busy={busy || !!waiting} onPress={start} />
        )}
        {!done && !offline && account !== null && !pasting ? <T style={type.caption}>Anthropic의 공식 승인 화면이 열려요. 이 앱은 비밀번호를 보지 않아요.</T> : null}
      </View>
    </Screen>
  );
}

const modelName = (id?: string) => ({ haiku: 'Haiku', sonnet: 'Sonnet (추천)', opus: 'Opus' }[id || ''] || id || 'Claude Code 기본');
