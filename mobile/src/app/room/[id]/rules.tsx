// Room rules (every AI follows them in every answer) and lead rules (only the lead gets them).
// Figma v0.3.0 frame 14-1; same limits and wording as the desktop dialog.
// M12: this room's exceptions to 내 기본 지침 and the AI별 기본 지침 switch (desktop 27).
import { useLocalSearchParams } from 'expo-router';
import { goBack } from '../../../ui/nav';
import { useState } from 'react';
import { View } from 'react-native';
import { useApp } from '../../../lib/app';
import { chat } from '../../../core/providers';
import { aiInstructionFor, cleanRules, DEFAULT_LEAD_RULES, draftRules, LEAD_RULES_MAX, RULES_MAX, ruleLines } from '../../../core/rooms';
import { Body, Button, ErrorLine, Field, Header, RadioRow, Screen, T, ToggleRow } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';

export default function Rules() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store, runner } = useApp();
  const room = store.getRoom(id);
  const [rules, setRules] = useState(room?.rules || '');
  const [leadRules, setLeadRules] = useState(typeof room?.leadRules === 'string' ? room.leadRules : DEFAULT_LEAD_RULES);
  const [mode, setMode] = useState<'follow' | 'some' | 'off'>(room?.instructionsMode || 'follow');
  const [skip, setSkip] = useState<string[]>(room?.instructionsSkip || []);
  const [aiOn, setAiOn] = useState(room?.aiInstructions !== false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!room) return null;

  const draft = async () => {
    setBusy(true);
    setError('');
    try {
      setRules(await draftRules(room, (provider, req) => chat(provider, req, store.getSettings())));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const next = {
      rules: cleanRules(rules, RULES_MAX),
      leadRules: cleanRules(leadRules, LEAD_RULES_MAX),
      instructionsMode: mode === 'follow' ? undefined : mode,
      instructionsSkip: mode === 'some' && skip.length ? skip : undefined,
      aiInstructions: aiOn ? undefined : false,
    };
    const changed = [next.rules !== (room.rules || '') && '방 규칙', next.leadRules !== (room.leadRules || '') && '진행 지침'].filter(Boolean) as string[];
    await store.saveRoom({ ...room, ...next });
    // Same note as the desktop app, only once the conversation has started.
    if (changed.length && room.messages.length) {
      const what = changed.join('과 ');
      const empty = changed.every((k) => !(k === '방 규칙' ? next.rules : next.leadRules));
      await runner.addSystem(room.id, empty ? `${what}을 비웠어요.` : `${what}을 바꿨어요. 다음 답부터 ${changed.includes('방 규칙') ? '모든 AI가' : '진행 담당이'} 따라요.`);
    }
    goBack(`/room/${id}`);
  };

  const settings = store.getSettings();
  const mine = ruleLines(settings.INSTRUCTIONS);
  const withOwn = [...new Set(room.participants.filter((p) => aiInstructionFor(p, settings)).map((p) => p.llm || p.name))];
  const count = (t: string, max: number) => `${t.length.toLocaleString()} / ${max.toLocaleString()}자`;
  return (
    <Screen edges={['bottom']}>
      <Header title="방 규칙과 진행 지침" sub={room.title} action="x" actionLabel="닫기" onAction={() => goBack(`/room/${id}`)} />
      <Body style={{ gap: 20 }}>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <T style={type.label}>방 규칙</T>
            <T style={[type.caption, { color: colors.textMuted }]}>{count(rules, RULES_MAX)}</T>
          </View>
          <T style={[type.caption, { color: colors.textMuted }]}>이 방의 모든 AI가 답할 때마다 지켜요. 한 줄에 하나씩 쓰세요.</T>
          <Field value={rules} onChangeText={(t) => setRules(t.slice(0, RULES_MAX))} multiline placeholder={'예) 결론부터 세 줄로 쓰기\n숫자는 출처와 함께 쓰기'} style={{ minHeight: 140, textAlignVertical: 'top' }} />
          <Button label="AI에게 초안 받기" kind="secondary" busy={busy} onPress={draft} style={{ alignSelf: 'flex-start' }} />
        </View>
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
            <T style={type.label}>진행 지침</T>
            <T style={[type.caption, { color: colors.textMuted }]}>{count(leadRules, LEAD_RULES_MAX)}</T>
          </View>
          <T style={[type.caption, { color: colors.textMuted }]}>진행 담당만 받아요. 일을 나누고 정리하는 방식을 정해요.</T>
          <Field value={leadRules} onChangeText={(t) => setLeadRules(t.slice(0, LEAD_RULES_MAX))} multiline style={{ minHeight: 120, textAlignVertical: 'top' }} />
          <Button label="기본 지침으로 되돌리기" kind="ghost" onPress={() => setLeadRules(DEFAULT_LEAD_RULES)} style={{ alignSelf: 'flex-start' }} />
        </View>
        <View style={{ gap: 4 }}>
          <T style={type.bodyStrong}>내 기본 지침 · 이 방에서</T>
          {mine.length ? (
            <>
              <T style={[type.caption, { color: colors.textMuted }]}>설정 › 지침의 내용이에요. 이 방에서만 바꿔요.</T>
              <RadioRow title="그대로 따르기" description="모든 줄을 받아요" selected={mode === 'follow'} onPress={() => setMode('follow')} />
              <RadioRow title="몇 줄만 빼기" description="끈 줄은 이 방 AI에게 안 보내요" selected={mode === 'some'} onPress={() => setMode('some')} />
              {mode === 'some' ? (
                <View style={{ paddingLeft: 28, gap: 4 }}>
                  {mine.map((l) => (
                    <ToggleRow key={l} title={l} value={!skip.includes(l)} onChange={(on) => setSkip((cur) => (on ? cur.filter((x) => x !== l) : [...cur, l]))} />
                  ))}
                </View>
              ) : null}
              <RadioRow title="이 방에서는 끄기" description="내 기본 지침을 이 방 AI에게 보내지 않아요" selected={mode === 'off'} onPress={() => setMode('off')} />
            </>
          ) : (
            <T style={[type.caption, { color: colors.textMuted }]}>아직 없어요. 설정 › 지침에서 적으면 모든 방의 AI가 받아요.</T>
          )}
        </View>
        <View style={{ gap: 4 }}>
          <T style={type.bodyStrong}>AI별 기본 지침 · 이 방에서</T>
          <ToggleRow title={withOwn.length ? `${withOwn.join(' · ')} 기본 지침 따르기` : 'AI별 기본 지침 따르기'} meta={withOwn.length ? undefined : '이 방 AI에게는 아직 없어요'} value={aiOn} onChange={setAiOn} />
        </View>
        {error ? <ErrorLine text={error} /> : null}
        <Button label="저장" size="lg" onPress={save} />
      </Body>
    </Screen>
  );
}
