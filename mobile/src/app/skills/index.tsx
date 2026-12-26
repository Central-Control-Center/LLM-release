// M10 설정 · 스킬 보관함 (Figma v0.3.0; M10-3 when empty). This phone only.
import { router } from 'expo-router';
import { useApp } from '../../lib/app';
import { PACKS } from '../../core/skills';
import { Body, Button, Empty, Header, ListRow, Screen, SectionLabel, SkillRow, T } from '../../ui/components';
import { type } from '../../ui/theme';

const DAY = 24 * 60 * 60 * 1000;

export default function Skills() {
  const { skills } = useApp();
  const list = skills.list();
  const on = list.filter((s) => s.state === 'on').length;
  return (
    <Screen edges={['bottom']}>
      <Header title="스킬" sub={list.length ? `${list.length}개 가져옴 · ${on}개 켜짐` : '아직 가져온 스킬이 없어요'} action="plus" actionLabel="스킬 가져오기" onAction={() => router.push('/skills/import')} />
      <Body style={{ gap: 2 }}>
        {list.length ? (
          <>
            <T style={[type.caption, { marginBottom: 6 }]}>스킬은 AI에게 주는 지침 묶음이에요. 켜 두면 AI는 이름과 한 줄 설명만 받다가, 필요할 때 본문을 읽어요.</T>
            {list.map((s) => (
              <SkillRow
                key={s.id}
                title={s.name}
                desc={s.state === 'check' ? `${s.description} · 스크립트가 들어 있어요` : s.description}
                usedBy={s.state === 'on' ? '키로 연결한 AI' : s.state === 'check' ? '먼저 확인' : '꺼짐'}
                state={s.state}
                isNew={Date.now() - Date.parse(s.importedAt) < DAY}
                onPress={() => router.push(`/skills/${s.id}`)}
              />
            ))}
            <T style={[type.caption, { marginTop: 12 }]}>이 휴대폰에만 있어요. 맥의 스킬은 맥 앱에서 따로 관리해요.</T>
          </>
        ) : (
          <>
            <Empty title="스킬이 없어요" text="자주 하는 일을 스킬로 넣어 두면 어느 대화방에서든 같은 방식으로 해요. 추천 묶음에서 시작해 보세요." />
            <SectionLabel>추천 묶음</SectionLabel>
            {PACKS.map((p) => (
              <ListRow key={p.id} title={p.title} meta={`${p.desc} · ${p.from}`} onPress={() => router.push(`/skills/import?pack=${p.id}`)} />
            ))}
            <Button label="GitHub에서 가져오기" style={{ marginTop: 12, alignSelf: 'flex-start' }} onPress={() => router.push('/skills/import')} />
          </>
        )}
      </Body>
    </Screen>
  );
}
