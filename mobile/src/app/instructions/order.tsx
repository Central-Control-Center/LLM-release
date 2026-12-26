// M11-2 설정 · 지침 · AI가 받는 순서 (Figma v0.3.0). Same order as src/rooms.js systemPromptFor.
import { Body, Header, Screen, T } from '../../ui/components';
import { OrderStep } from '../../ui/instructions';
import { type } from '../../ui/theme';

export default function InstructionOrder() {
  return (
    <Screen edges={['bottom']}>
      <Header title="받는 순서" sub="위에서부터 합쳐서 보내요" />
      <Body style={{ gap: 0 }}>
        <T style={[type.caption, { marginBottom: 6 }]}>겹치면 아래쪽, 더 좁은 지침을 따라요.</T>
        <OrderStep n="1" title="기본 안내와 보안 규칙" note="어떤 지침도 못 바꿔요" />
        <OrderStep n="2" title="대화 주제" />
        <OrderStep n="3" title="내 기본 지침" note="모든 방, 모든 AI" isNew />
        <OrderStep n="4" title="그 AI의 기본 지침" note="모든 방에서 그 AI에게만" isNew />
        <OrderStep n="5" title="AI 강점, 이 방 역할/성격" />
        <OrderStep n="6" title="방 규칙" note="이 방의 모든 AI" />
        <OrderStep n="7" title="진행 지침" note="진행 담당만" />
        <OrderStep n="8" title="진행 방식 · 넘기기 · 스킬" />
        <T style={[type.bodyStrong, { marginTop: 16 }]}>{'방 규칙 > 이 방 역할/성격 >\nAI 기본 지침 > 내 기본 지침'}</T>
      </Body>
    </Screen>
  );
}
