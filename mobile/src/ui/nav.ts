// Native header look shared by every Stack (Figma v0.2.0 Mobile Header):
// iPhone gets the system large title bar, Android the Material top app bar.
import { Platform } from 'react-native';
import { router, type Href } from 'expo-router';
import { colors } from './theme';

export const stackScreenOptions = {
  headerShown: true,
  headerLargeTitleEnabled: Platform.OS === 'ios',
  headerLargeTitleShadowVisible: false,
  headerShadowVisible: false,
  headerStyle: { backgroundColor: colors.bg },
  headerLargeStyle: { backgroundColor: colors.bg },
  headerTintColor: colors.text,
  headerTitleStyle: { color: colors.text },
  headerLargeTitleStyle: { color: colors.text },
  headerBackButtonDisplayMode: 'minimal' as const,
  contentStyle: { backgroundColor: colors.bg },
};

// A link can open a screen straight from a closed app, with nothing under it to go back to:
// then go to the screen it belongs to instead of leaving the user stuck.
export function goBack(fallback: Href) {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}
