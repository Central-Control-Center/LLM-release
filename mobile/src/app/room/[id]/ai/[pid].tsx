// M08-1 AI 한 명 바꾸기 (Figma v0.3.0): nickname, 역할/성격 (M12-1), role, 진행 방식, bell.
// No ranks: roles are 진행 담당 · 공동 진행 담당 · 작업자 · 검토자 (same as the Mac).
import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { goBack } from '../../../../ui/nav';
import { useApp } from '../../../../lib/app';
import { routeLabel } from '../../../../core/answer';
import { aiInstructionFor, llmNameOf, providerLabel, roleOf, ruleLines, withRole, type RoomRole } from '../../../../core/rooms';
import { View } from 'react-native';
import { Body, Button, Field, Header, RadioRow, Screen, SectionLabel, T, ToggleRow } from '../../../../ui/components';
import { colors, type } from '../../../../ui/theme';

const ROLES: [RoomRole, string, string][] = [
  ['lead', '진행 담당', '일을 나누고 마지막 답을 정리해요'],
  ['colead', '공동 진행 담당', '진행 담당과 요청마다 번갈아 맡아요'],
  ['worker', '작업자', '맡은 일을 해요'],
  ['reviewer', '검토자', '끝난 결과를 다시 확인해요'],
];

export default function AiEdit() {
  const { id, pid } = useLocalSearchParams<{ id: string; pid: string }>();
  const { store, answerer } = useApp();
  const room = store.getRoom(id);
  const p = room?.participants.find((x) => x.id === pid);
  const [name, setName] = useState(p?.name || '');
  const [role, setRole] = useState<RoomRole>(room && p ? roleOf(room, p) : 'worker');
  const [autonomy, setAutonomy] = useState<'auto' | 'ask'>(p?.autonomy === 'ask' ? 'ask' : 'auto');
  const [bell, setBell] = useState(!p?.muted);
  const [persona, setPersona] = useState(p?.persona || '');
  if (!room || !p) return null;
  const llm = p.llm || llmNameOf(p);
  const shown = name.trim() || llm;
  const own = aiInstructionFor(p, store.getSettings());

  const save = async () => {
    const next = { ...room, ...withRole(room, p.id, role) };
    next.participants = next.participants.map((x) => (x.id === p.id ? { ...x, name: shown.slice(0, 40), llm, autonomy, muted: !bell, persona: persona.trim().slice(0, 300) } : x));
    await store.saveRoom(next);
    goBack(`/room/${id}`);
  };

  return (
    <Screen edges={['bottom']}>
      <Header title={shown} sub={`${llm} · ${providerLabel(p.provider)} · ${routeLabel(answerer, p.provider, store.getSettings())}`} />
      <Body style={{ gap: 4 }}>
        <SectionLabel>부를 이름</SectionLabel>
        <Field value={name} onChangeText={setName} placeholder={llm} maxLength={40} />
        <T style={type.caption}>{`비우면 LLM 이름(${llm})으로 불러요. 방에서는 "${shown === llm ? llm : `${shown} · ${llm}`}"로 보여요.`}</T>
        <SectionLabel>역할/성격 · 이 방에서만</SectionLabel>
        <Field value={persona} onChangeText={setPersona} multiline maxLength={300} placeholder="예) 숫자와 날짜를 끝까지 다시 확인하는 꼼꼼한 검토자" style={{ minHeight: 72, textAlignVertical: 'top' }} />
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
          <T style={[type.caption, { flex: 1 }]}>{own ? `${llm} 기본 지침(${ruleLines(own).length}줄) 위에 더해져요. 겹치면 이 칸이 이겨요.` : `${llm} 기본 지침 위에 더해져요. 겹치면 이 칸이 이겨요.`}</T>
          <T style={[type.caption, { color: colors.accentText }]} onPress={() => router.push({ pathname: '/instructions/ai', params: { name: llm } })}>
            기본 지침 보기 ›
          </T>
        </View>
        <SectionLabel>역할</SectionLabel>
        {ROLES.map(([k, t, d]) => (
          <RadioRow key={k} title={t} description={d} selected={role === k} onPress={() => setRole(k)} />
        ))}
        <SectionLabel>진행 방식</SectionLabel>
        <RadioRow title="혼자 진행" description="정한 범위 안의 일과 오류 고치기는 묻지 않고 끝까지 해요" selected={autonomy === 'auto'} onPress={() => setAutonomy('auto')} />
        <RadioRow title="물어보고 진행" description="단계마다 할 일을 먼저 말하고 내 확인을 받아요" selected={autonomy === 'ask'} onPress={() => setAutonomy('ask')} />
        <SectionLabel>알림</SectionLabel>
        <ToggleRow title="이 AI 글이 오면 알려 주기" value={bell} onChange={setBell} />
        <Button label="저장" size="lg" onPress={save} style={{ marginTop: 16 }} />
      </Body>
    </Screen>
  );
}
