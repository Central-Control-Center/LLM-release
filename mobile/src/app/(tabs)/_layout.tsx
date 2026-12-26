// Bottom tabs drawn by the OS (Figma v0.2.0 Mobile Tab Bar, platform=ios|android):
// the iOS tab bar (Liquid Glass on iOS 26) and Material 3 bottom navigation on Android.
// 대화방 · 세션 · 내 차례 · 설정.
import { Redirect } from 'expo-router';
import { Platform } from 'react-native';
import { NativeTabs } from 'expo-router/native-tabs';
import { useApp } from '../../lib/app';
import { pendingAsks } from '../../core/rooms';
import { colors } from '../../ui/theme';

export default function TabsLayout() {
  const { ready, onboarded, inbox, store } = useApp();
  if (ready && !onboarded) return <Redirect href="/onboarding" />;
  // Same count as the 내 차례 screen: Mac approvals and waits, plus approval cards in rooms on this phone.
  const pending = inbox.approvals.length + inbox.waiting.length + pendingAsks(store.listRooms()).length;
  return (
    <NativeTabs tintColor={colors.accentText} backgroundColor={Platform.OS === 'android' ? colors.surface2 : undefined} indicatorColor={colors.accentTint} labelVisibilityMode="labeled" disableTransparentOnScrollEdge>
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
        {/* hidden={…} still drew a red "0": only render the badge when there is something. */}
        {pending > 0 ? <NativeTabs.Trigger.Badge>{String(pending)}</NativeTabs.Trigger.Badge> : null}
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="(settings)">
        <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} md="settings" />
        <NativeTabs.Trigger.Label>설정</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
