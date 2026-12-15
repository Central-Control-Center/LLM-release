// Bottom tabs drawn by the OS (Figma v0.2.0 Mobile Tab Bar, platform=ios|android):
// the iOS tab bar (Liquid Glass on iOS 26) and Material 3 bottom navigation on Android.
// 대화방 · 세션 · 내 차례 · 설정.
import { Redirect } from 'expo-router';
import { Platform } from 'react-native';
import { NativeTabs } from 'expo-router/native-tabs';
import { useApp } from '../../lib/app';
import { colors } from '../../ui/theme';

export default function TabsLayout() {
  const { ready, onboarded, inbox } = useApp();
  if (ready && !onboarded) return <Redirect href="/onboarding" />;
  const pending = (inbox?.approvals.filter((a) => (a.state || 'pending') === 'pending').length || 0) + (inbox?.waiting.length || 0);
  return (
    <NativeTabs tintColor={colors.accentText} backgroundColor={Platform.OS === 'android' ? colors.surface2 : undefined} indicatorColor={colors.accentTint} labelVisibilityMode="labeled">
      <NativeTabs.Trigger name="(rooms)">
        <NativeTabs.Trigger.Icon sf={{ default: 'bubble.left.and.bubble.right', selected: 'bubble.left.and.bubble.right.fill' }} md="forum" />
        <NativeTabs.Trigger.Label>대화방</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(sessions)">
        <NativeTabs.Trigger.Icon sf="laptopcomputer.and.iphone" md="devices" />
        <NativeTabs.Trigger.Label>세션</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(inbox)">
        <NativeTabs.Trigger.Icon sf="checklist" md="checklist" />
        <NativeTabs.Trigger.Label>내 차례</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Badge hidden={pending === 0}>{String(pending)}</NativeTabs.Trigger.Badge>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(settings)">
        <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} md="settings" />
        <NativeTabs.Trigger.Label>설정</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
