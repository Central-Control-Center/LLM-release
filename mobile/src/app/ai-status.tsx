// M21 AI 상태: which AI answers from where, live (Figma v0.3.0 M21, M21-1..3).
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { Alert } from 'react-native';
import { ago, useApp } from '../lib/app';
import { COMPUTER_NAMES as NAME, isComputerAi, shortPc, API_TWIN, type Why } from '../core/answer';
import { connectedProviders, keyFor, PROVIDERS } from '../core/providers';
import { byOf, subjOf } from '../core/korean';
import { Body, Button, Header, Screen, SectionLabel, StateRow, ToggleRow } from '../ui/components';
import { colors } from '../ui/theme';

const BECAUSE: Partial<Record<Why, string>> = { limit: '구독 한도를 다 썼어요.', 'turned-off': '컴퓨터에서 휴대폰 질문에 답하기를 꺼 두었어요.', missing: '컴퓨터에 연결되어 있지 않아요.' };

export default function AiStatus() {
  const { answerer, store, macStatus, setAutoApi, sync } = useApp();
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30000); // "3분 전"
    return () => clearInterval(t);
  }, []);
  const s = store.getSettings();
  const pcs = answerer.computers();
  const pc = pcs[0];
  const short = pc ? shortPc(pc.name) : '';
  const linked = sync.linkState() === 'connected';

  // Every computer AI a computer told us about, plus the ones rooms on this phone use.
  const ids = new Set<string>();
  for (const d of pcs) for (const a of d.status?.ais || []) if (isComputerAi(a.id)) ids.add(a.id);
  if (pc) for (const r of store.listRooms()) for (const p of r.participants) if (p.enabled && isComputerAi(p.provider)) ids.add(p.provider);
  let relogin = '';
  const rows = Object.keys(NAME).filter((id) => ids.has(id)).map((id) => {
    const name = NAME[id];
    const r = answerer.route(id, s);
    const why = r.kind === 'api' || r.kind === 'wait' ? r.why : undefined;
    if (r.kind === 'computer') return { id, title: name, state: `${byOf(shortPc(r.device.name))} 답해요`, color: colors.success, meta: id === 'ollama' ? '컴퓨터에 있는 모델이라 요금이 없어요.' : '구독으로 답해서 API 요금이 없어요.' };
    if (why === 'login') {
      if (id === 'claude-cli') relogin = name;
      return { id, title: name, state: '다시 로그인 필요', color: colors.warning, meta: `${short}의 ${name} 로그인이 끝났어요.${r.kind === 'api' ? ' 지금은 API로 답해요.' : id === 'claude-cli' ? '' : ' 컴퓨터에서 다시 로그인해 주세요.'}` };
    }
    if (r.kind === 'api') return { id, title: name, state: 'API로 답해요', color: colors.accentText, meta: BECAUSE[r.why] ? `${BECAUSE[r.why]} 풀리면 다시 구독으로 답해요.` : `${subjOf(short || '컴퓨터')} 켜지면 다시 구독으로 답해요.` };
    const twin = PROVIDERS[API_TWIN[id]];
    const state = why === 'limit' ? '한도가 돌아오길 기다리는 중' : `${short || '컴퓨터'} 기다리는 중`;
    return { id, title: name, state, color: colors.warning, meta: twin && !keyFor(twin.id, s) ? `${twin.label} 키를 연결하면 지금도 답해요.` : BECAUSE[why!] || '컴퓨터가 켜지면 답해요.', provider: twin && !keyFor(twin.id, s) ? twin.id : undefined };
  });

  // A key the AI company refused the last time it was used.
  const badKey = (id: string) => {
    let last: any;
    for (const r of store.listRooms()) for (const m of r.messages) if (m.author.type === 'agent' && m.author.provider === id && (!last || m.createdAt > last.createdAt)) last = m;
    return !!last?.error && last.errorKind === 'key';
  };
  const phone = connectedProviders(s);

  return (
    <Screen edges={['bottom']}>
      <Header title="AI 상태" sub={!pc ? (phone.length ? '지금은 휴대폰에서 바로 답하는 AI만 있어요' : '아직 연결한 AI가 없어요') : linked ? `${short} ${pc.online ? '켜져 있음' : '꺼짐'} · 바뀌면 바로 보여요` : '허브에 연결하는 중 · 마지막으로 본 상태예요'} />
      <Body style={{ gap: 2 }}>
        <SectionLabel>컴퓨터</SectionLabel>
        {pcs.length ? (
          pcs.map((d) => (
            <StateRow
              key={d.id}
              title={d.name.replace(/\.local$/, '')}
              state={d.online ? '켜져 있음' : '꺼짐'}
              stateColor={d.online ? colors.success : colors.warning}
              meta={d.online ? (d.status?.answer === false ? '휴대폰 질문에 답하지 않게 되어 있어요.' : `이 ${shortPc(d.name)}에 로그인한 AI가 휴대폰에서도 답해요.`) : `${d.lastSeenAt ? `${ago(d.lastSeenAt)}까지 켜져 있었어요. ` : ''}잠자기여도 꺼짐으로 보여요.`}
            />
          ))
        ) : (
          <StateRow title="연결한 컴퓨터" state="없음" stateColor={colors.textMuted} meta="컴퓨터에 앱을 깔고 같은 아이디로 로그인하면 Claude와 ChatGPT 구독도 휴대폰에서 답해요." onPress={sync.signedIn ? undefined : () => router.push('/sync-login')} />
        )}

        <SectionLabel>AI</SectionLabel>
        {rows.map((r) => (
          <StateRow key={r.id} title={r.title} state={r.state} stateColor={r.color} meta={r.meta} onPress={r.provider ? () => router.push(`/connect-ai?provider=${r.provider}`) : undefined} />
        ))}
        {phone.map((p) => {
          const bad = badKey(p.id);
          return (
            <StateRow
              key={p.id}
              title={ids.size && API_TWIN['claude-cli'] === p.id ? p.label : p.label.replace(/ API$/, '')}
              state={bad ? '키 확인 필요' : '휴대폰에서 바로'}
              stateColor={bad ? colors.warning : colors.success}
              meta={bad ? '키가 맞지 않아요. 눌러서 다시 넣어 주세요.' : pc ? `${subjOf(short)} 꺼져 있어도 답해요.` : p.free ? '무료 키로 답해요.' : '내 키로 답해요.'}
              onPress={() => router.push(`/connect-ai?provider=${p.id}`)}
            />
          );
        })}
        {!rows.length && !phone.length ? <StateRow title="연결한 AI" state="없음" stateColor={colors.textMuted} meta="무료 키 하나면 바로 대화할 수 있어요. 눌러서 연결해 주세요." onPress={() => router.push('/connect-ai')} /> : null}

        {pc ? (
          <>
            <SectionLabel>구독으로 못 답할 때</SectionLabel>
            <ToggleRow title="API로 이어서 답하기" meta="컴퓨터 꺼짐, 로그인 끝남, 한도 소진 때 자동으로" value={answerer.autoApi} onChange={setAutoApi} />
          </>
        ) : null}
        {relogin ? (
          <Button
            label={`${relogin} 다시 로그인`}
            size="lg"
            style={{ marginTop: 16 }}
            onPress={() =>
              macStatus.state === 'connected'
                ? router.push('/mac-claude')
                : Alert.alert('컴퓨터에서 로그인해 주세요', `${short}의 설정 › AI 연결에서 Claude에 다시 로그인하면 돼요. 휴대폰에서 하려면 같은 Wi-Fi에서 맥 연결을 먼저 해 주세요.`, [{ text: '닫기', style: 'cancel' }, { text: '맥 연결', onPress: () => router.push('/mac-pair') }])
            }
          />
        ) : null}
      </Body>
    </Screen>
  );
}
