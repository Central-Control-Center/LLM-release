// M10-1 스킬 가져오기 (Figma v0.3.0): GitHub address, write one, or a starter pack.
import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { useApp } from '../../lib/app';
import { findGithubSkills, packSkills, PACKS, type FoundSkill } from '../../core/skills';
import { Body, Button, ErrorLine, Field, Header, ListRow, Screen, SectionLabel, T, ToggleRow } from '../../ui/components';
import { type } from '../../ui/theme';

export default function ImportSkills() {
  const { pack } = useLocalSearchParams<{ pack?: string }>();
  const { skills } = useApp();
  const [url, setUrl] = useState('');
  const [found, setFound] = useState<FoundSkill[] | null>(null);
  const [total, setTotal] = useState(0);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState({ name: '', description: '', body: '' });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const show = (list: FoundSkill[], count = list.length) => {
    setFound(list);
    setTotal(count);
    setPicked(new Set(list.map((_, i) => i)));
  };
  const run = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setError('');
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };
  const find = () => run('find', async () => {
    const r = await findGithubSkills(url);
    if (!r.skills.length) throw new Error('이 주소에서 SKILL.md를 찾지 못했어요');
    show(r.skills, r.total);
  });
  const loadPack = (id: string) => run('pack:' + id, async () => show(await packSkills(id)));
  useEffect(() => {
    if (pack) loadPack(pack);
  }, [pack]);

  const save = () => run('save', async () => {
    if (writing) await skills.add({ ...draft, source: { kind: 'manual', ref: '직접 씀' } });
    else for (const i of picked) await skills.add(found![i]);
    router.back();
  });

  const count = writing ? 1 : picked.size;
  return (
    <Screen edges={['bottom']}>
      <Header title="스킬 가져오기" action="x" actionLabel="닫기" onAction={() => router.back()} />
      <Body style={{ gap: 4 }}>
        {writing ? (
          <>
            <SectionLabel>직접 쓰기</SectionLabel>
            <Field label="이름" value={draft.name} onChangeText={(t) => setDraft({ ...draft, name: t })} placeholder="예) 일정 정리 규칙" maxLength={64} />
            <Field label="언제 쓰나요 (한 줄)" value={draft.description} onChangeText={(t) => setDraft({ ...draft, description: t })} placeholder="예) 날짜, 시간, 장소를 표로 맞춰 정리해요" maxLength={300} />
            <Field label="지침" value={draft.body} onChangeText={(t) => setDraft({ ...draft, body: t })} multiline placeholder={'예) 날짜는 12월 20일(토)처럼 요일과 함께 써요.'} style={{ minHeight: 160, textAlignVertical: 'top' }} />
            <Button label="다른 방법으로" kind="ghost" onPress={() => setWriting(false)} style={{ alignSelf: 'flex-start', marginTop: 4 }} />
          </>
        ) : (
          <>
            <SectionLabel>GitHub 주소</SectionLabel>
            <Field value={url} onChangeText={setUrl} placeholder="github.com/obra/superpowers" keyboardType="url" returnKeyType="search" onSubmitEditing={find} />
            <Button label="찾기" kind="secondary" busy={busy === 'find'} disabled={!url.trim()} onPress={find} style={{ alignSelf: 'flex-start', marginTop: 4 }} />
            <T style={type.caption}>SKILL.md가 있는 폴더를 찾아요. 스크립트가 든 스킬은 먼저 확인한 뒤에 켤 수 있어요.</T>
            {found ? (
              <>
                <SectionLabel>{total > found.length ? `찾은 스킬 ${total}개 중 ${found.length}개` : `찾은 스킬 ${found.length}개`}</SectionLabel>
                {found.map((s, i) => (
                  <ToggleRow
                    key={s.source.ref + s.name}
                    title={s.name}
                    meta={s.hasScripts ? `${s.description} · 스크립트가 들어 있어요` : s.description}
                    value={picked.has(i)}
                    onChange={(v) => setPicked((p) => (v ? new Set(p).add(i) : new Set([...p].filter((x) => x !== i))))}
                  />
                ))}
              </>
            ) : null}
            <SectionLabel>다른 방법</SectionLabel>
            <ListRow title="직접 쓰기" meta="이름, 한 줄 설명, 지침을 적어요" onPress={() => setWriting(true)} />
            {PACKS.map((p) => (
              <ListRow key={p.id} title={`추천 묶음 · ${p.title}`} meta={busy === 'pack:' + p.id ? '받는 중…' : p.desc} onPress={() => loadPack(p.id)} />
            ))}
          </>
        )}
        {error ? <ErrorLine text={error} /> : null}
      </Body>
      <View style={{ padding: 16 }}>
        <Button label={count ? `${count}개 가져오기` : '가져올 스킬을 골라 주세요'} size="lg" disabled={!count || (writing && !(draft.name && draft.description && draft.body))} busy={busy === 'save'} onPress={save} />
      </View>
    </Screen>
  );
}
