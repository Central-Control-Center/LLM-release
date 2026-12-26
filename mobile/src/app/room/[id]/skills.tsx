// M08-2 이 방에서 쓸 스킬 (Figma v0.3.0): the library's switches are the default;
// a switch here applies to this room only (room.skills, synced with the room).
import { router, useLocalSearchParams } from 'expo-router';
import { useApp } from '../../../lib/app';
import { Body, Empty, Button, Header, ListRow, Screen, T, ToggleRow } from '../../../ui/components';
import { colors, type } from '../../../ui/theme';

export default function RoomSkills() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { store, skills } = useApp();
  const room = store.getRoom(id);
  if (!room) return null;
  const list = skills.forRoom(room);
  const set = (skillId: string, v: boolean) => store.saveRoom({ ...room, skills: { ...(room.skills || {}), [skillId]: v } });
  const overridden = room.skills && Object.keys(room.skills).length;
  return (
    <Screen edges={['bottom']}>
      <Header title="이 방에서 쓸 스킬" sub={room.title} />
      <Body style={{ gap: 2 }}>
        {list.length ? (
          <>
            <T style={[type.caption, { marginBottom: 6 }]}>보관함에서 켠 스킬이 기본이에요. 여기서 바꾸면 이 방에만 적용돼요.</T>
            {list.map((s) => (
              <ToggleRow key={s.id} title={s.name} meta={s.state === 'check' ? '스크립트가 들어 있어요 · 보관함에서 먼저 확인해 주세요' : s.description} value={s.inRoom} disabled={s.state === 'check'} onChange={(v) => set(s.id, v)} />
            ))}
            <T style={[type.caption, { marginTop: 8 }]}>AI는 스킬 이름과 한 줄 설명만 받다가, 필요할 때 본문을 읽어요. 그때 대화에 "스킬을 꺼내 썼어요" 한 줄이 남아요.</T>
            {overridden ? <ListRow title="보관함 설정으로 되돌리기" metaColor={colors.accentText} meta="이 방만 따로 정한 것을 지워요" onPress={() => store.saveRoom({ ...room, skills: undefined })} /> : null}
          </>
        ) : (
          <Empty title="보관함에 스킬이 없어요" text="자주 하는 일을 스킬로 넣어 두면 어느 대화방에서든 같은 방식으로 해요.">
            <Button label="스킬 가져오기" onPress={() => router.push('/skills/import')} />
          </Empty>
        )}
        <ListRow title="스킬 보관함 열기" meta="설정 › 스킬" onPress={() => router.push('/skills')} />
      </Body>
    </Screen>
  );
}
